"""Persist and expose deterministic ECR analysis. This module has no LLM access."""

import hashlib
import json
from datetime import date, datetime, timezone
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.modules.auth.api import get_current_user, require_app_access
from app.modules.audit.api import log_event
from app.modules.change import api as change_api
from app.modules.resource import api as resource_api

from .engine import calculate, effective_date_from_snapshot
from .models import AnalysisRun, Conflict, Scenario

router = APIRouter(prefix="/analysis", tags=["analysis"], dependencies=[Depends(require_app_access)])
Db = Annotated[Session, Depends(get_db)]


class RunOptions(BaseModel):
    model_config = ConfigDict(extra="forbid")

    horizon_weeks: int = Field(default=26, ge=26, le=52)
    seed: int = Field(default=0, ge=0, le=2**31 - 1)
    as_of: date | None = None


def _read(db: Session, run: AnalysisRun) -> dict:
    scenarios = db.scalars(select(Scenario).where(Scenario.run_id == run.id).order_by(Scenario.code))
    conflicts = db.scalars(select(Conflict).where(Conflict.run_id == run.id).order_by(Conflict.id))
    result = run.result
    if "effective_date_check" not in result:
        try:
            check = effective_date_from_snapshot(run.snapshot, date.fromisoformat(run.as_of), run.horizon_weeks)
        except (KeyError, TypeError, ValueError):
            check = None
        result = {**result, "effective_date_check": check}
    return {
        **result,
        "run_id": run.id, "ecr_id": run.ecr_id, "revision": run.revision,
        "snapshot_id": run.snapshot_id, "horizon_weeks": run.horizon_weeks, "seed": run.seed, "as_of": run.as_of,
        "created_at": run.created_at.replace(tzinfo=run.created_at.tzinfo or timezone.utc).isoformat(),
        "scenarios": [item.data for item in scenarios], "conflicts": [item.data for item in conflicts],
    }


def get_verified_numbers(run_id: int, *, db: Session) -> dict:
    """Get the stored analysis and evidence derived from its saved snapshot."""
    run = db.get(AnalysisRun, run_id)
    if run is None:
        raise HTTPException(404, "Analysis run not found")
    return _read(db, run)


def get_resource_snapshot(run_id: int, *, db: Session) -> dict:
    run = db.get(AnalysisRun, run_id)
    if run is None:
        raise HTTPException(404, "Analysis run not found")
    return run.snapshot["resource"]


def get_latest_run(ecr_id: int, revision: int, *, db: Session) -> dict | None:
    run = db.scalar(select(AnalysisRun).where(
        AnalysisRun.ecr_id == ecr_id, AnalysisRun.revision == revision,
    ).order_by(AnalysisRun.id.desc()).limit(1))
    return _read(db, run) if run else None


def run_impact_analysis(
    ecr_id: int, revision: int, *, db: Session, horizon_weeks: int = 26,
    seed: int = 0, as_of: date | None = None, actor: str | None = None,
) -> dict:
    options = RunOptions(horizon_weeks=horizon_weeks, seed=seed, as_of=as_of)
    start = options.as_of or date.today()
    submitted = change_api.get_revision(ecr_id, revision, db=db)
    fields = {"id": ecr_id, **submitted["fields"]}
    resource_report = resource_api.get_report(ecr_id, revision, db=db)
    ids = [fields["old_part_id"], fields["new_part_id"]]
    if (not resource_report or not resource_report["ready_for_analysis"]
            or resource_report.get("ready_part_ids") != ids):
        raise HTTPException(409, "Resource data is not marked ready for this revision")

    data = resource_api.get_snapshot(db=db)
    active_changes = [item for item in change_api.list_ecrs(db=db) if item["id"] != ecr_id]
    # Only the fields used by conflict checks affect the snapshot identity.
    active_changes = [
        {key: item[key] for key in ("id", "old_part_id", "status", "proposed_effective_date")}
        for item in active_changes
    ]
    snapshot = {"ecr": fields, "resource": data, "other_ecrs": active_changes}
    snapshot_id = hashlib.sha256(json.dumps(
        snapshot, sort_keys=True, separators=(",", ":"), allow_nan=False,
    ).encode()).hexdigest()
    matching = select(AnalysisRun).where(
        AnalysisRun.ecr_id == ecr_id, AnalysisRun.revision == revision, AnalysisRun.snapshot_id == snapshot_id,
        AnalysisRun.seed == seed, AnalysisRun.horizon_weeks == horizon_weeks, AnalysisRun.as_of == start.isoformat(),
    )
    existing = db.scalar(matching)
    if existing is not None:
        return _read(db, existing)
    try:
        result = calculate(fields, data, active_changes, start, horizon_weeks, seed)
        json.dumps(result, allow_nan=False)
    except (TypeError, ValueError) as exc:
        raise HTTPException(422, f"Analysis input is invalid: {exc}") from exc
    scenarios = result.pop("scenarios")
    conflicts = result.pop("conflicts")
    run = AnalysisRun(ecr_id=ecr_id, revision=revision, snapshot_id=snapshot_id, snapshot=snapshot, result=result,
                      seed=seed, as_of=start.isoformat(), horizon_weeks=horizon_weeks,
                      created_at=datetime.now(timezone.utc))
    try:
        db.add(run)
        db.flush()
        db.add_all([Scenario(run_id=run.id, code=item["id"], data=item) for item in scenarios])
        db.add_all([Conflict(run_id=run.id, rule_id=item["rule_id"], severity=item["severity"], data=item)
                    for item in conflicts])
        change_api.publish_impact_summary(ecr_id, revision, {
            "run_id": run.id, "affected_assemblies": result["affected_assemblies"],
            "exposure": result["exposure"], "new_shortage_quantity": result["new_shortage_quantity"],
            "new_shortage_probability": result["new_shortage_probability"],
            "recommended_scenario": result["recommended_scenario"], "conflicts": conflicts,
        }, db=db)
        if actor:
            log_event(actor, "analysis.completed", f"ecr:{ecr_id}", {"revision": revision, "run_id": run.id}, db=db)
        response = _read(db, run)
        db.commit()
        return response
    except IntegrityError as exc:
        db.rollback()
        existing = db.scalar(matching)
        if existing is not None:
            return _read(db, existing)
        raise HTTPException(409, "Analysis could not be saved concurrently") from exc
    except Exception:
        db.rollback()
        raise


@router.get("/pending-submissions", summary="List submitted revisions awaiting analysis")
def pending(db: Db):
    return change_api.pending_submissions(db=db)


@router.post(
    "/ecrs/{ecr_id}/revisions/{revision}/runs",
    summary="Calculate and store impact for an ECR revision",
    status_code=201,
)
def run(ecr_id: int, revision: int, options: RunOptions, db: Db, actor: Annotated[dict, Depends(get_current_user)]):
    return run_impact_analysis(ecr_id, revision, db=db, actor=actor["sub"], **options.model_dump())


@router.get("/runs/{run_id}", summary="Read a stored analysis run and its verified results")
def read_run(run_id: int, db: Db):
    return get_verified_numbers(run_id, db=db)
