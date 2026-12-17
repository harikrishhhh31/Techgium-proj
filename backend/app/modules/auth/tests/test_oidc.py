import re
from types import SimpleNamespace
from urllib.parse import parse_qs, urlsplit, urlencode
from time import time

import httpx
import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker


class MockKeycloak:
    def __init__(self, settings):
        self.settings = settings
        self.key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        self.jwk = jwt.algorithms.RSAAlgorithm.to_jwk(self.key.public_key(), as_dict=True)
        self.jwk.update(kid="signing-key", alg="RS256", use="sig")
        self.query = {}
        self.role = "planner"
        self.jwks_unavailable = False
        self.logout_unavailable = False
        self.tamper = None
        self.jwks_requests = 0
        self.refresh_requests = 0
        self.logged_out = False
        self.access_time = 300

    def token(self, *, access):
        claims = {
            "iss": str(self.settings.keycloak_issuer),
            "aud": self.settings.keycloak_client_id,
            "typ": "Bearer" if access else "ID",
            "azp": self.settings.keycloak_client_id,
            "sub": "demo-account",
            "iat": int(time()) - 30,
            "exp": int(time()) + (self.access_time if access else 300),
        }
        if access:
            claims["realm_access"] = {"roles": [self.role, "unrecognized"]}
        else:
            claims["nonce"] = self.query["nonce"][0]
        return jwt.encode(claims, self.key, algorithm="RS256", headers={"kid": self.jwk["kid"]})

    def __call__(self, request):
        from app.modules.auth.oidc import sha256_urlsafe

        if str(request.url) == str(self.settings.keycloak_jwks_url):
            self.jwks_requests += 1
            if self.jwks_unavailable:
                raise httpx.ConnectError("Keycloak unavailable", request=request)
            return httpx.Response(200, json={"keys": [self.jwk]})

        fields = parse_qs(request.content.decode())
        assert fields["client_id"] == [self.settings.keycloak_client_id]
        assert fields["client_secret"] == [self.settings.keycloak_client_secret.get_secret_value()]
        if str(request.url) == str(self.settings.keycloak_logout_url):
            assert fields["refresh_token"] == ["refresh-rotated" if self.refresh_requests else "refresh-original"]
            self.logged_out = True
            return httpx.Response(503 if self.logout_unavailable else 204)

        assert str(request.url) == str(self.settings.keycloak_token_url)
        if fields["grant_type"] == ["refresh_token"]:
            assert fields["refresh_token"] == ["refresh-original"]
            self.refresh_requests += 1
            return httpx.Response(200, json={
                "access_token": self.token(access=True),
                "refresh_token": "refresh-rotated",
            })

        assert fields["grant_type"] == ["authorization_code"]
        assert fields["code"] == ["issued-code"]
        assert fields["redirect_uri"] == [str(self.settings.auth_redirect_uri)]
        assert self.query["code_challenge_method"] == ["S256"]
        assert self.query["code_challenge"] == [sha256_urlsafe(fields["code_verifier"][0])]
        tokens = {
            "id_token": self.token(access=False),
            "access_token": self.token(access=True),
            "refresh_token": "refresh-original",
        }
        if self.tamper:
            tokens[self.tamper] = corrupt_signature(tokens[self.tamper])
        return httpx.Response(200, json=tokens)


def corrupt_signature(token):
    header, payload, signature = token.split(".")
    first = "A" if signature[0] != "A" else "B"
    return f"{header}.{payload}.{first}{signature[1:]}"


@pytest.fixture
def mock_keycloak(monkeypatch, request):
    from app.modules.auth import oidc
    from app.modules.auth.config import AuthSettings, cookie_settings

    monkeypatch.setenv("AUTH_PROVIDER", "keycloak")
    monkeypatch.setenv("AUTH_SESSION_JWT_SECRET", "test-only-session-signing-secret-for-the-mocked-provider")
    multi_host = getattr(request, "param", False)
    if multi_host:
        monkeypatch.setenv("AUTH_PUBLIC_ORIGIN", "https://app.test")
    cookie_settings.cache_clear()
    origin = "https://auth.app.test" if multi_host else "https://app.test"
    settings = AuthSettings(
        keycloak_issuer="https://keycloak.test/realms/demo",
        keycloak_authorization_url="https://keycloak.test/authorization",
        keycloak_token_url="https://keycloak.test/token",
        keycloak_jwks_url="https://keycloak.test/keys",
        keycloak_logout_url="https://keycloak.test/logout",
        keycloak_client_id="techgium",
        keycloak_client_secret="test-secret",
        keycloak_access_audience="techgium",
        auth_redirect_uri=origin + "/api/auth/v1/callback",
        keycloak_jwks_refresh_seconds=10,
        keycloak_jwks_max_age_seconds=60,
    )
    provider = MockKeycloak(settings)
    keycloak = oidc.Keycloak(settings)
    keycloak.http.close()
    keycloak.http = httpx.Client(transport=httpx.MockTransport(provider))
    yield SimpleNamespace(oidc=keycloak, provider=provider, cookie=settings.auth_cookie_name, origin=origin)
    keycloak.http.close()
    cookie_settings.cache_clear()


@pytest.fixture
def auth(tmp_path, monkeypatch, mock_keycloak):
    from app.db.session import get_db
    from app.modules.auth import oidc
    from app.modules.auth.api import require_role, router
    from app.modules.auth.models import AuthSession, LoginAttempt, WorkspaceHandoff

    clock = SimpleNamespace(now=0)
    monkeypatch.setattr(oidc, "monotonic", lambda: clock.now)

    engine = create_engine(f"sqlite:///{tmp_path / 'test.db'}")
    AuthSession.__table__.create(engine)
    LoginAttempt.__table__.create(engine)
    WorkspaceHandoff.__table__.create(engine)
    db_factory = sessionmaker(bind=engine)

    def get_test_db():
        with db_factory() as db:
            yield db

    app = FastAPI()
    app.include_router(router, prefix="/api")
    app.dependency_overrides.update({get_db: get_test_db, oidc.get_keycloak: lambda: mock_keycloak.oidc})

    @app.api_route("/planner", methods=["GET", "POST"], dependencies=[Depends(require_role("planner"))])
    def planner():
        return {"allowed": True}

    with TestClient(app, base_url=mock_keycloak.origin, follow_redirects=False) as client:
        yield SimpleNamespace(
            client=client, provider=mock_keycloak.provider, clock=clock, db=db_factory,
            session=AuthSession, cookie=mock_keycloak.cookie,
        )
    engine.dispose()


def start_login(auth):
    response = auth.client.get("/api/auth/v1/login")
    assert response.status_code == 307
    assert urlsplit(response.headers["location"]).netloc == "keycloak.test"
    auth.provider.query = parse_qs(urlsplit(response.headers["location"]).query)
    return auth.provider.query["state"][0]


def complete_login(auth, state):
    return auth.client.get("/api/auth/v1/callback?" + urlencode({"code": "issued-code", "state": state}))


def login(auth):
    state = start_login(auth)
    pending_cookie = auth.client.cookies[auth.cookie]
    response = complete_login(auth, state)
    assert response.status_code == 303, response.text
    assert response.headers["location"] == "/"
    assert response.headers["cache-control"] == "no-store"
    cookie = response.headers["set-cookie"]
    assert all(flag in cookie for flag in ("HttpOnly", "Secure", "SameSite=lax", "Path=/"))
    assert auth.client.cookies[auth.cookie] != pending_cookie
    assert len(auth.client.cookies) == 1
    assert "refresh-original" not in response.text + cookie
    return response


def test_missing_cookie_returns_401(auth):
    assert auth.client.get("/planner").status_code == 401


def test_missing_cookie_does_not_require_keycloak_configuration(auth, monkeypatch):
    from fastapi import HTTPException
    from app.modules.auth.oidc import get_keycloak

    def unavailable():
        raise HTTPException(503, "OIDC configuration is unavailable")

    monkeypatch.setitem(auth.client.app.dependency_overrides, get_keycloak, unavailable)
    assert auth.client.get("/api/auth/v1/session").status_code == 401
    assert auth.client.get("/api/auth/v1/login").status_code == 503


def test_expired_cookie_returns_401(auth):
    login(auth)
    with auth.db.begin() as db:
        db.scalar(select(auth.session)).expires_at = int(time()) - 1
    assert auth.client.get("/planner").status_code == 401


def test_wrong_role_returns_403(auth):
    auth.provider.role = "change_manager"
    login(auth)
    assert auth.client.get("/planner").status_code == 403


def test_right_role_passes(auth):
    login(auth)
    assert auth.client.get("/planner").json() == {"allowed": True}
    info = auth.client.get("/api/auth/v1/session").json()
    assert info["roles"] == ["planner"]
    assert set(info) == {"sub", "roles", "csrf_token"}


@pytest.mark.parametrize("token", ["access_token", "id_token"])
def test_tampered_token_is_rejected(auth, token):
    state = start_login(auth)
    auth.provider.tamper = token
    assert complete_login(auth, state).status_code == 401
    assert auth.client.get("/planner").status_code == 401


def test_tampered_stored_token_is_rejected(auth):
    login(auth)
    with auth.db.begin() as db:
        session = db.scalar(select(auth.session))
        session.access_token = corrupt_signature(session.access_token)
    assert auth.client.get("/planner").status_code == 401


def test_csrf_required_on_post(auth):
    login(auth)
    assert auth.client.post("/planner").status_code == 403
    assert auth.client.post("/api/auth/v1/refresh").status_code == 403
    assert auth.client.post("/api/auth/v1/logout").status_code == 403
    csrf = auth.client.get("/api/auth/v1/session").json()["csrf_token"]
    assert auth.client.post("/planner", headers={"X-CSRF-Token": csrf}).status_code == 200


def test_state_bound_to_cookie_and_consumed(auth):
    state = start_login(auth)
    pending_cookie = auth.client.cookies[auth.cookie]
    assert complete_login(auth, "wrong-state").status_code == 401
    assert complete_login(auth, state).status_code == 303
    auth.client.cookies.clear()
    auth.client.cookies.set(auth.cookie, pending_cookie)
    assert complete_login(auth, state).status_code == 401


def test_cached_jwks_allow_brief_outage(auth):
    login(auth)
    assert auth.provider.jwks_requests == 1
    auth.clock.now = 9
    assert auth.client.get("/planner").status_code == 200
    assert auth.provider.jwks_requests == 1

    auth.provider.jwks_unavailable = True
    auth.clock.now = 11
    assert auth.client.get("/planner").status_code == 200
    assert auth.provider.jwks_requests == 2
    auth.clock.now = 61
    assert auth.client.get("/planner").status_code == 503

    auth.provider.jwks_unavailable = False
    auth.clock.now = 67
    assert auth.client.get("/planner").status_code == 200


def test_access_token_expiry_refreshes_and_uses_new_roles(auth):
    login(auth)
    with auth.db.begin() as db:
        auth.provider.access_time = -1
        db.scalar(select(auth.session)).access_token = auth.provider.token(access=True)
    auth.provider.access_time = 300
    auth.provider.role = "resource_manager"

    assert auth.client.get("/planner").status_code == 403
    assert auth.client.get("/api/auth/v1/session").json()["roles"] == ["resource_manager"]
    assert auth.provider.refresh_requests == 1


@pytest.mark.parametrize("logout_unavailable", [False, True])
def test_explicit_refresh_and_logout(auth, logout_unavailable):
    login(auth)
    csrf = auth.client.get("/api/auth/v1/session").json()["csrf_token"]
    headers = {"X-CSRF-Token": csrf}
    assert auth.client.post("/api/auth/v1/refresh", headers=headers).status_code == 204
    assert auth.provider.refresh_requests == 1

    cookie = auth.client.cookies[auth.cookie]
    auth.provider.logout_unavailable = logout_unavailable
    response = auth.client.post("/api/auth/v1/logout", headers=headers)
    assert response.status_code == (502 if logout_unavailable else 204)
    assert auth.provider.logged_out
    assert auth.cookie not in auth.client.cookies
    auth.client.cookies.set(auth.cookie, cookie)
    assert auth.client.get("/planner").status_code == 401


@pytest.mark.parametrize("mock_keycloak", [True], indirect=True)
def test_keycloak_callback_hands_off_to_verified_role_workspace(auth):
    client = auth.client
    login_path = "/api/auth/v1/login"
    redirect = client.get("https://ecm.app.test" + login_path)
    assert redirect.status_code == 303
    assert redirect.headers["location"] == "https://auth.app.test" + login_path
    completed = complete_login(auth, start_login(auth))
    assert completed.status_code == 200
    assert "refresh-original" not in completed.text
    action = re.search(r'action="([^"]+)"', completed.text).group(1)
    code = re.search(r'name="code" value="([^"]+)"', completed.text).group(1)
    assert action == "https://planner.app.test" + login_path + "/handoff"
    headers = {"Origin": "https://auth.app.test"}
    response = client.post(action, data={"code": code}, headers=headers)
    assert response.status_code == 303
    assert client.get("https://planner.app.test/api/auth/v1/session").json()["workspace_role"] == "planner"
    assert client.post(action, data={"code": code}, headers=headers).status_code == 401
    assert client.get("/api/auth/v1/session").status_code == 401

    # The workspace stops granting access if the verified Keycloak role changes.
    auth.provider.role = "resource_manager"
    with auth.db.begin() as db:
        db.scalar(select(auth.session)).access_token = auth.provider.token(access=True)
    assert client.get("https://planner.app.test/api/auth/v1/session").status_code == 403
