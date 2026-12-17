import re
from time import time
from types import SimpleNamespace

import jwt
import pytest
from fastapi import Depends, FastAPI, Response
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

ORIGIN = "https://localhost:5173"
AUTH_ORIGIN = "https://auth.localhost:5173"
PLANNER_ORIGIN = "https://planner.localhost:5173"
CHANGE_ORIGIN = "https://ecm.localhost:5173"
RESOURCE_ORIGIN = "https://resource.localhost:5173"
LOGIN = "/api/auth/v1/login"
HANDOFF = f"{LOGIN}/handoff"
SESSION = "/api/auth/v1/session"
PASSWORD = "test-only-demo-passphrase"


@pytest.fixture
def local(tmp_path, monkeypatch):
    from app.db.session import get_db
    from app.modules.auth import api, local, models, workspace
    from app.modules.auth.config import cookie_settings
    from app.modules.auth.oidc import get_keycloak
    from app.modules.auth.seed_local import seed_demo_users

    monkeypatch.setenv("AUTH_PROVIDER", "local")
    monkeypatch.setenv("AUTH_LOCAL_ORIGIN", ORIGIN)
    clock = SimpleNamespace(now=time())
    monkeypatch.setattr(local, "time", lambda: clock.now)
    monkeypatch.setattr(workspace, "time", lambda: clock.now)
    cookie_settings.cache_clear()
    get_keycloak.cache_clear()
    engine = create_engine(f"sqlite:///{tmp_path / 'test.db'}")
    for model in (models.LocalUser, models.LocalSession, models.LocalLoginChallenge,
                  models.WorkspaceHandoff, models.LocalLoginThrottle):
        model.__table__.create(engine)
    db_factory = sessionmaker(bind=engine)
    with db_factory.begin() as db:
        assert seed_demo_users(db, PASSWORD) == 3
        assert seed_demo_users(db, "different-passphrase") == 0

    def get_test_db():
        with db_factory() as db:
            yield db

    app = FastAPI()
    app.include_router(api.router, prefix="/api")
    app.dependency_overrides[get_db] = get_test_db

    @app.post("/planner", dependencies=[Depends(api.require_role("planner"))])
    def planner():
        return {"allowed": True}

    async def loopback_app(scope, receive, send):
        if scope["type"] == "http":
            scope = {**scope, "client": ("127.0.0.1", 1234)}
        await app(scope, receive, send)

    with TestClient(loopback_app, base_url=AUTH_ORIGIN, follow_redirects=False) as client:
        yield SimpleNamespace(client=client, models=models, db=db_factory, clock=clock, settings=cookie_settings())
    cookie_settings.cache_clear()
    get_keycloak.cache_clear()
    engine.dispose()


def challenge(client):
    response = client.get(LOGIN)
    assert response.status_code == 200
    assert "form-action 'self'" in response.headers["content-security-policy"]
    return re.search(r'name="csrf" value="([^"]+)"', response.text).group(1)


def sign_in(client, csrf, email="plan@dev.com", password=PASSWORD, header_origin=AUTH_ORIGIN):
    return client.post(
        LOGIN, data={"email": email, "password": password, "csrf": csrf},
        headers={"Origin": header_origin},
    )


def handoff(client, email="plan@dev.com"):
    response = sign_in(client, challenge(client), email=email)
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    code = re.search(r'name="code" value="([^"]+)"', response.text).group(1)
    destination = re.search(r'action="([^"]+)"', response.text).group(1)
    return destination, code


def complete(client, action, code, origin=AUTH_ORIGIN):
    return client.post(action, data={"code": code}, headers={"Origin": origin})


def login(client, email="plan@dev.com"):
    action, code = handoff(client, email)
    return complete(client, action, code)


def test_local_login_and_logout(local):
    client = local.client
    assert client.get(PLANNER_ORIGIN + SESSION).status_code == 401
    response = login(client)
    assert response.status_code == 303
    assert response.headers["location"] == "/"
    cookie = response.headers["set-cookie"].split(";", 1)[0]
    assert all(flag in response.headers["set-cookie"] for flag in ("HttpOnly", "Secure", "SameSite=lax"))

    session = client.get(PLANNER_ORIGIN + SESSION).json()
    assert session["roles"] == ["planner"]
    assert session["workspace_role"] == "planner"
    assert client.post(PLANNER_ORIGIN + "/planner").status_code == 403
    headers = {"X-CSRF-Token": session["csrf_token"]}
    assert client.post(PLANNER_ORIGIN + "/planner", headers=headers).status_code == 200
    assert client.post(PLANNER_ORIGIN + "/api/auth/v1/logout", headers=headers).status_code == 204
    assert client.get(PLANNER_ORIGIN + SESSION, headers={"Cookie": cookie}).status_code == 401


def test_local_role_mismatch_and_hashes(local):
    client = local.client
    assert login(client, email="res@dev.com").status_code == 303
    session = client.get(RESOURCE_ORIGIN + SESSION).json()
    assert session["roles"] == ["resource_manager"]
    assert client.post(RESOURCE_ORIGIN + "/planner", headers={"X-CSRF-Token": session["csrf_token"]}).status_code == 403
    with local.db() as db:
        users = db.scalars(select(local.models.LocalUser)).all()
    hashes = {user.password_hash for user in users}
    assert len(hashes) == 3
    assert all(value.startswith("scrypt$") and PASSWORD not in value for value in hashes)


def test_local_login_challenge_and_origin(local):
    client = local.client
    csrf = challenge(client)
    assert sign_in(client, "").status_code == 403
    assert sign_in(client, csrf, header_origin="https://other.test").status_code == 403
    assert sign_in(client, csrf).status_code == 200
    assert sign_in(client, csrf).status_code == 403
    assert client.get("https://other.test" + LOGIN).status_code == 403


def test_local_login_throttles_failed_attempts(local):
    for _ in range(5):
        response = sign_in(local.client, challenge(local.client), password="incorrect")
        assert response.status_code == 401
        assert "Invalid email or password." in response.text
    response = sign_in(local.client, challenge(local.client))
    assert response.status_code == 429
    assert response.headers["retry-after"] == "60"


@pytest.mark.parametrize("email,role,destination", [
    ("plan@dev.com", "planner", PLANNER_ORIGIN),
    ("change@dev.com", "change_manager", CHANGE_ORIGIN),
    ("res@dev.com", "resource_manager", RESOURCE_ORIGIN),
])
def test_auth_host_opens_role_workspace(local, email, role, destination):
    client = local.client
    for origin in (ORIGIN, destination):
        redirect = client.get(origin + LOGIN)
        assert redirect.status_code == 303
        assert redirect.headers["location"] == AUTH_ORIGIN + LOGIN
    action, code = handoff(client, email)
    assert action == destination + HANDOFF
    assert client.get(AUTH_ORIGIN + SESSION).status_code == 401
    response = complete(client, action, code)
    assert response.status_code == 303
    cookie = response.headers["set-cookie"]
    assert "Domain=" not in cookie
    session = client.get(destination + SESSION).json()
    assert session["roles"] == [role]
    assert session["workspace_role"] == role
    expected = 200 if destination == CHANGE_ORIGIN else 401
    assert client.get(CHANGE_ORIGIN + SESSION, headers={"Cookie": cookie.split(";", 1)[0]}).status_code == expected
    assert complete(client, action, code).status_code == 401


def test_transfer_rejects_wrong_origin_host_and_expired_codes(local):
    client = local.client
    action, code = handoff(client, "res@dev.com")
    assert complete(client, action, code, ORIGIN).status_code == 401
    assert complete(client, CHANGE_ORIGIN + HANDOFF, code).status_code == 401
    assert complete(client, action, code).status_code == 303

    action, expired = handoff(client, "change@dev.com")
    local.clock.now += 61
    assert complete(client, action, expired).status_code == 401


def test_workspace_cookie_requires_valid_jwt_and_live_role(local):
    from app.modules.auth.session_cookie import issue_session_cookie

    client = local.client
    cookie = login(client).headers["set-cookie"].split(";", 1)[0]
    name, token = cookie.split("=", 1)
    claims = jwt.decode(token, options={"verify_signature": False})
    assert claims["aud"] == PLANNER_ORIGIN
    assert claims["iss"] == AUTH_ORIGIN
    assert claims["role"] == "planner"
    header, payload, sig = token.split(".")
    changed_sig = ("A" if sig[0] != "A" else "B") + sig[1:]
    assert client.get(PLANNER_ORIGIN + SESSION, headers={
        "Cookie": f"{name}={header}.{payload}.{changed_sig}",
    }).status_code == 401

    expired = Response()
    issue_session_cookie(expired, local.settings, session_id=claims["jti"], subject=claims["sub"],
                         origin=PLANNER_ORIGIN, role="planner", expires_at=int(time()) - 1)
    assert client.get(PLANNER_ORIGIN + SESSION, headers={
        "Cookie": expired.headers["set-cookie"].split(";", 1)[0],
    }).status_code == 401

    with local.db.begin() as db:
        user = db.get(local.models.LocalUser, claims["sub"])
        user.role = "resource_manager"
    assert client.get(PLANNER_ORIGIN + SESSION).status_code == 403


def test_http_and_deployment_origins():
    from app.modules.auth.config import CookieSettings

    local = CookieSettings(auth_provider="local", auth_local_origin="http://localhost:5173")
    assert local.login_origin == "http://auth.localhost:5173"
    assert local.workspace_origins == {
        "planner": "http://planner.localhost:5173",
        "change_manager": "http://ecm.localhost:5173",
        "resource_manager": "http://resource.localhost:5173",
    }
    deploy = CookieSettings(auth_provider="keycloak", auth_public_origin="https://example.internal")
    assert deploy.login_origin == "https://auth.example.internal"
    assert deploy.workspace_origins["planner"] == "https://planner.example.internal"
    ip = CookieSettings(
        auth_provider="keycloak", auth_public_origin="https://192.168.10.10",
        auth_login_origin="https://192.168.10.11", auth_planner_origin="https://192.168.10.12",
        auth_change_origin="https://192.168.10.13", auth_resource_origin="https://192.168.10.14",
    )
    assert ip.workspace_origins["resource_manager"] == "https://192.168.10.14"
