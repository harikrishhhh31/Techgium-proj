"""Resource reports and readiness signals for individual ECR revisions."""

from datetime import datetime, timezone

from fastapi import HTTPException
from sqlalchemy.orm import Session
from sqlalchemy.orm.exc import StaleDataError

from app.modules.audit import api as audit_api

from .data import get_part, get_snapshot
from .models import ResourceReport

FINANCE_PENDING = "awaiting finance input"


def _data(report: ResourceReport) -> dict:
    return {
        **report.data,
        "ecr_id": report.ecr_id, "revision": report.revision, "status": report.status,
        "ready_for_analysis": report.ready_for_analysis, "updated_by": report.updated_by,
        "updated_at": report.updated_at,
    }


def _report(db: Session, ecr_id: int, revision: int, actor: str) -> ResourceReport:
    if ecr_id <= 0 or revision <= 0:
        raise HTTPException(422, "ECR ID and revision must be positive")
    report = db.get(ResourceReport, (ecr_id, revision))
    if report is None:
        report = ResourceReport(ecr_id=ecr_id, revision=revision, data={}, updated_by=actor,
                                status="draft", ready_for_analysis=False, updated_at=datetime.now(timezone.utc))
        db.add(report)
    return report


def _save(db: Session, report: ResourceReport, actor: str, action: str) -> dict:
    report.updated_at = datetime.now(timezone.utc)
    report.updated_by = actor
    try:
        audit_api.log_event(actor, action, f"ecr:{report.ecr_id}", {"revision": report.revision}, db=db)
        result = _data(report)
        db.commit()
        return result
    except StaleDataError as exc:
        db.rollback()
        raise HTTPException(409, "The Resource report was changed by another request") from exc
    except Exception:
        db.rollback()
        raise


def get_report(ecr_id: int, revision: int, *, db: Session) -> dict | None:
    report = db.get(ResourceReport, (ecr_id, revision))
    return _data(report) if report else None


def save_report(
    ecr_id: int, revision: int, payload: dict, actor: str, *, db: Session,
) -> dict:
    report = _report(db, ecr_id, revision, actor)
    if report.status != "draft":
        raise HTTPException(409, "The Resource report is already submitted")
    report.data = {
        **report.data, **payload,
        "cost_questions": payload.get("cost_questions") or FINANCE_PENDING,
        "stock_dumping_questions": payload.get("stock_dumping_questions") or FINANCE_PENDING,
        "profit": FINANCE_PENDING,
    }
    return _save(db, report, actor, "resource.report_saved")


def submit_report(ecr_id: int, revision: int, actor: str, *, db: Session) -> dict:
    report = db.get(ResourceReport, (ecr_id, revision))
    if report is None or report.status != "draft":
        raise HTTPException(409, "A draft Resource report is required")
    missing = [field for field in ("stock_exposure", "shortage_risk", "lead_time_check", "summary")
               if not report.data.get(field)]
    if missing:
        raise HTTPException(422, {"errors": [{"field": field, "message": "Required"} for field in missing]})
    report.status = "submitted"
    return _save(db, report, actor, "resource.report_submitted")


def mark_ready_for_analysis(
    ecr_id: int, revision: int, old_part_id: int, new_part_id: int, actor: str, *, db: Session,
) -> dict:
    parts = [get_part(part_id, db=db) for part_id in (old_part_id, new_part_id)]
    if any(part is None for part in parts) or old_part_id == new_part_id:
        raise HTTPException(422, "Readiness requires two distinct parts in the part master")
    snapshot = get_snapshot(db=db)
    missing = []
    for part in parts:
        for dataset in ("inventory", "demand"):
            if not any(row["part_number"] == part["part_number"] for row in snapshot[dataset]):
                missing.append({"field": dataset, "part_number": part["part_number"], "message": "Missing planning data"})
    if missing:
        raise HTTPException(422, {"errors": missing})
    report = _report(db, ecr_id, revision, actor)
    report.ready_for_analysis = True
    report.data = {**report.data, "ready_part_ids": [old_part_id, new_part_id]}
    return _save(db, report, actor, "resource.ready_for_analysis")
