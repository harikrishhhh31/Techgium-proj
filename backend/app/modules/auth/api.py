"""Login routes and public authentication dependencies."""

import hmac
import secrets
from time import time
from typing import Annotated, Any
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

import jwt
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import RedirectResponse
from pydantic import ValidationError
from sqlalchemy import delete, update
from sqlalchemy.orm import Session

from app.db.session import get_db

from .config import CookieSettings, cookie_settings
from .local import LoginForm, local_sign_in, local_sign_in_page, require_local_origin
from .models import AuthSession, LocalSession, LocalUser, LoginAttempt
from .oidc import Keycloak, ProviderUnavailable, TokenRejected, get_keycloak, sha256_urlsafe
from .session_cookie import NO_STORE, session_digest, set_session_cookie

router = APIRouter(prefix="/auth/v1", tags=["auth"])
ROLES = frozenset({"change_manager", "resource_manager", "planner"})
SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})
LOGIN_MAX_AGE = 600
Db = Annotated[Session, Depends(get_db)]
Oidc = Annotated[Keycloak | None, Depends(get_keycloak)]


def _cookie_settings() -> CookieSettings:
    try:
        return cookie_settings()
    except ValidationError as exc:
        raise HTTPException(503, "Session cookie configuration is unavailable") from exc


def _require_session(request: Request, db: Db) -> AuthSession | LocalSession:
    settings = _cookie_settings()
    sid = request.cookies.get(settings.auth_cookie_name)
    model = LocalSession if settings.auth_provider == "local" else AuthSession
    session = db.get(model, session_digest(sid)) if sid else None
    if session is None or session.expires_at <= time():
        raise HTTPException(401, "Authentication required")
    if isinstance(session, LocalSession):
        require_local_origin(request, settings)
    if request.method not in SAFE_METHODS:
        supplied = request.headers.get("X-CSRF-Token", "")
        if not hmac.compare_digest(supplied.encode(), session.csrf.encode()):
            raise HTTPException(403, "Invalid CSRF token")
    return session


SessionRecord = Annotated[AuthSession | LocalSession, Depends(_require_session)]


def _lock_session(db: Session, session: AuthSession) -> None:
    # The conditional write serializes refresh-token rotation and logout across workers.
    result = db.execute(
        update(AuthSession)
        .where(AuthSession.id == session.id, AuthSession.version == session.version)
        .values(version=AuthSession.version + 1)
    )
    if not result.rowcount:
        db.rollback()
        raise HTTPException(409, "Session changed. Retry the request.")


def _refresh(db: Session, oidc: Keycloak, session: AuthSession) -> dict[str, Any]:
    _lock_session(db, session)
    try:
        tokens = oidc.tokens({"grant_type": "refresh_token", "refresh_token": session.refresh_token})
    except ProviderUnavailable as exc:
        db.rollback()
        raise HTTPException(503, "Keycloak token refresh is unavailable") from exc
    except TokenRejected as exc:
        db.delete(session)
        db.commit()
        raise HTTPException(401, "Session expired") from exc

    try:
        access = oidc.validate_tokens(tokens, nonce=session.nonce, subject=session.subject)
        refresh_token = tokens.get("refresh_token", session.refresh_token)
        if not isinstance(refresh_token, str) or not refresh_token:
            raise TokenRejected
    except (TokenRejected, ProviderUnavailable) as exc:
        # Keycloak may already have rotated the old refresh token.
        db.delete(session)
        db.commit()
        if isinstance(exc, ProviderUnavailable):
            raise HTTPException(503, "Keycloak signing keys are unavailable") from exc
        raise HTTPException(401, "Session tokens were rejected") from exc

    session.access_token = tokens["access_token"]
    session.id_token = tokens.get("id_token", session.id_token)
    session.refresh_token = refresh_token
    db.commit()
    return access


def _user_claims(db: Session, oidc: Keycloak, session: AuthSession) -> dict[str, Any]:
    try:
        claims = oidc.claims(session.access_token, access=True)
    except jwt.ExpiredSignatureError:
        return _refresh(db, oidc, session)
    except TokenRejected as exc:
        raise HTTPException(401, "Session token was rejected") from exc
    except ProviderUnavailable as exc:
        raise HTTPException(503, "Keycloak signing keys are unavailable") from exc
    if claims["sub"] != session.subject:
        raise HTTPException(401, "Session token was rejected")
    return claims


def get_current_user(session: SessionRecord, db: Db, oidc: Oidc) -> dict[str, Any]:
    """Identify a session user. Unsafe requests must supply a valid CSRF token."""
    if isinstance(session, LocalSession):
        user = db.get(LocalUser, session.email)
        if user is None:
            raise HTTPException(401, "Authentication required")
        return {"sub": user.email, "roles": [user.role] if user.role in ROLES else []}
    if oidc is None:
        raise HTTPException(401, "Authentication required")
    claims = _user_claims(db, oidc, session)
    realm = claims.get("realm_access")
    roles = realm.get("roles") if isinstance(realm, dict) else None
    return {
        "sub": claims["sub"],
        "roles": sorted(role for role in ROLES if isinstance(roles, list) and role in roles),
    }


def get_current_user_roles(user: Annotated[dict, Depends(get_current_user)]) -> list[str]:
    """Return the current user's recognized application roles."""
    return user["roles"]


def require_app_access(roles: Annotated[list[str], Depends(get_current_user_roles)]) -> None:
    """Require membership in at least one recognized application role."""
    if not ROLES.intersection(roles):
        raise HTTPException(403, "Application role required")


def require_role(role: str):
    """Require an explicitly allowed role and deny access when it is absent."""
    def check_role(
        roles: Annotated[list[str], Depends(get_current_user_roles)],
    ) -> None:
        if role not in ROLES or role not in roles:
            raise HTTPException(403, "Role required")

    return check_role


@router.get("/login")
def login(request: Request, db: Db, oidc: Oidc) -> Response:
    if oidc is None:
        return local_sign_in_page(request, db, _cookie_settings())
    now = int(time())
    login_id = secrets.token_urlsafe(32)
    attempt = LoginAttempt(
        id=session_digest(login_id),
        state=secrets.token_urlsafe(32),
        nonce=secrets.token_urlsafe(32),
        verifier=secrets.token_urlsafe(64),
        expires_at=now + LOGIN_MAX_AGE,
    )
    db.execute(delete(LoginAttempt).where(LoginAttempt.expires_at <= now))
    db.execute(delete(AuthSession).where(AuthSession.expires_at <= now))
    db.add(attempt)
    db.commit()
    endpoint = urlsplit(str(oidc.settings.keycloak_authorization_url))
    query = dict(parse_qsl(endpoint.query))
    query.update(
        response_type="code",
        scope="openid",
        client_id=oidc.settings.keycloak_client_id,
        redirect_uri=str(oidc.settings.auth_redirect_uri),
        state=attempt.state,
        nonce=attempt.nonce,
        code_challenge=sha256_urlsafe(attempt.verifier),
        code_challenge_method="S256",
    )
    response = RedirectResponse(urlunsplit(endpoint._replace(query=urlencode(query))), headers=NO_STORE)
    set_session_cookie(response, oidc.settings, login_id, LOGIN_MAX_AGE)
    return response


@router.post("/login")
def password_login(request: Request, db: Db, form: LoginForm) -> Response:
    settings = _cookie_settings()
    if settings.auth_provider != "local":
        raise HTTPException(404, "Local login is disabled")
    return local_sign_in(request, db, settings, form)


@router.get("/callback")
def callback(
    request: Request, db: Db, oidc: Oidc, code: str = "", state: str = "",
) -> RedirectResponse:
    if oidc is None:
        raise HTTPException(404, "OIDC login is disabled")
    login_id = request.cookies.get(oidc.settings.auth_cookie_name)
    attempt = db.get(LoginAttempt, session_digest(login_id)) if login_id else None
    if (
        not code or attempt is None or attempt.expires_at <= time()
        or not hmac.compare_digest(attempt.state.encode(), state.encode())
    ):
        raise HTTPException(401, "Invalid login attempt")

    nonce, verifier = attempt.nonce, attempt.verifier
    consumed = db.execute(delete(LoginAttempt).where(LoginAttempt.id == attempt.id))
    if not consumed.rowcount:
        raise HTTPException(401, "Invalid login attempt")
    db.commit()

    try:
        tokens = oidc.tokens({
            "grant_type": "authorization_code",
            "code": code,
            "redirect_uri": str(oidc.settings.auth_redirect_uri),
            "code_verifier": verifier,
        })
        claims = oidc.validate_tokens(tokens, nonce=nonce)
        refresh_token = tokens.get("refresh_token")
        if not isinstance(refresh_token, str) or not refresh_token:
            raise TokenRejected
    except TokenRejected as exc:
        raise HTTPException(401, "Login tokens were rejected") from exc
    except ProviderUnavailable as exc:
        raise HTTPException(503, "Keycloak login is unavailable") from exc

    session_id = secrets.token_urlsafe(32)
    max_age = oidc.settings.auth_cookie_max_age_seconds
    db.add(AuthSession(
        id=session_digest(session_id),
        subject=claims["sub"],
        nonce=nonce,
        csrf=secrets.token_urlsafe(32),
        id_token=tokens["id_token"],
        access_token=tokens["access_token"],
        refresh_token=refresh_token,
        expires_at=int(time()) + max_age,
    ))
    db.commit()
    app_path = oidc.settings.auth_cookie_path.rstrip("/") + "/"
    response = RedirectResponse(app_path, status_code=303, headers=NO_STORE)
    set_session_cookie(response, oidc.settings, session_id, max_age)
    return response


@router.get("/session")
def session_info(
    response: Response,
    session: SessionRecord,
    user: Annotated[dict, Depends(get_current_user)],
) -> dict:
    response.headers.update(NO_STORE)
    return {**user, "csrf_token": session.csrf}


@router.post("/refresh", status_code=204)
def refresh(session: SessionRecord, db: Db, oidc: Oidc) -> Response:
    if isinstance(session, LocalSession) or oidc is None:
        raise HTTPException(404, "Token refresh is unavailable for local login")
    _refresh(db, oidc, session)
    return Response(status_code=204, headers=NO_STORE)


@router.post("/logout", status_code=204)
def logout(session: SessionRecord, db: Db, oidc: Oidc) -> Response:
    if isinstance(session, LocalSession):
        db.delete(session)
        db.commit()
        response = Response(status_code=204, headers=NO_STORE)
        set_session_cookie(response, _cookie_settings(), "", 0)
        return response
    if oidc is None:
        raise HTTPException(401, "Authentication required")
    _lock_session(db, session)
    refresh_token = session.refresh_token
    db.delete(session)
    db.commit()

    try:
        oidc.logout(refresh_token)
        response = Response(status_code=204, headers=NO_STORE)
    except ProviderUnavailable:
        response = Response(status_code=502, headers=NO_STORE)
    set_session_cookie(response, oidc.settings, "", 0)
    return response
