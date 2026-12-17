"""Password hashing and stateless access-token helpers."""

from __future__ import annotations

import hmac
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any

import bcrypt
import jwt

from .config import AuthSettings

ALGORITHM = "HS256"
TOKEN_TYPE = "access"


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt(rounds=12)).decode("utf-8")


def verify_password(plain_password: str, hashed_password: str) -> bool:
    try:
        return bcrypt.checkpw(plain_password.encode("utf-8"), hashed_password.encode("utf-8"))
    except Exception:
        return False


def dummy_password_hash() -> str:
    # Stable-enough per-process dummy hash to reduce timing/user-enumeration signal.
    return hash_password("not-a-real-password")


def _secret(settings: AuthSettings) -> str:
    return settings.auth_session_jwt_secret.get_secret_value()


def issue_access_token(
    *,
    settings: AuthSettings,
    subject: str,
    role: str,
    origin: str,
    expires_in_seconds: int | None = None,
) -> tuple[str, str, int]:
    now = datetime.now(timezone.utc)
    lifetime = expires_in_seconds or settings.auth_cookie_max_age_seconds
    exp = now + timedelta(seconds=lifetime)
    csrf = secrets.token_urlsafe(32)
    claims: dict[str, Any] = {
        "iss": settings.login_origin or "techgium-auth",
        "aud": origin,
        "sub": subject,
        "role": role,
        "csrf": csrf,
        "typ": TOKEN_TYPE,
        "iat": int(now.timestamp()),
        "exp": int(exp.timestamp()),
        "jti": secrets.token_urlsafe(16),
    }
    token = jwt.encode(claims, _secret(settings), algorithm=ALGORITHM)
    return token, csrf, lifetime


def decode_access_token(*, settings: AuthSettings, token: str, origin: str) -> dict[str, Any]:
    try:
        claims = jwt.decode(
            token,
            _secret(settings),
            algorithms=[ALGORITHM],
            issuer=settings.login_origin or "techgium-auth",
            audience=origin,
            options={"require": ["iss", "aud", "sub", "role", "csrf", "iat", "exp", "typ"]},
        )
    except jwt.PyJWTError as exc:
        raise ValueError("Invalid or expired session") from exc
    if claims.get("typ") != TOKEN_TYPE:
        raise ValueError("Invalid or expired session")
    if not isinstance(claims.get("sub"), str) or not claims["sub"]:
        raise ValueError("Invalid or expired session")
    if not isinstance(claims.get("role"), str) or not claims["role"]:
        raise ValueError("Invalid or expired session")
    if not isinstance(claims.get("csrf"), str) or not claims["csrf"]:
        raise ValueError("Invalid or expired session")
    return claims


def issue_handoff_token(*, settings: AuthSettings, subject: str, role: str, source_origin: str, destination_origin: str) -> str:
    now = datetime.now(timezone.utc)
    claims = {
        "iss": settings.login_origin or "techgium-auth",
        "aud": destination_origin,
        "sub": subject,
        "role": role,
        "source": source_origin,
        "typ": "handoff",
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(seconds=60)).timestamp()),
        "jti": secrets.token_urlsafe(16),
    }
    return jwt.encode(claims, _secret(settings), algorithm=ALGORITHM)


def decode_handoff_token(*, settings: AuthSettings, token: str, destination_origin: str, source_origin: str | None) -> dict[str, Any]:
    try:
        claims = jwt.decode(
            token,
            _secret(settings),
            algorithms=[ALGORITHM],
            issuer=settings.login_origin or "techgium-auth",
            audience=destination_origin,
            options={"require": ["iss", "aud", "sub", "role", "source", "iat", "exp", "typ"]},
        )
    except jwt.PyJWTError as exc:
        raise ValueError("Invalid or expired sign-in transfer") from exc
    if claims.get("typ") != "handoff":
        raise ValueError("Invalid or expired sign-in transfer")
    if source_origin and claims.get("source") != source_origin:
        raise ValueError("Invalid or expired sign-in transfer")
    return claims


def matches_csrf(header_value: str, claim_value: str) -> bool:
    return bool(header_value) and hmac.compare_digest(header_value.encode(), claim_value.encode())
