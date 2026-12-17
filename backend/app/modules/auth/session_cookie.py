"""Host-only cookies carrying an application-signed session JWT."""

import secrets
from hashlib import sha256
from time import time

import jwt
from fastapi import HTTPException, Request, Response

from .config import CookieSettings

NO_STORE = {"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"}
SESSION_TYPE = "ecm-session+jwt"
LOCAL_KEY = secrets.token_bytes(32)


def request_origin(request: Request) -> str:
    return f"{request.url.scheme}://{request.url.netloc}"


def session_digest(value: str) -> str:
    return sha256(value.encode()).hexdigest()


def set_session_cookie(response: Response, settings: CookieSettings, value: str, max_age: int) -> None:
    response.set_cookie(
        settings.auth_cookie_name, value, max_age=max_age,
        path=settings.auth_cookie_path, secure=True, httponly=True, samesite="lax",
    )


def _signing_key(settings: CookieSettings) -> bytes:
    if settings.auth_session_jwt_secret:
        return settings.auth_session_jwt_secret.get_secret_value().encode()
    if settings.auth_provider == "local":
        return LOCAL_KEY
    raise HTTPException(503, "Session signing key is unavailable")


def issue_session_cookie(
    response: Response, settings: CookieSettings, *, session_id: str, subject: str,
    origin: str, role: str | None, expires_at: int,
) -> None:
    now = int(time())
    token = jwt.encode(
        {
            "iss": settings.login_origin or "ecm-platform",
            "aud": origin, "sub": subject, "jti": session_id,
            "provider": settings.auth_provider, "role": role or "",
            "iat": now, "exp": expires_at,
        },
        _signing_key(settings), algorithm="HS256", headers={"typ": SESSION_TYPE},
    )
    set_session_cookie(response, settings, token, max(0, expires_at - now))


def read_session_cookie(request: Request, settings: CookieSettings) -> dict:
    token = request.cookies.get(settings.auth_cookie_name, "")
    if not token or len(token) > 4096:
        raise HTTPException(401, "Authentication required")
    try:
        if jwt.get_unverified_header(token).get("typ") != SESSION_TYPE:
            raise jwt.InvalidTokenError("Unexpected session JWT type")
        claims = jwt.decode(
            token, _signing_key(settings), algorithms=["HS256"],
            issuer=settings.login_origin or "ecm-platform", audience=request_origin(request),
            options={"require": ["iss", "aud", "sub", "jti", "provider", "role", "iat", "exp"], "strict_aud": True},
        )
        if claims["provider"] != settings.auth_provider:
            raise jwt.InvalidTokenError("Wrong session provider")
    except (jwt.PyJWTError, TypeError, ValueError, OverflowError) as exc:
        raise HTTPException(401, "Invalid or expired session") from exc
    return claims
