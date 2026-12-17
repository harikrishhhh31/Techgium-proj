"""Loopback-only password authentication for local development."""

import hmac
import secrets
from functools import lru_cache
from hashlib import scrypt
from html import escape
from ipaddress import ip_address
from time import time
from typing import Annotated
from urllib.parse import parse_qs

from fastapi import Depends, HTTPException, Request, Response
from fastapi.responses import HTMLResponse, RedirectResponse
from sqlalchemy import delete, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .config import CookieSettings
from .models import LocalLoginChallenge, LocalLoginThrottle, LocalSession, LocalUser
from .session_cookie import NO_STORE, session_digest, set_session_cookie

CHALLENGE_LIFETIME = 300
LOGIN_HEADERS = {
    **NO_STORE,
    "Referrer-Policy": "same-origin",
    "Content-Security-Policy": (
        "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; "
        "frame-ancestors 'none'; base-uri 'none'"
    ),
    "X-Content-Type-Options": "nosniff",
}


def require_local_origin(request: Request, settings: CookieSettings) -> None:
    try:
        is_loopback = request.client is not None and ip_address(request.client.host).is_loopback
    except ValueError:
        is_loopback = False
    origin = str(settings.auth_local_origin).rstrip("/")
    if not is_loopback or f"{request.url.scheme}://{request.url.netloc}" != origin:
        raise HTTPException(403, "Local sign-in is available only at its configured localhost origin")


def _password_digest(password: str, salt: bytes) -> bytes:
    # OWASP scrypt profile: N=2^15, r=8, p=3.
    return scrypt(password.encode(), salt=salt, n=2**15, r=8, p=3, maxmem=64 * 1024 * 1024, dklen=32)


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    return f"scrypt${salt.hex()}${_password_digest(password, salt).hex()}"


@lru_cache
def _dummy_hash() -> str:
    return hash_password(secrets.token_urlsafe(32))


def _password_matches(password: str, stored_hash: str) -> bool:
    try:
        scheme, salt, expected = stored_hash.split("$")
        return scheme == "scrypt" and hmac.compare_digest(
            _password_digest(password, bytes.fromhex(salt)), bytes.fromhex(expected)
        )
    except ValueError:
        return False


def _reserve_attempt(db: Session, key: str, window: int, limit: int) -> bool:
    def increment():
        return db.execute(
            update(LocalLoginThrottle)
            .where(
                LocalLoginThrottle.id == key,
                LocalLoginThrottle.window == window,
                LocalLoginThrottle.attempts < limit,
            )
            .values(attempts=LocalLoginThrottle.attempts + 1)
        ).rowcount

    if increment():
        return True
    if db.get(LocalLoginThrottle, (key, window)) is not None:
        return False
    try:
        with db.begin_nested():
            db.add(LocalLoginThrottle(id=key, window=window, attempts=1))
    except IntegrityError:
        return bool(increment())
    return True


def _check_rate_limit(db: Session, email: str, now: int) -> bool:
    window = now // 60
    db.execute(delete(LocalLoginThrottle).where(LocalLoginThrottle.window < window))
    allowed = _reserve_attempt(db, "local", window, 30) and _reserve_attempt(
        db, session_digest(email), window, 5
    )
    db.commit()
    return allowed


async def login_form_data(request: Request) -> dict[str, str]:
    if request.headers.get("content-type", "").split(";")[0] != "application/x-www-form-urlencoded":
        raise HTTPException(415, "Submit the sign-in form")
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > 4096:
            raise HTTPException(413, "Sign-in form is too large")
        body.extend(chunk)
    try:
        fields = parse_qs(body.decode(), encoding="utf-8", errors="strict", max_num_fields=3)
    except ValueError as exc:
        raise HTTPException(400, "Invalid sign-in form") from exc
    return {key: values[0] for key, values in fields.items() if len(values) == 1}


LoginForm = Annotated[dict[str, str], Depends(login_form_data)]


def _sign_in_page(
    db: Session, settings: CookieSettings, message: str = "", status: int = 200
) -> HTMLResponse:
    now = int(time())
    challenge_id, csrf = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
    db.execute(delete(LocalLoginChallenge).where(LocalLoginChallenge.expires_at <= now))
    db.execute(delete(LocalSession).where(LocalSession.expires_at <= now))
    db.add(LocalLoginChallenge(
        id=session_digest(challenge_id),
        csrf_digest=session_digest(csrf),
        expires_at=now + CHALLENGE_LIFETIME,
    ))
    db.commit()

    error = f'<p role="alert">{escape(message)}</p>' if message else ""
    response = HTMLResponse(f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sign in · TECHgium</title>
<style>
  * {{ box-sizing: border-box; }}
  body {{ margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px;
          background: #f1f5f9; color: #0f172a; font: 16px system-ui, sans-serif; }}
  main {{ width: min(100%, 400px); background: white; border: 1px solid #cbd5e1;
          border-radius: 12px; padding: 32px; }}
  h1 {{ font-size: 24px; margin: 0 0 24px; }}
  label, input, button {{ display: block; width: 100%; }}
  label {{ margin-top: 16px; font-size: 14px; font-weight: 600; }}
  input, button {{ margin-top: 6px; padding: 10px 12px; border-radius: 6px; font: inherit; }}
  input {{ border: 1px solid #94a3b8; }}
  button {{ background: #1847a8; color: white; border: 0; margin-top: 24px; cursor: pointer; }}
  :focus-visible {{ outline: 3px solid #2f6fed; outline-offset: 2px; }}
  [role=alert] {{ color: #9f1239; }}
</style>
</head>
<body>
<main>
  <h1>Sign in to TECHgium</h1>
  {error}
  <form method="post">
    <input type="hidden" name="csrf" value="{escape(csrf)}">
    <label for="email">Email</label>
    <input id="email" name="email" type="email" autocomplete="username" maxlength="254" required>
    <label for="password">Password</label>
    <input id="password" name="password" type="password" autocomplete="current-password" maxlength="256" required>
    <button type="submit">Sign in</button>
  </form>
</main>
</body>
</html>""", status_code=status, headers=LOGIN_HEADERS)
    if status == 429:
        response.headers["Retry-After"] = "60"
    set_session_cookie(response, settings, challenge_id, CHALLENGE_LIFETIME)
    return response


def local_sign_in_page(request: Request, db: Session, settings: CookieSettings) -> Response:
    require_local_origin(request, settings)
    sid = request.cookies.get(settings.auth_cookie_name)
    session = db.get(LocalSession, session_digest(sid)) if sid else None
    if session and session.expires_at > time() and db.get(LocalUser, session.email):
        return RedirectResponse("/", status_code=303, headers=NO_STORE)
    return _sign_in_page(db, settings)


def local_sign_in(
    request: Request, db: Session, settings: CookieSettings, fields: dict[str, str]
) -> Response:
    require_local_origin(request, settings)
    if request.headers.get("origin") != str(settings.auth_local_origin).rstrip("/"):
        raise HTTPException(403, "Invalid sign-in origin")

    now = int(time())
    sid = request.cookies.get(settings.auth_cookie_name, "")
    consumed = db.execute(
        delete(LocalLoginChallenge).where(
            LocalLoginChallenge.id == session_digest(sid),
            LocalLoginChallenge.csrf_digest == session_digest(fields.get("csrf", "")),
            LocalLoginChallenge.expires_at > now,
        )
    )
    if not consumed.rowcount:
        raise HTTPException(403, "Invalid or expired sign-in form")
    email = fields.get("email", "").strip().casefold()
    password = fields.get("password", "")
    if not _check_rate_limit(db, email, now):
        return _sign_in_page(db, settings, "Too many attempts. Try again in a minute.", 429)
    user = db.get(LocalUser, email) if 0 < len(email) <= 254 else None
    valid = 0 < len(password) <= 256 and _password_matches(
        password, user.password_hash if user else _dummy_hash()
    )
    if not valid or user is None:
        return _sign_in_page(db, settings, "Invalid email or password.", 401)

    session_id = secrets.token_urlsafe(32)
    max_age = settings.auth_cookie_max_age_seconds
    db.add(LocalSession(
        id=session_digest(session_id), email=user.email, csrf=secrets.token_urlsafe(32),
        expires_at=now + max_age,
    ))
    db.commit()
    response = RedirectResponse("/", status_code=303, headers=NO_STORE)
    set_session_cookie(response, settings, session_id, max_age)
    return response
