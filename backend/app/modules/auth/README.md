# Auth

This module keeps sessions in the application database and sends the browser an
opaque cookie with HttpOnly, Secure, and SameSite=Lax. Keycloak is the default
provider. Select local password authentication explicitly for development.

## Local development

Set `AUTH_PROVIDER=local` and `AUTH_LOCAL_ORIGIN=http://localhost:5173` in the
repository-root `.env`. Start the app with `bash scripts/start.sh` and open
`http://localhost:5173` using a browser that supports Secure cookies on HTTP
localhost, such as Chrome or Firefox. The local sign-in route requires a loopback
connection and the configured localhost origin. Use HTTPS locally for Safari.

To add the three development users, run the following from the repository root
with the backend virtual environment active. The command prompts for the shared
demo password and leaves existing users and passwords in place.

```sh
cd backend
python -m app.modules.auth.seed_local
```

The accounts are `plan@dev.com` (planner), `res@dev.com` (resource manager), and
`change@dev.com` (change manager). Local login stores salted scrypt password
hashes, consumes a short-lived login CSRF challenge, and limits login attempts
per account and across the local app. Writes during an authenticated session,
including sign-out, also require a CSRF token.

## Keycloak configuration

Use `AUTH_PROVIDER=keycloak` for the intranet deployment. Keycloak login uses
the authorization code flow with S256 PKCE and keeps tokens in the database.

Use a confidential OpenID Connect client with Standard flow enabled, S256 PKCE
required, RS256 signing, and the exact callback URL registered under Valid redirect
URIs. Include realm roles in the access token's `realm_access.roles` claim and add
an audience mapper for the intended access-token audience. Keycloak's server-side
logout endpoint accepts the application's client credentials and refresh token.

Import [demo-users.json](demo-users.json) using Keycloak's Realm settings →
Partial import in a development realm. The import adds the three demo accounts
and their realm roles, with duplicate resources skipped. See
[Keycloak's import documentation](https://www.keycloak.org/server/importExport).

| Environment variable | Purpose |
| --- | --- |
| `KEYCLOAK_ISSUER` | Exact issuer claim of the configured realm |
| `KEYCLOAK_AUTHORIZATION_URL` | Keycloak authorization endpoint |
| `KEYCLOAK_TOKEN_URL` | Keycloak token endpoint |
| `KEYCLOAK_JWKS_URL` | Realm signing-key endpoint |
| `KEYCLOAK_LOGOUT_URL` | Keycloak logout endpoint |
| `KEYCLOAK_CLIENT_ID` and `KEYCLOAK_CLIENT_SECRET` | Backend confidential client credentials |
| `KEYCLOAK_ACCESS_AUDIENCE` | Expected access-token audience. Defaults to the client ID. |
| `KEYCLOAK_CA_BUNDLE` | Optional path to the intranet CA bundle |
| `KEYCLOAK_JWKS_REFRESH_SECONDS` | Refresh interval on incoming token validation. Defaults to 300. |
| `KEYCLOAK_JWKS_MAX_AGE_SECONDS` | Maximum age of cached keys during an outage. Defaults to 3600. |
| `AUTH_REDIRECT_URI` | Public HTTPS callback URL ending in `/api/auth/v1/callback` when mounted at `/api` |
| `AUTH_COOKIE_NAME` | Defaults to `__Host-techgium_session`. Use a cookie name without the `__Host-` prefix for a subpath deployment. |
| `AUTH_COOKIE_PATH` | Application path that covers the login callback and authenticated routes. Defaults to `/`. |
| `AUTH_COOKIE_MAX_AGE_SECONDS` | Absolute local session and cookie lifetime. Defaults to 28800. |

For local startup, auth settings can also be read from the repository-root
`.env` when the backend starts from `backend/`.

## Application integration

The backend mounts the auth router under `/api` and registers both auth tables
with SQLAlchemy. The backend requirements include local JWT signature
verification. Business API routes require an authenticated session with at least
one recognized role. The health endpoint is public. Serve the frontend and
`/api` on the same HTTPS origin so the browser sends the session cookie.

- `GET /api/auth/v1/login` shows the local password form or redirects to Keycloak.
- `POST /api/auth/v1/login` submits the local password form.
- `GET /api/auth/v1/callback` completes login and redirects to the app.
- `GET /api/auth/v1/session` returns the subject, recognized roles, and CSRF token.
- `POST /api/auth/v1/refresh` refreshes the tokens. An expired access token also
  triggers refresh on an authenticated request.
- `POST /api/auth/v1/logout` clears the session cookie and ends the local session.
  It returns 502 if Keycloak logout fails after local logout.

Use `Depends(get_current_user)` for authenticated routes,
`Depends(get_current_user_roles)` for the role list, or
`Depends(require_role("planner"))` to require a specific role. Protected requests
with methods other than GET, HEAD and OPTIONS must send the token from the
session endpoint in `X-CSRF-Token`.
