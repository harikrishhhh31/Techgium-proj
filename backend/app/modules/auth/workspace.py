"""Transfer authenticated sessions to the assigned workspace's host."""

import secrets
from html import escape
from ipaddress import ip_address
from time import time

from fastapi import HTTPException, Request, Response
from fastapi.responses import HTMLResponse, RedirectResponse
from sqlalchemy import delete
from sqlalchemy.orm import Session

from .config import CookieSettings
from .models import AuthSession, LocalSession, WorkspaceHandoff
from .session_cookie import NO_STORE, issue_session_cookie, request_origin, session_digest, set_session_cookie

HANDOFF_LIFETIME = 60


def require_allowed_origin(request: Request, settings: CookieSettings) -> str:
    origin = request_origin(request)
    if settings.auth_provider == "local":
        try:
            loopback = request.client is not None and ip_address(request.client.host).is_loopback
        except ValueError:
            loopback = False
        if not loopback:
            raise HTTPException(403, "Local password sign-in requires a loopback connection")
    if settings.base_origin and origin not in {
        settings.base_origin, settings.login_origin, *settings.workspace_origins.values(),
    }:
        raise HTTPException(403, "Unknown ECM Platform origin")
    return origin


def workspace_role(settings: CookieSettings, origin: str) -> str | None:
    return next((role for role, value in settings.workspace_origins.items() if origin == value), None)


def start_session(
    request: Request, db: Session, settings: CookieSettings, session: AuthSession | LocalSession,
    subject: str, role: str | None,
) -> Response:
    origin = request_origin(request)
    if role is None or settings.workspace_origins[role] == origin:
        response = RedirectResponse(settings.auth_cookie_path.rstrip("/") + "/", 303, headers=NO_STORE)
        issue_session_cookie(response, settings, session_id=session.id, subject=subject, origin=origin,
                             role=role, expires_at=session.expires_at)
    else:
        response = _handoff_page(request, db, settings, session.id, role, origin, settings.workspace_origins[role])
    db.commit()
    return response


def _handoff_page(
    request: Request, db: Session, settings: CookieSettings, session_id: str, role: str,
    source: str, destination: str,
) -> Response:
    now = int(time())
    code = secrets.token_urlsafe(32)
    db.execute(delete(WorkspaceHandoff).where(WorkspaceHandoff.expires_at <= now))
    db.add(WorkspaceHandoff(
        id=session_digest(code), session_id=session_id, provider=settings.auth_provider, role=role,
        source_origin=source, destination_origin=destination, expires_at=now + HANDOFF_LIFETIME,
    ))
    url = destination + request.url_for("finish_workspace_sign_in").path
    nonce = secrets.token_urlsafe(24)
    response = HTMLResponse(f"""<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>Opening your workspace · ECM Platform</title>
<form id="handoff" method="post" action="{escape(url)}">
  <input type="hidden" name="code" value="{escape(code)}">
  <button type="submit">Continue to workspace</button>
</form>
<script nonce="{nonce}">document.getElementById('handoff').submit()</script>
</html>""", headers={
        **NO_STORE,
        "Referrer-Policy": "strict-origin",
        "Content-Security-Policy": (
            f"default-src 'none'; script-src 'nonce-{nonce}'; form-action {destination}; "
            "frame-ancestors 'none'; base-uri 'none'"
        ),
        "X-Content-Type-Options": "nosniff",
    })
    set_session_cookie(response, settings, "", 0)
    return response


def take_handoff(request: Request, db: Session, settings: CookieSettings, code: str) -> WorkspaceHandoff:
    origin = require_allowed_origin(request, settings)
    now = int(time())
    handoff = db.get(WorkspaceHandoff, session_digest(code))
    if (
        handoff is None or handoff.expires_at <= now or handoff.provider != settings.auth_provider
        or handoff.destination_origin != origin or handoff.source_origin != request.headers.get("origin")
        or handoff.role != workspace_role(settings, origin)
    ):
        raise HTTPException(401, "Invalid or expired sign-in transfer")
    consumed = db.execute(
        delete(WorkspaceHandoff).where(WorkspaceHandoff.id == handoff.id).execution_options(synchronize_session=False)
    )
    if not consumed.rowcount:
        raise HTTPException(401, "Invalid or expired sign-in transfer")
    return handoff
