"""Resource reports and readiness signals for individual ECR revisions."""

from datetime import datetime, timezone

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from sqlalchemy.orm.exc import StaleDataError

from app.modules.audit import api as audit_api

from .assessment import AnalysisReference, AssessmentNarrative, ReportMetadata
from .schemas import ReportInput
from .data import get_part, get_snapshot
from .models import ResourceReport

FINANCE_PENDING = "awaiting finance input"


def _data(report: ResourceReport) -> dict:
    return {
        **report.data,
        "ecr_id": report.ecr_id, "revision": report.revision, "status": report.status,
        "ready_for_analysis": report.ready_for_analysis, "updated_by": report.updated_by,
        "updated_at": report.updated_at.replace(tzinfo=timezone.utc), "version": report.version,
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


def _sync_owner(db: Session, ecr_id: int, report_status: str | None) -> None:
    try:
        from app.modules.change.models import ECR
        from app.modules.change.workflow import sync_current_owner
    except Exception:
        return
    ecr = db.get(ECR, ecr_id)
    if ecr is not None:
        sync_current_owner(ecr, db, report_status=report_status)


def _save(db: Session, report: ResourceReport, actor: str, action: str) -> dict:
    report.updated_at = datetime.now(timezone.utc)
    report.updated_by = actor
    try:
        _sync_owner(db, report.ecr_id, report.status)
        audit_api.log_event(actor, action, f"ecr:{report.ecr_id}", {"revision": report.revision}, db=db)
        db.flush()
        result = _data(report)
        db.commit()
        return result
    except (StaleDataError, IntegrityError) as exc:
        db.rollback()
        raise HTTPException(409, "The Resource report was changed by another request") from exc
    except Exception:
        db.rollback()
        raise


def get_report(ecr_id: int, revision: int, *, db: Session) -> dict | None:
    report = db.get(ResourceReport, (ecr_id, revision))
    return _data(report) if report else None


def list_reports(*, db: Session) -> list[dict]:
    return [_data(report) for report in db.scalars(select(ResourceReport).order_by(ResourceReport.updated_at.desc()))]


def _check_version(report: ResourceReport, expected_version: int | None) -> None:
    if expected_version is not None and (report.version or 0) != expected_version:
        raise HTTPException(409, "The Resource report changed. Reload it before saving again.")


def _attach_context(report: ResourceReport, context: dict | None) -> None:
    if context is None:
        return
    run = context["analysis"]
    report.data = {
        **report.data,
        "report_metadata": ReportMetadata(
            ecr_id=report.ecr_id, revision=report.revision,
            currency=report.data.get("report_metadata", {}).get("currency") or context["currency"],
        ).model_dump(mode="json"),
        "ecr_overview": context["ecr"],
        "analysis_reference": AnalysisReference.model_validate(run).model_dump(mode="json") if run else None,
    }


def save_report(
    ecr_id: int, revision: int, payload: dict, actor: str, *, db: Session, expected_version: int | None = None, context: dict | None = None,
) -> dict:
    report = _report(db, ecr_id, revision, actor)
    if report.status != "draft":
        raise HTTPException(409, "The Resource report is already submitted")
    _check_version(report, expected_version)
    report.data = {
        **report.data, **payload,
        "cost_questions": payload.get("cost_questions", report.data.get("cost_questions")) or FINANCE_PENDING,
        "stock_dumping_questions": payload.get("stock_dumping_questions", report.data.get("stock_dumping_questions")) or FINANCE_PENDING,
        "profit": FINANCE_PENDING,
    }
    fields = {key: report.data[key] for key in ReportInput.model_fields if key in report.data}
    report.data["sections"] = AssessmentNarrative.from_report(ReportInput.model_validate(fields)).model_dump()
    _attach_context(report, context)
    return _save(db, report, actor, "resource.report_saved")


def submit_report(ecr_id: int, revision: int, actor: str, *, db: Session,
                  expected_version: int | None = None, context: dict | None = None) -> dict:
    report = db.get(ResourceReport, (ecr_id, revision))
    if report is None or report.status != "draft":
        raise HTTPException(409, "A draft Resource report is required")
    _check_version(report, expected_version)
    missing = [field for field in ("stock_exposure", "shortage_risk", "lead_time_check", "summary")
               if not report.data.get(field)]
    if missing:
        raise HTTPException(422, {"errors": [{"field": field, "message": "Required"} for field in missing]})
    if context is not None and context["analysis"] is None:
        raise HTTPException(409, "Run impact analysis before submitting the Resource report")
    _attach_context(report, context)
    report.status = "submitted"
    report.data = {**report.data, "submitted_at": datetime.now(timezone.utc).isoformat(), "submitted_by": actor}
    return _save(db, report, actor, "resource.report_submitted")


def check_readiness(
    old_part_id: int, new_part_id: int, *, db: Session,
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
    return {"can_mark_ready": not missing, "missing": missing, "mandatory_datasets": ["inventory", "demand"]}


def mark_ready_for_analysis(
    ecr_id: int, revision: int, old_part_id: int, new_part_id: int, actor: str, *, db: Session,
) -> dict:
    readiness = check_readiness(old_part_id, new_part_id, db=db)
    if not readiness["can_mark_ready"]:
        raise HTTPException(422, {"errors": readiness["missing"]})
    report = _report(db, ecr_id, revision, actor)
    if report.status == "submitted":
        raise HTTPException(409, "The Resource report is already submitted")
    report.ready_for_analysis = True
    report.data = {**report.data, "ready_part_ids": [old_part_id, new_part_id]}
    return _save(db, report, actor, "resource.ready_for_analysis")
