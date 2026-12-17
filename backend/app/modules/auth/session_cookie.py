"""Host-only cookies carrying an application-signed access JWT."""

from __future__ import annotations

from fastapi import Request, Response

from .config import AuthSettings
from .security import decode_access_token, issue_access_token

NO_STORE = {"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"}


def request_origin(request: Request) -> str:
    return f"{request.url.scheme}://{request.url.netloc}"


def set_auth_cookie(response: Response, settings: AuthSettings, value: str, max_age: int) -> None:
    response.set_cookie(
        settings.auth_cookie_name,
        value,
        max_age=max_age,
        path=settings.auth_cookie_path,
        secure=True,
        httponly=True,
        samesite="lax",
    )


def clear_auth_cookie(response: Response, settings: AuthSettings) -> None:
    set_auth_cookie(response, settings, "", 0)


def issue_auth_cookie(
    response: Response,
    settings: AuthSettings,
    *,
    subject: str,
    role: str,
    origin: str,
) -> str:
    token, csrf, max_age = issue_access_token(settings=settings, subject=subject, role=role, origin=origin)
    set_auth_cookie(response, settings, token, max_age)
    return csrf


def read_auth_cookie(request: Request, settings: AuthSettings) -> dict:
    token = request.cookies.get(settings.auth_cookie_name, "")
    if not token or len(token) > 8192:
        raise ValueError("Missing session")
    return decode_access_token(settings=settings, token=token, origin=request_origin(request))
