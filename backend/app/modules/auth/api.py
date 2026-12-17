"""Cookie-JWT authentication routes and dependencies."""

from __future__ import annotations

import hmac
from time import time
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import HTMLResponse, RedirectResponse
from sqlalchemy import delete, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db.session import get_db

from .config import ROLES, auth_settings
from .models import AuthUser, LoginThrottle
from .security import decode_access_token, dummy_password_hash, matches_csrf, verify_password
from .session_cookie import NO_STORE, clear_auth_cookie, issue_auth_cookie, read_auth_cookie, request_origin
from .workspace import complete_handoff, require_allowed_origin, role_destination, start_session, workspace_role

router = APIRouter(prefix="/auth/v1", tags=["auth"])
SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})
Db = Annotated[Session, Depends(get_db)]
_DUMMY_HASH = dummy_password_hash()


def _settings():
    try:
        return auth_settings()
    except Exception as exc:
        raise HTTPException(503, "Auth configuration is unavailable") from exc


def _reserve_attempt(db: Session, key: str, window: int, limit: int) -> bool:
    def increment() -> bool:
        return bool(db.execute(
            update(LoginThrottle)
            .where(LoginThrottle.id == key, LoginThrottle.window == window, LoginThrottle.attempts < limit)
            .values(attempts=LoginThrottle.attempts + 1)
        ).rowcount)

    if increment():
        return True
    if db.get(LoginThrottle, (key, window)) is not None:
        return False
    try:
        with db.begin_nested():
            db.add(LoginThrottle(id=key, window=window, attempts=1))
    except IntegrityError:
        return increment()
    return True


def _check_rate_limit(db: Session, email: str) -> bool:
    settings = _settings()
    now = int(time())
    window = now // 60
    db.execute(delete(LoginThrottle).where(LoginThrottle.window < window))
    allowed = _reserve_attempt(db, "login", window, settings.auth_login_rate_limit_per_minute) and _reserve_attempt(
        db, f"email:{email}", window, settings.auth_login_rate_limit_per_email_per_minute
    )
    db.commit()
    return allowed


def _load_user(db: Session, email: str) -> AuthUser | None:
    if not email:
        return None
    return db.get(AuthUser, email.strip().casefold())


def _user_roles(user: AuthUser | None) -> list[str]:
    if user is None or not user.is_active:
        return []
    return [user.role] if user.role in ROLES else []


def _login_page(*, error: str = "", status: int = 200) -> HTMLResponse:
    msg = f'<p role="alert" style="color:#b91c1c">{error}</p>' if error else ""
    html = f"""<!doctype html>
<html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">
<title>Sign in · TECM Platform</title>
<style>
body{{font-family:system-ui,-apple-system,sans-serif;background:#f6f7fb;margin:0;display:grid;place-items:center;min-height:100vh;color:#111}}
main{{background:#fff;padding:32px;border:1px solid #e5e7eb;border-radius:12px;width:min(420px,calc(100vw - 32px));box-shadow:0 8px 24px rgba(0,0,0,.06)}}
h1{{margin:0 0 8px;font-size:1.5rem}} p{{margin:0 0 16px;color:#444}}
label{{display:block;margin:12px 0 6px;font-weight:600}} input{{width:100%;padding:10px 12px;border:1px solid #cbd5e1;border-radius:8px;font:inherit;box-sizing:border-box}}
button{{margin-top:18px;width:100%;padding:10px 12px;border:0;border-radius:8px;background:#0f766e;color:#fff;font:inherit;font-weight:600;cursor:pointer}}
</style></head>
<body><main>
<h1>Sign in</h1>
<p>Use your assigned TECM Platform account.</p>
{msg}
<form method=\"post\" action=\"/api/auth/v1/login\">
  <label for=\"email\">Email</label>
  <input id=\"email\" name=\"email\" type=\"email\" autocomplete=\"username\" required />
  <label for=\"password\">Password</label>
  <input id=\"password\" name=\"password\" type=\"password\" autocomplete=\"current-password\" required />
  <button type=\"submit\">Sign in</button>
</form>
</main></body></html>"""
    return HTMLResponse(html, status_code=status, headers={**NO_STORE, "X-Content-Type-Options": "nosniff"})


def _claims_or_401(request: Request) -> dict[str, Any]:
    settings = _settings()
    try:
        claims = read_auth_cookie(request, settings)
    except ValueError as exc:
        raise HTTPException(401, "Authentication required") from exc
    role = claims.get("role")
    if role not in ROLES:
        raise HTTPException(401, "Authentication required")
    # Workspace-origin enforcement: a cookie is only valid on its audience origin,
    # which decode_access_token already enforces. Also ensure role matches workspace.
    expected_role = workspace_role(settings, request_origin(request))
    if expected_role and role != expected_role:
        raise HTTPException(403, "Account is not authorized for this workspace")
    return claims


def get_current_user(request: Request) -> dict[str, Any]:
    claims = _claims_or_401(request)
    if request.method not in SAFE_METHODS:
        supplied = request.headers.get("X-CSRF-Token", "")
        if not matches_csrf(supplied, claims.get("csrf", "")):
            raise HTTPException(403, "Invalid CSRF token")
    return {"sub": claims["sub"], "email": claims["sub"], "roles": [claims["role"]]}


def get_current_user_roles(user: Annotated[dict, Depends(get_current_user)]) -> list[str]:
    return user["roles"]


def require_app_access(roles: Annotated[list[str], Depends(get_current_user_roles)]) -> None:
    if not set(ROLES).intersection(roles):
        raise HTTPException(403, "Application role required")


def require_role(role: str):
    def check_role(roles: Annotated[list[str], Depends(get_current_user_roles)]) -> None:
        if role not in ROLES or role not in roles:
            raise HTTPException(403, "Role required")

    return check_role


@router.get("/login", summary="Show the common sign-in page")
def login_page(request: Request) -> Response:
    settings = _settings()
    origin = require_allowed_origin(request, settings)
    try:
        claims = read_auth_cookie(request, settings)
        role = claims.get("role")
        if role in ROLES:
            dest = role_destination(settings, role) or origin
            # If already on correct workspace, go to app root.
            if dest == origin:
                return RedirectResponse(settings.auth_cookie_path.rstrip("/") + "/" or "/", status_code=303, headers=NO_STORE)
            return start_session(request, settings, subject=claims["sub"], role=role)
    except Exception:
        pass
    return _login_page()


@router.post("/login", summary="Sign in with email and password")
async def login(request: Request, db: Db) -> Response:
    settings = _settings()
    origin = require_allowed_origin(request, settings)
    content_type = request.headers.get("content-type", "")
    if "application/json" in content_type:
        payload = await request.json()
        email = str(payload.get("email", "")).strip().casefold()
        password = str(payload.get("password", ""))
    else:
        form = await request.form()
        email = str(form.get("email", "")).strip().casefold()
        password = str(form.get("password", ""))
    if not email or not password:
        if "application/json" in content_type:
            raise HTTPException(400, "Email and password are required")
        return _login_page(error="Email and password are required.", status=400)

    if not _check_rate_limit(db, email):
        if "application/json" in content_type:
            raise HTTPException(429, "Too many sign-in attempts. Try again later.")
        return _login_page(error="Too many sign-in attempts. Try again later.", status=429)

    user = _load_user(db, email)
    stored_hash = user.password_hash if user and user.is_active else _DUMMY_HASH
    valid = verify_password(password, stored_hash) and user is not None and user.is_active
    if not valid:
        if "application/json" in content_type:
            raise HTTPException(401, "Invalid email or password")
        return _login_page(error="Invalid email or password.", status=401)

    roles = _user_roles(user)
    if not roles:
        if "application/json" in content_type:
            raise HTTPException(403, "Application role required")
        return _login_page(error="Your account has no application role.", status=403)

    role = roles[0]
    if settings.workspace_origins and role not in settings.workspace_origins:
        if "application/json" in content_type:
            raise HTTPException(403, "Account is not authorized for this workspace")
        return _login_page(error="Account is not authorized for a workspace.", status=403)

    return start_session(request, settings, subject=user.email, role=role)


@router.post("/login/handoff", summary="Complete sign-in on the role workspace")
async def finish_workspace_sign_in(request: Request) -> Response:
    settings = _settings()
    content_type = request.headers.get("content-type", "")
    if "application/json" in content_type:
        payload = await request.json()
        code = str(payload.get("code", ""))
    else:
        form = await request.form()
        code = str(form.get("code", ""))
    claims = complete_handoff(request, settings, code)
    destination = request_origin(request)
    response = RedirectResponse(settings.auth_cookie_path.rstrip("/") + "/" or "/", status_code=303, headers=NO_STORE)
    issue_auth_cookie(response, settings, subject=claims["sub"], role=claims["role"], origin=destination)
    return response


@router.get("/session", summary="Read session roles and the CSRF token")
def session_info(request: Request, response: Response, user: Annotated[dict, Depends(get_current_user)]) -> dict:
    response.headers.update(NO_STORE)
    settings = _settings()
    claims = _claims_or_401(request)
    result = {**user, "csrf_token": claims["csrf"]}
    role = workspace_role(settings, request_origin(request))
    if role:
        result["workspace_role"] = role
    return result


@router.post("/logout", summary="End the current session", status_code=204)
def logout(request: Request) -> Response:
    settings = _settings()
    # Require a valid session + CSRF to logout (unsafe method already enforced by dependency when used),
    # but logout should still be safe/idempotent for browser flows.
    try:
        claims = read_auth_cookie(request, settings)
        supplied = request.headers.get("X-CSRF-Token", "")
        if not matches_csrf(supplied, claims.get("csrf", "")):
            raise HTTPException(403, "Invalid CSRF token")
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(401, "Authentication required") from exc
    response = Response(status_code=204, headers=NO_STORE)
    clear_auth_cookie(response, settings)
    return response
