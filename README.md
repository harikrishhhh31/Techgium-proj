# TECHgium � AI-Driven Engineering Change Management

AI-driven Engineering Change Management platform for resilient material and sourcing decisions.

This repository contains a working full-stack application that connects:
- **Change Control** (ECR submission, extraction, approval workflow)
- **Material / Supply Planning** (BOM impact, inventory, POs, demand forecast)
- **Resource Planning** (capacity/supplier constraints, conflict visibility)

## What the system does (end-to-end)

1. User submits an engineering change request (manual form or free-text extraction).
2. System extracts/validates structured fields (LLM when OPENAI_API_KEY is configured; deterministic rule-based fallback otherwise).
3. Impact engine traverses BOM and calculates affected assemblies/components, inventory exposure, obsolete value, and PO impact (deterministic, auditable).
4. Forecasting engine predicts demand (26-52 week horizon) and supplier lead times; projects shortage timing.
5. Scenario engine generates 3-4 deterministic scenarios (consume stock, defer/cancel POs, expedite, hybrid) and ranks them.
6. Conflict engine detects date/supplier/material/capacity/contradiction/missing-info conflicts.
7. AI decision brief summarizes verified engine outputs (LLM optional; deterministic template fallback; number-consistency check).
8. Planner accepts/edits/rejects recommendation; decision and reason are recorded.
9. Outcome can be recorded later for prediction-error tracking.

## Stack

- **Backend:** Python 3.11, FastAPI, SQLAlchemy, SQLite
- **Forecasting:** scikit-learn GradientBoostingRegressor (lag/seasonal features) + weighted historical lead-time model
- **Optimization:** deterministic rule/scoring engine (transparent ranking)
- **Frontend:** React + TypeScript + Vite + Tailwind + Recharts
- **Tests:** pytest (backend integration/API/engine tests) + frontend build (TypeScript)
- **Deployment:** Dockerfiles + docker-compose (nginx frontend proxying /api to backend)

## Repository layout

- ackend/ - FastAPI app, models, services (impact/forecast/optimization/conflicts/AI), tests
- rontend/ - React UI (dashboard, change control, material planning, resource planning, ECR detail, decision log)
- docs/ - baseline and architecture notes
- docker-compose.yml - full stack deployment

## Prerequisites

- Python 3.11+
- Node.js 20+ / npm
- Docker + Docker Compose (for containerized run)

## Environment setup

`ash
cp .env.example .env
`

Optional LLM (not required): set OPENAI_API_KEY in .env. If unset, extraction/briefing uses deterministic fallback (the UI shows this).

## Run locally (development)

### 1. Install dependencies

`ash
bash scripts/setup.sh
`

Or manually:

`ash
python -m pip install -r backend/requirements.txt
cd frontend && npm install
`

### 2. Initialize the database and configure login

The backend initializes SQLite on startup using [schema.sql](backend/app/db/schema.sql).
To initialize the configured database manually from the repository root, run:

```bash
source /opt/myenv/bin/activate
PYTHONPATH=backend python -m app.db.initialize
```new

Both paths create missing tables and indexes and preserve existing data.
Changes to existing tables require a separate migration.

Configure the [Keycloak client](backend/app/modules/auth/README.md) and import the three demo users into a development realm. Serve the app over HTTPS so browsers can use its Secure session cookie.

### 3. Start backend

`ash
cd backend
python -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
`

### 4. Start frontend (new terminal)

`ash
cd frontend
npm run dev
`

Open:
- Frontend: http://localhost:5173
- Backend API: http://localhost:8000/api/health
- API docs: http://localhost:8000/docs

## Run with Docker (recommended clean start)

`ash
docker compose up --build
`

Open:
- App (frontend): http://localhost:8080
- Backend API: http://localhost:8000/api/health

Stop:

`ash
docker compose down
`

## Tests

`ash
bash scripts/test.sh
`

Or manually:

`ash
python -m pytest backend/tests -v
cd frontend && npm run build
`


## Key API endpoints

- GET /api/health
- GET /api/auth/v1/login - redirect to Keycloak
- GET/POST /api/ecrs, GET /api/ecrs/{id}
- POST /api/ecrs/extract - AI/rule-based extraction
- POST /api/ecrs/{id}/analyze - full analysis (impact + forecast + scenarios + conflicts + brief)
- POST /api/what-if - what-if analysis
- POST /api/decisions, GET /api/decisions
- POST /api/outcomes, GET /api/outcomes
- GET /api/dashboard/summary
- GET /api/parts/{id}/forecast

## Notes / assumptions

- **Synthetic data is labeled** (demand_history.source = synthetic) and loaded by backend integration tests.
- **Deterministic engines** handle impact/optimization/conflict calculations. LLM is used only for extraction/briefing (optional) and never computes numbers.
- **Forecasting metrics** (MAE/RMSE/MAPE and shortage backtest) are reported from holdout evaluation on available history; synthetic data limits real-world accuracy claims.
- **SQLite** is used for local reproducibility; the initial schema is defined in `backend/app/db/schema.sql`.

## Known limitations

- Forecasting is a lightweight ML baseline, not a production AutoML pipeline.
- LLM extraction/brief requires external API key; fallback is deterministic.
- Docker build requires internet access to pull base images and npm/pip packages.

### Resource assessment demo reports

Local development startup (`python dev.py` from the project virtual environment)
seeds five identifiable Resource assessments through the normal Resource, Change,
and Analysis APIs. Existing demo reports are reused on subsequent runs. The
fixture uses dedicated part IDs, warehouse balances, and POs so it can demonstrate
the five scenarios without replacing previously imported planning rows.

The assessments are available under **Resource Reports → All Reports**. Three are
submitted and two are drafts. Demo prices use INR. Set `PLANNING_CURRENCY` to an
ISO currency code when the production dataset has a known common currency.
