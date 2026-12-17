# Auth

This module uses **app-issued stateless JWT access tokens** stored in a
host-only `HttpOnly`, `Secure`, `SameSite=Lax` cookie. The backend verifies the
JWT signature, issuer, audience (workspace origin), expiry, and role on each
request. There is no server-side session lookup for normal API requests.

## Model

- **Auth model:** Stateless app-issued access JWT in a cookie (not bearer header).
- **Identity/source of truth:** App-owned users in SQLite (`auth_users`), seeded
  from [`demo-users.json`](demo-users.json) or via the seed command.
- **Credentials:** bcrypt password hashes (Garuda-style).
- **Login:** Common login page (`GET /api/auth/v1/login`) with email + password only.
  No signup, no OTP, no MFA.
- **Workspace routing:** Common auth origin signs in, then a short-lived signed
  handoff moves the user to the role subdomain workspace (`planner` / `ecm` /
  `resource`) and sets a workspace-audience cookie.

## Local development

Use the project Python environment:

```sh
source /opt/myenv/bin/activate
```

Set these in `.env` (or environment):

```sh
AUTH_SESSION_JWT_SECRET=<random-secret-at-least-32-bytes>
AUTH_LOCAL_ORIGIN=http://localhost:5173
```

Start the app with `bash scripts/start.sh`. The common sign-in page is served by
the backend auth route (`/api/auth/v1/login`), and role workspaces use the
configured role origins.

## Seed demo users

Demo users are defined in [`demo-users.json`](demo-users.json). Seed them into
SQLite (passwords are stored as bcrypt hashes):

```sh
source /opt/myenv/bin/activate
cd backend
python -m app.modules.auth.seed_local
```

If you leave the prompt blank, the command uses passwords from `demo-users.json`.
If you enter a password, that password is used for all seeded demo accounts.

Default demo accounts:
- `plan@dev.com` (planner)
- `res@dev.com` (resource_manager)
- `change@dev.com` (change_manager)

## API

- `GET /api/auth/v1/login` shows the common sign-in page (or redirects if already signed in).
- `POST /api/auth/v1/login` verifies email+password and starts workspace handoff.
- `POST /api/auth/v1/login/handoff` completes sign-in on the destination workspace origin.
- `GET /api/auth/v1/session` returns `{sub, roles, csrf_token, workspace_role?}`.
- `POST /api/auth/v1/logout` clears the auth cookie (CSRF required).

## Application integration

Protected requests use:
- `Depends(get_current_user)` for authenticated user (`sub`, `email`, `roles`).
- `Depends(get_current_user_roles)` for role list.
- `Depends(require_app_access)` for any recognized app role.
- `Depends(require_role("planner"))` for a specific role.

For unsafe methods (`POST`, `PUT`, `PATCH`, `DELETE`), send the `csrf_token`
from `/api/auth/v1/session` as `X-CSRF-Token`. The frontend API client already
does this.
