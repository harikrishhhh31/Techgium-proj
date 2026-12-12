# Architecture & API Notes

## Overview

- **Frontend (React/Vite)** calls backend REST API (`/api/*`).
- **Backend (FastAPI)** orchestrates deterministic engines and optional LLM integration.
- **Database (SQLite/SQLAlchemy)** stores master data, ECRs, decisions, outcomes.

## Modules (ownership mapping)

- `backend/app/models/*`, `backend/app/seed/*`, `backend/app/db/*` — Data/DB (Agent 1 role)
- `backend/app/services/impact_engine.py` — Impact engine (Agent 2 role)
- `backend/app/services/forecasting.py` — Forecasting/lead-time (Agent 3 role)
- `backend/app/services/optimization.py` — Scenario optimization (Agent 4 role)
- `backend/app/services/conflicts.py` — Conflict detection (Agent 5 role)
- `frontend/src/*` — UI (Agent 6 role)
- `backend/app/services/ai_integration.py` — Extraction + decision brief (Agent 7 role)
- `backend/tests/*`, `Dockerfile`s, `docker-compose.yml`, `scripts/*` — QA/DevOps (Agent 8 role)
- `backend/app/api/*`, `backend/app/main.py` — Integration/Architect (Orchestrator/Architect role)

## Data model (core tables)

- `suppliers`, `supplier_lead_times`
- `parts`, `bom_items` (parent/component BOM)
- `inventory`
- `purchase_orders`
- `demand_history` (synthetic labeled)
- `engineering_change_requests`
- `department_constraints`
- `decision_records`
- `outcome_records`

## Key flows

### Analyze ECR (`POST /api/ecrs/{id}/analyze`)
1. Load ECR + master data
2. Impact engine: BOM traversal (where-used + downstream), inventory/PO exposure, obsolete value, and PO impact
3. Forecast engine: demand forecast (26w default) + lead-time model + shortage projection
4. Optimization: generate/rank 3-4 scenarios
5. Conflicts: rule checks across departments/supplier/material/capacity
6. AI brief: LLM summary (optional) or deterministic template; numeric consistency check
7. Return combined payload; persist ECR status as `analyzed`

### What-if (`POST /api/what-if`)
- Re-runs analysis with `demand_multiplier`, `lead_time_delta_days`, `effective_date` overrides.

### Decision (`POST /api/decisions`)
- Stores selected scenario, decision, reason, and snapshot payloads.

### Outcome (`POST /api/outcomes`)
- Stores actuals and computes prediction error vs predicted shortage qty when available.

## Forecasting

- Model: `GradientBoostingRegressor` with lag/rolling/seasonal time features.
- Evaluation: holdout tail split (MAE/RMSE/MAPE reported when enough history).
- Uncertainty: residual-based 80% band (approximation).
- Lead time: weighted historical average + p50/p90/on-time rate.
- Limitation: synthetic demo data; metrics demonstrate plumbing, not production accuracy.

## Optimization

Deterministic weighted score:
- 35% shortage avoidance
- 25% cost
- 20% feasibility
- 10% supplier risk
- 10% implementation risk

Scenarios include consume/align effectivity, cancel/defer POs, expedite new part, hybrid.

## AI safety rules

- LLM never calculates numbers.
- Brief generation uses verified engine payload.
- Numeric consistency check compares numbers in brief to source payload; falls back to template on mismatch.
- Extraction validates part existence and date format.

## API (selected)

- `GET /api/health`
- `GET /api/dashboard/summary`
- `GET /api/parts`, `/api/bom`, `/api/inventory`, `/api/purchase-orders`, `/api/suppliers`, `/api/constraints`
- `GET /api/demand-history?part_id=`
- `GET /api/parts/{part_id}/forecast?horizon_weeks=26&demand_multiplier=1.0`
- `GET /api/suppliers/{supplier_id}/lead-time`
- `GET/POST /api/ecrs`
- `POST /api/ecrs/extract` `{text}`
- `POST /api/ecrs/{id}/analyze?demand_multiplier=&lead_time_delta_days=&effective_date=`
- `GET /api/ecrs/{id}/impact|forecast|scenarios|conflicts`
- `POST /api/what-if`
- `POST /api/decisions`, `GET /api/decisions`
- `POST /api/outcomes`, `GET /api/outcomes`
