# Intranet & Security Constraints

- **Intranet-only**: Zero external network calls in both frontend and backend. No external CDNs, Google Fonts, analytics, or third-party SaaS APIs.
- **Local LLM with fallback**: `OPENAI_BASE_URL` (or local LLM endpoint) must point to an intranet-hosted model server. If the LLM is unavailable or unconfigured, the application **must** continue functioning using deterministic template fallbacks.
- **Authentication**: OIDC against an intranet Keycloak instance.
- **Token handling**: OAuth/OIDC tokens **never** reach the browser. The backend exchanges the authorization code, stores tokens server-side, and issues only an `HttpOnly`, `SameSite=Lax` (or `Strict`) session cookie to the browser.
