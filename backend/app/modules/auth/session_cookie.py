"""Shared cookie and response settings for both authentication providers."""

from hashlib import sha256

from fastapi import Response

from .config import CookieSettings

NO_STORE = {"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"}


def session_digest(value: str) -> str:
    return sha256(value.encode()).hexdigest()


def set_session_cookie(response: Response, settings: CookieSettings, value: str, max_age: int) -> None:
    response.set_cookie(
        settings.auth_cookie_name, value, max_age=max_age,
        path=settings.auth_cookie_path, secure=True, httponly=True, samesite="lax",
    )
