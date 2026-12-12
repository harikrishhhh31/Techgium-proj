# TECHgium — AI-Driven Engineering Change Management

AI-driven Engineering Change Management platform for resilient material and sourcing decisions.

This repository contains a working full-stack application that connects:

- **Change Control** (ECR submission, extraction, approval workflow)
- **Material / Supply Planning** (BOM impact, inventory, POs, demand forecast)
- **Resource Planning** (capacity/supplier constraints, conflict visibility)

## What the system does (end-to-end)

1. User submits an engineering change request (manual form or free-text extraction).
2. System extracts/validates structured fields (LLM when `OPENAI_API_KEY` is configured; deterministic rule-based fallback otherwise).
3. Impact engine traverses BOM and calculates affected assemblies/components, inventory exposure, obsolete value, and PO impact (deterministic, auditable).
4. Forecasting engine predicts demand (26–52 week horizon) and supplier lead times; projects shortage timing.
5. Scenario engine generates 3–4 deterministic scenarios (consume stock, defer/cancel POs, expedite, hybrid) and ranks them.
6. Conflict engine detects date/supplier/material/capacity/contradiction/missing-info conflicts.
7. AI decision brief summarizes verified engine outputs (LLM optional; deterministic template fallback; number-consistency check).
8. Planner accepts/edits/rejects recommendation; decision and reason are recorded.
9. Outcome can be recorded later for prediction-error tracking.

## Stack

- **Backend:** Python 3.11, FastAPI, SQLAlchemy, SQLite
- **Forecasting:** scikit-learn `GradientBoostingRegressor` (lag/seasonal features) + weighted historical lead-time model
- **Optimization:** deterministic rule/scoring engine (transparent ranking)
- **Frontend:** React + TypeScript + Vite + Tailwind + Recharts + Lucide
- **Tests:** pytest (backend integration/API/engine tests) + frontend TypeScript/Vite build
- **Deployment:** Dockerfiles + docker-compose (nginx frontend proxying `/api` to backend)

## Currency (INR display)

- INR is the primary display currency. Indian number grouping is used (e.g. ₹1,25,000).
- Source amounts and their original currency are preserved. Conversions are explicit and auditable: stored FX rate, source, effective date, and converted INR amount are returned alongside financial values.
- FX rates live in the `fx_rates` table (see `GET /api/fx-rates`). The seeded rate is **synthetic demo data** and clearly labeled; stale or missing rates produce warnings in the API payloads and UI.
- Only financial values with an identified currency are converted.

## Repository layout

- `backend/` - FastAPI app, models, services (impact/forecast/optimization/conflicts/AI/currency), seed data, tests
- `frontend/` - React UI (Command Center, Change Control, Material Planning, Resource Planning, ECR workspace, Decision Log)
- `scripts/` - setup/start/stop/build/migrate/seed/test/healthcheck/reset scripts
- `docs/` - baseline and architecture notes
- `docker-compose.yml` - full stack deployment

## Prerequisites

- Python 3.11+
- Node.js 20+ / npm
- Docker + Docker Compose (for containerized run)

## Environment setup

```bash
cp .env.example .env
```

Optional LLM (not required): set `OPENAI_API_KEY` in `.env`. If unset, extraction/briefing uses deterministic fallback (the UI shows this).

## Run locally (development)

### 1. Install dependencies

```bash
bash scripts/setup.sh
```

Or manually:

```bash
python -m pip install -r backend/requirements.txt
cd frontend && npm install
```

### 2. Initialize DB (schema + seed)

The backend auto-creates schema and seeds synthetic demo data on startup when the DB is empty.
You can also run manually:

```bash
bash scripts/migrate.sh
bash scripts/seed_data.sh
```

### 3. Start backend

```bash
cd backend
python -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

### 4. Start frontend (new terminal)

```bash
cd frontend
npm run dev
```

Open:

- Frontend: http://localhost:5173
- Backend API: http://localhost:8000/api/health
- API docs: http://localhost:8000/docs

## Run with Docker (recommended clean start)

```bash
docker compose up --build
```

Open:

- App (frontend): http://localhost:8080
- Backend API: http://localhost:8000/api/health

Stop:

```bash
docker compose down
```

## Tests

```bash
bash scripts/test.sh
```

Or manually:

```bash
python -m pytest backend/tests -v
cd frontend && npm run build
```

## Shell scripts

- `scripts/setup.sh` - install deps and create `.env` if missing
- `scripts/validate_environment.sh` - check python/npm and required files
- `scripts/start.sh` - start backend + frontend (dev)
- `scripts/stop.sh` - stop dev processes / docker compose
- `scripts/build.sh` - build frontend and docker images
- `scripts/migrate.sh` - create/update DB schema
- `scripts/seed_data.sh` - seed synthetic demo data (`force` optional arg)
- `scripts/test.sh` - run backend tests + frontend build
- `scripts/healthcheck.sh` - check backend/frontend health
- `scripts/reset_dev.sh` - remove local dev DB (with confirmation)

## Key API endpoints

- GET /api/health
- GET/POST /api/ecrs, GET /api/ecrs/{id}
- POST /api/ecrs/extract - AI/rule-based extraction
- POST /api/ecrs/{id}/analyze - full analysis (impact + forecast + scenarios + conflicts + brief)
- POST /api/what-if - what-if analysis
- POST /api/decisions, GET /api/decisions
- POST /api/outcomes, GET /api/outcomes
- GET /api/dashboard/summary
- GET /api/fx-rates - stored FX rates and latest conversion metadata
- GET /api/parts/{id}/forecast

## Notes / assumptions

- **Synthetic data is labeled** (`demand_history.source = synthetic`) and seeded for reproducible demo. It does not represent any real manufacturer.
- **Deterministic engines** handle impact/optimization/conflict calculations. LLM is used only for extraction/briefing (optional) and never computes numbers.
- **Forecasting metrics** (MAE/RMSE/MAPE and shortage backtest) are reported from holdout evaluation on available history; synthetic data limits real-world accuracy claims.
- **FX rates** are explicit records with source and effective date; the demo rate is synthetic and labeled. No live exchange-rate feed is integrated.
- **SQLite** is used for local reproducibility; schema is SQLAlchemy-managed.

## Known limitations

- No authentication/role-based access control (demo scope).
- Forecasting is a lightweight ML baseline, not a production AutoML pipeline.
- LLM extraction/brief requires external API key; fallback is deterministic.
- Docker build requires internet access to pull base images and npm/pip packages.
