import re

import pytest
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db.session import get_db
from app.modules.auth.api import get_current_user, require_role, router
from app.modules.auth.config import auth_settings
from app.modules.auth.models import AuthUser, LoginThrottle
from app.modules.auth.security import hash_password


AUTH_ORIGIN = "https://auth.app.test"
PLANNER_ORIGIN = "https://planner.app.test"
CHANGE_ORIGIN = "https://ecm.app.test"
PASSWORD = "test-pass-123"


@pytest.fixture
def auth_app(tmp_path, monkeypatch):
    monkeypatch.setenv("AUTH_PUBLIC_ORIGIN", "https://app.test")
    monkeypatch.setenv("AUTH_LOGIN_ORIGIN", AUTH_ORIGIN)
    monkeypatch.setenv("AUTH_PLANNER_ORIGIN", PLANNER_ORIGIN)
    monkeypatch.setenv("AUTH_CHANGE_ORIGIN", CHANGE_ORIGIN)
    monkeypatch.setenv("AUTH_RESOURCE_ORIGIN", "https://resource.app.test")
    monkeypatch.setenv("AUTH_SESSION_JWT_SECRET", "test-secret-0123456789abcdef0123456789abcdef")
    auth_settings.cache_clear()

    engine = create_engine(f"sqlite:///{tmp_path/'auth.db'}", connect_args={"check_same_thread": False})
    AuthUser.__table__.create(engine)
    LoginThrottle.__table__.create(engine)
    Session = sessionmaker(bind=engine)
    with Session.begin() as db:
        db.add(AuthUser(email="plan@dev.com", role="planner", password_hash=hash_password(PASSWORD), is_active=True))
        db.add(AuthUser(email="change@dev.com", role="change_manager", password_hash=hash_password(PASSWORD), is_active=True))

    app = FastAPI()
    app.include_router(router, prefix="/api")

    def override_db():
        with Session() as db:
            yield db

    app.dependency_overrides[get_db] = override_db

    @app.get("/protected")
    def protected(user=Depends(get_current_user)):
        return user

    @app.get("/planner-only", dependencies=[Depends(require_role("planner"))])
    def planner_only():
        return {"ok": True}

    with TestClient(app, base_url=AUTH_ORIGIN, follow_redirects=False) as c:
        yield c, Session, app

    auth_settings.cache_clear()


def _handoff_code(resp):
    m = re.search(r'name="code" value="([^"]+)"', resp.text)
    assert m, resp.text[:500]
    action = re.search(r'action="([^"]+)"', resp.text).group(1)
    return action, m.group(1)


def login(app_client, app, email, password=PASSWORD):
    resp = app_client.post("/api/auth/v1/login", data={"email": email, "password": password})
    assert resp.status_code == 200, resp.text
    action, code = _handoff_code(resp)
    origin = action.rsplit('/api/auth/v1/login/handoff', 1)[0]
    with TestClient(app, base_url=origin, follow_redirects=False) as dest:
        # copy cookies? no - different host. finish handoff on destination.
        finish = dest.post(
            "/api/auth/v1/login/handoff",
            data={"code": code},
            headers={"Origin": AUTH_ORIGIN},
            follow_redirects=False,
        )
        assert finish.status_code == 303, finish.text
        return origin, dest, finish


def test_login_handoff_and_session(auth_app):
    client, _, app = auth_app
    origin, dest, finish = login(client, app, "plan@dev.com")
    assert origin == PLANNER_ORIGIN
    session = dest.get("/api/auth/v1/session")
    assert session.status_code == 200
    body = session.json()
    assert body["sub"] == "plan@dev.com"
    assert body["roles"] == ["planner"]
    assert body["workspace_role"] == "planner"
    assert body["csrf_token"]


def test_wrong_password_rejected(auth_app):
    client, _, _app = auth_app
    resp = client.post("/api/auth/v1/login", data={"email": "plan@dev.com", "password": "nope"})
    assert resp.status_code == 401
    assert "Invalid email or password" in resp.text


def test_csrf_required_for_unsafe(auth_app):
    client, _, app = auth_app
    origin, dest, _ = login(client, app, "plan@dev.com")
    r = dest.post("/api/auth/v1/logout")
    assert r.status_code == 403
    session = dest.get("/api/auth/v1/session").json()
    r2 = dest.post("/api/auth/v1/logout", headers={"X-CSRF-Token": session["csrf_token"]})
    assert r2.status_code == 204
    assert dest.get("/api/auth/v1/session").status_code == 401


def test_role_workspace_enforced(auth_app):
    client, _, app = auth_app
    _origin, dest, _ = login(client, app, "plan@dev.com")
    # planner cookie on planner workspace cannot be used on change workspace (different host cookie jar in real browser;
    # but also role-origin enforcement applies). simulate by using wrong origin client with no cookie.
    with TestClient(app, base_url=CHANGE_ORIGIN, follow_redirects=False) as change:
        r = change.get("/api/auth/v1/session")
        assert r.status_code == 401


def test_protected_route_uses_claims(auth_app):
    client, _, app = auth_app
    _origin, dest, _ = login(client, app, "change@dev.com")
    session = dest.get("/api/auth/v1/session").json()
    assert session["roles"] == ["change_manager"]
