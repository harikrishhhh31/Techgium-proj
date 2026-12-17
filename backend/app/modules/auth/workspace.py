"""Transfer authenticated sessions to the assigned workspace origin."""

from __future__ import annotations

from html import escape

from fastapi import HTTPException, Request, Response
from fastapi.responses import HTMLResponse, RedirectResponse

from .config import AuthSettings
from .security import decode_handoff_token, issue_handoff_token
from .session_cookie import NO_STORE, clear_auth_cookie, issue_auth_cookie, request_origin


def require_allowed_origin(request: Request, settings: AuthSettings) -> str:
    origin = request_origin(request)
    allowed = {value for value in [settings.base_origin, settings.login_origin, *settings.workspace_origins.values()] if value}
    if allowed and origin not in allowed:
        raise HTTPException(403, "Unknown ECM Platform origin")
    return origin


def workspace_role(settings: AuthSettings, origin: str) -> str | None:
    return next((role for role, value in settings.workspace_origins.items() if origin == value), None)


def role_destination(settings: AuthSettings, role: str) -> str | None:
    return settings.workspace_origins.get(role)


def start_session(
    request: Request,
    settings: AuthSettings,
    *,
    subject: str,
    role: str,
) -> Response:
    origin = request_origin(request)
    destination = role_destination(settings, role) or origin
    if destination == origin:
        response = RedirectResponse(settings.auth_cookie_path.rstrip("/") + "/" or "/", status_code=303, headers=NO_STORE)
        issue_auth_cookie(response, settings, subject=subject, role=role, origin=origin)
        return response

    handoff = issue_handoff_token(
        settings=settings,
        subject=subject,
        role=role,
        source_origin=origin,
        destination_origin=destination,
    )
    url = destination + request.url_for("finish_workspace_sign_in").path
    nonce = "handoff"  # static CSP nonce not needed for inline script with nonce attr; keep simple
    # Use a random-looking nonce per response.
    import secrets
    nonce = secrets.token_urlsafe(16)
    response = HTMLResponse(
        f"""<!doctype html>
<html lang=\"en\">
<meta charset=\"utf-8\">
<title>Opening your workspace · ECM Platform</title>
<form id=\"handoff\" method=\"post\" action=\"{escape(url)}\">
  <input type=\"hidden\" name=\"code\" value=\"{escape(handoff)}\">
  <button type=\"submit\">Continue to workspace</button>
</form>
<script nonce=\"{nonce}\">document.getElementById('handoff').submit()</script>
</html>""",
        headers={
            **NO_STORE,
            "Referrer-Policy": "strict-origin",
            "Content-Security-Policy": (
                f"default-src 'none'; script-src 'nonce-{nonce}'; form-action {destination}; "
                "frame-ancestors 'none'; base-uri 'none'"
            ),
            "X-Content-Type-Options": "nosniff",
        },
    )
    clear_auth_cookie(response, settings)
    return response


def complete_handoff(request: Request, settings: AuthSettings, code: str) -> dict:
    destination = require_allowed_origin(request, settings)
    source_origin = request.headers.get("origin")
    role = workspace_role(settings, destination)
    try:
        claims = decode_handoff_token(
            settings=settings,
            token=code,
            destination_origin=destination,
            source_origin=source_origin,
        )
    except ValueError as exc:
        raise HTTPException(401, "Invalid or expired sign-in transfer") from exc
    if role and claims.get("role") != role:
        raise HTTPException(403, "Account is not authorized for this workspace")
    return claims
