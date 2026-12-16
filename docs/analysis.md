# Codebase Analysis — TECHgium Engineering Change Management

## 1. Current Architecture & Stack
- **Backend**: Python 3.11 + FastAPI (`backend/app/main.py`), SQLAlchemy ORM (`backend/app/db/session.py`), Pydantic v2 (`backend/app/schemas/schemas.py`), SQLite (`techgium.db` by default via `DATABASE_URL`).
  - Entry point: `backend/app/main.py` (creates tables on import via `Base.metadata.create_all`, seeds idempotently on import and startup, mounts `app/api/routes.py` under `/api`).
  - Configuration: `backend/app/core/config.py` (`pydantic_settings.BaseSettings` reading `.env`).
  - Services: `backend/app/services/` (`ai_integration.py`, `conflicts.py`, `forecasting.py`, `impact_engine.py`, `optimization.py`).
  - Tests: `backend/tests/test_app.py` (9 pytest tests, all passing).
- **Frontend**: React 18 + TypeScript + Vite (`frontend/package.json`), Tailwind CSS, Recharts, React Router v6 (`frontend/src/App.tsx`).
  - Pages: `Dashboard`, `ChangeControl`, `ECRDetail`, `MaterialPlanning`, `ResourcePlanning`, `DecisionLog`.
  - No external CDN/fonts detected in `frontend/index.html`.

## 2. Existing Coverage by Domain
| Domain | What Exists Today |
| :--- | :--- |
| **Login / Auth** | None. No user model, OIDC, or session handling exists. `requested_by` and `decided_by` are plain strings. |
| **Change Requests** | `EngineeringChangeRequest` (`engineering_change_requests` table) in `models.py`; CRUD & `/ecrs/extract`, `/ecrs/{id}/analyze` in `routes.py`. |
| **Resource Data** | `Supplier`, `Part`, `BOMItem`, `Inventory`, `PurchaseOrder`, `SupplierLeadTime`, `DemandHistory`, `DepartmentConstraint` in `models.py`; read/query routes in `routes.py`. |
| **Impact Analysis** | `impact_engine.py`, `forecasting.py`, `conflicts.py`, `ai_integration.py`; exposed via `/ecrs/{id}/impact`, `/ecrs/{id}/forecast`, `/ecrs/{id}/conflicts`, `/what-if`, `/parts/{id}/forecast`, `/suppliers/{id}/lead-time`. |
| **Planner Decisions** | `optimization.py` (scenario generation), `DecisionRecord` (`decision_records`), `OutcomeRecord` (`outcome_records`); exposed via `/ecrs/{id}/scenarios`, `/decisions`, `/outcomes`. |
| **Audit Log** | None as a dedicated append-only audit log. `DecisionRecord` and `OutcomeRecord` store decision history, and `EngineeringChangeRequest.created_at` stores creation time. |

## 3. Modular-Monolith Rule Violations
1. **Single monolithic `models.py` and `routes.py`**: All domain tables (`Part`, `Inventory`, `EngineeringChangeRequest`, `DecisionRecord`, etc.) live in `backend/app/models/models.py` and all endpoints live in `backend/app/api/routes.py`, with no module boundaries.
2. **Direct cross-domain DB access**: `routes.py` and `services/*.py` query and mutate tables across all domains directly via SQLAlchemy `Session` instead of going through module `api.py` interfaces.
3. **External LLM default**: `backend/app/core/config.py` defaults `OPENAI_BASE_URL` to `https://api.openai.com/v1`, which violates the intranet-only constraint if an external key is configured.
4. **No auth / session boundary**: Endpoints are unauthenticated; no OIDC/Keycloak or `HttpOnly` cookie session layer exists.
