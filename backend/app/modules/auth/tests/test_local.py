import re
from time import time
from types import SimpleNamespace

import pytest
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

ORIGIN = "https://localhost:5173"
LOGIN = "/api/auth/v1/login"
SESSION = "/api/auth/v1/session"
PASSWORD = "test-only-demo-passphrase"


@pytest.fixture
def local(tmp_path, monkeypatch):
    from app.db.session import get_db
    from app.modules.auth import api, local, models
    from app.modules.auth.config import cookie_settings
    from app.modules.auth.oidc import get_keycloak
    from app.modules.auth.seed_local import seed_demo_users

    monkeypatch.setenv("AUTH_PROVIDER", "local")
    monkeypatch.setenv("AUTH_LOCAL_ORIGIN", ORIGIN)
    now = time()
    monkeypatch.setattr(local, "time", lambda: now)
    cookie_settings.cache_clear()
    get_keycloak.cache_clear()
    engine = create_engine(f"sqlite:///{tmp_path / 'test.db'}")
    for model in (models.LocalUser, models.LocalSession, models.LocalLoginChallenge, models.LocalLoginThrottle):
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

    with TestClient(loopback_app, base_url=ORIGIN, follow_redirects=False) as client:
        yield SimpleNamespace(client=client, models=models, db=db_factory, app=app)
    cookie_settings.cache_clear()
    get_keycloak.cache_clear()
    engine.dispose()


def challenge(client):
    response = client.get(LOGIN)
    assert response.status_code == 200
    assert "form-action 'self'" in response.headers["content-security-policy"]
    csrf = re.search(r'name="csrf" value="([^"]+)"', response.text).group(1)
    return csrf


def sign_in(client, csrf, email="plan@dev.com", password=PASSWORD, origin=ORIGIN):
    return client.post(
        LOGIN, data={"email": email, "password": password, "csrf": csrf},
        headers={"Origin": origin},
    )


def test_local_login_and_logout(local):
    client = local.client
    assert client.get(SESSION).status_code == 401
    csrf = challenge(client)
    pending_cookie = next(iter(client.cookies.values()))
    response = sign_in(client, csrf)
    assert response.status_code == 303
    assert response.headers["location"] == "/"
    assert next(iter(client.cookies.values())) != pending_cookie
    assert all(flag in response.headers["set-cookie"] for flag in ("HttpOnly", "Secure", "SameSite=lax"))

    session = client.get(SESSION).json()
    assert session["roles"] == ["planner"]
    assert client.post("/planner").status_code == 403
    headers = {"X-CSRF-Token": session["csrf_token"]}
    assert client.post("/planner", headers=headers).status_code == 200
    assert client.post("/api/auth/v1/logout", headers=headers).status_code == 204
    assert client.get(SESSION).status_code == 401


def test_local_role_mismatch_and_hashes(local):
    client = local.client
    assert sign_in(client, challenge(client), email="res@dev.com").status_code == 303
    session = client.get(SESSION).json()
    assert session["roles"] == ["resource_manager"]
    assert client.post("/planner", headers={"X-CSRF-Token": session["csrf_token"]}).status_code == 403
    with local.db() as db:
        users = db.scalars(select(local.models.LocalUser)).all()
    hashes = {user.password_hash for user in users}
    assert len(hashes) == 3
    assert all(value.startswith("scrypt$") and PASSWORD not in value for value in hashes)


def test_local_login_challenge_and_origin(local):
    client = local.client
    csrf = challenge(client)
    assert sign_in(client, "", origin=ORIGIN).status_code == 403
    assert sign_in(client, csrf, origin="https://other.test").status_code == 403
    assert sign_in(client, csrf).status_code == 303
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
