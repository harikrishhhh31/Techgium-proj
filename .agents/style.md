# Code Style & Conventions

## Inferred from Existing Code
- **Backend**: Python 3.11, FastAPI, SQLAlchemy 2.0, Pydantic v2.
  - Files & functions: `snake_case` (`impact_engine.py`, `seed_data.py`).
  - Classes & SQLAlchemy models: `PascalCase` (`EngineeringChangeRequest`, `DecisionRecord`).
  - API routes: kebab-case URLs (`/change-control`, `/purchase-orders`, `/demand-history`).
  - Tests: `pytest` in `tests/` (`test_*.py` files, `test_*` functions).
- **Frontend**: React 18 + TypeScript + Vite + Tailwind CSS.
  - Pages/components: `PascalCase.tsx` (`Dashboard.tsx`, `ECRDetail.tsx`).
- **Dates & Units**: ISO `Date` / `DateTime` (`datetime.utcnow` in models), quantities as `Float`, lead times in integer days (`lead_time_days`).

## Open Questions (Inconsistencies / Unspecified)
1. **Logging format**: No structured logging is configured yet; need to standardize JSON vs. plain-text logging and correlation IDs.
2. **Error handling**: `routes.py` mixes `HTTPException` with raw service returns; need a standard error envelope.
3. **Commit message format**: No convention enforced (e.g., Conventional Commits `feat:`, `fix:`, `chore:`).
4. **Timezone handling**: Models use naive `datetime.utcnow` (deprecated in Python 3.12+); need to decide on timezone-aware UTC (`datetime.now(timezone.utc)`).
