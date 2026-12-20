"""Engineering change lifecycle, revisions, and submission events."""

from datetime import datetime, timezone
from typing import Any

from fastapi import HTTPException
from sqlalchemy import literal, select
from sqlalchemy.dialects.sqlite import insert
from sqlalchemy.orm import Session
from sqlalchemy.orm.exc import StaleDataError

from app.modules.audit import api as audit_api

from .models import ECR, ECRFeedback, ECRRevision, ResourceReviewStart, utc_now
from .schemas import Status
from .validation import parse_fields, validate_fields

RESOURCE_REPORT_STATUSES = {"draft", "submitted"}


def owner_for(status: str, report_status: str | None = None) -> str:
    """Single source of truth for who currently owns the ECR/report."""
    if status in {Status.DRAFT, Status.RETURNED}:
        return "ecm"
    if status in {Status.APPROVED, Status.APPROVED_WITH_CONDITIONS, Status.REJECTED}:
        return "done"
    if status == Status.SUBMITTED:
        return "planner" if report_status == "submitted" else "resource"
    # under_review / held
    return "planner"


def _report_status_for(ecr_id: int, revision: int, db: Session) -> str | None:
    if not revision:
        return None
    try:
        from app.modules.resource.models import ResourceReport
    except Exception:
        return None
    report = db.get(ResourceReport, (ecr_id, revision))
    if report is None or report.status not in RESOURCE_REPORT_STATUSES:
        return None
    return report.status


def sync_current_owner(ecr: ECR, db: Session, *, report_status: str | None = None) -> str:
    ecr.current_owner = owner_for(ecr.status, report_status if report_status is not None else _report_status_for(ecr.id, ecr.revision, db))
    return ecr.current_owner

TRANSITIONS = {
    Status.DRAFT: frozenset({Status.SUBMITTED}),
    Status.SUBMITTED: frozenset({Status.UNDER_REVIEW}),
    Status.UNDER_REVIEW: frozenset({
        Status.APPROVED, Status.APPROVED_WITH_CONDITIONS, Status.HELD, Status.RETURNED, Status.REJECTED,
    }),
    Status.APPROVED: frozenset(),
    Status.APPROVED_WITH_CONDITIONS: frozenset(),
    Status.HELD: frozenset({Status.UNDER_REVIEW}),
    Status.RETURNED: frozenset({Status.SUBMITTED}),
    Status.REJECTED: frozenset(),
}

Actor = dict[str, Any]


def _require_role(actor: Actor, role: str) -> None:
    if not actor.get("sub") or role not in actor.get("roles", ()):
        raise HTTPException(403, "Role required")


def _require_requester(ecr: ECR, actor: Actor) -> None:
    _require_role(actor, "change_manager")
    if ecr.requester_subject != actor["sub"]:
        raise HTTPException(403, "Only the requester can change this ECR")


def _find_ecr(db: Session, ecr_id: int) -> ECR:
    ecr = db.get(ECR, ecr_id)
    if ecr is None:
        raise HTTPException(404, "ECR not found")
    return ecr


def _ecr_data(ecr: ECR) -> dict:
    return {
        "id": ecr.id,
        **ecr.fields,
        "status": ecr.status,
        "current_owner": getattr(ecr, "current_owner", None) or owner_for(ecr.status),
        "revision": ecr.revision,
        "created_at": ecr.created_at,
        "updated_at": ecr.updated_at,
    }


def _revision_data(revision: ECRRevision) -> dict:
    return {
        "id": revision.id,
        "ecr_id": revision.ecr_id,
        "revision": revision.number,
        "fields": revision.fields,
        "submitted_by": revision.submitted_by,
        "submitted_at": revision.submitted_at,
    }


def _find_revision(db: Session, ecr_id: int, revision: int) -> ECRRevision:
    record = db.scalar(select(ECRRevision).where(
        ECRRevision.ecr_id == ecr_id, ECRRevision.number == revision,
    ))
    if record is None:
        raise HTTPException(404, "ECR revision not found")
    return record


def _flush(db: Session) -> None:
    try:
        db.flush()
    except StaleDataError as exc:
        db.rollback()
        raise HTTPException(409, "ECR was changed by another request") from exc


def _finish(
    db: Session, ecr: ECR, actor: Actor, action: str, warnings: list[dict], *, commit: bool = True,
    **details: Any,
) -> dict:
    try:
        _flush(db)
        audit_api.log_event(
            actor=actor["sub"], action=action, target=f"ecr:{ecr.id}",
            details={"status": ecr.status, "revision": ecr.revision, **details}, db=db,
        )
        result = {**_ecr_data(ecr), "warnings": warnings}
        if commit:
            db.commit()
        return result
    except Exception:
        db.rollback()
        raise


def get_ecr(ecr_id: int, *, db: Session) -> dict:
    """Read an ECR from trusted module code."""
    ecr = _find_ecr(db, ecr_id)
    return {**_ecr_data(ecr), "requester_subject": ecr.requester_subject}


def list_ecrs(*, db: Session, requester_subject: str | None = None) -> list[dict]:
    query = select(ECR).order_by(ECR.id.desc())
    if requester_subject is not None:
        query = query.where(ECR.requester_subject == requester_subject)
    return [_ecr_data(ecr) for ecr in db.scalars(query)]


def resource_review_starts(*, db: Session) -> dict[tuple[int, int], datetime]:
    current = select(ResourceReviewStart).join(
        ECR, (ECR.id == ResourceReviewStart.ecr_id) & (ECR.revision == ResourceReviewStart.revision)
    )
    return {(row.ecr_id, row.revision): row.started_at.replace(tzinfo=timezone.utc) for row in db.scalars(current)}


def start_resource_review(ecr_id: int, revision: int, *, db: Session, actor: Actor) -> datetime:
    _require_role(actor, "resource_manager")
    if revision < 1:
        raise HTTPException(409, "Start review on the current submitted revision")
    eligible = select(ECR.id, ECR.revision, literal(actor["sub"]), literal(utc_now())).where(
        ECR.id == ecr_id, ECR.revision == revision, ECR.status == Status.SUBMITTED, ECR.current_owner == "resource"
    )
    statement = insert(ResourceReviewStart).from_select(["ecr_id", "revision", "started_by", "started_at"], eligible)
    started_at = db.scalar(statement.on_conflict_do_nothing().returning(ResourceReviewStart.started_at))
    if started_at is None:
        ecr = _find_ecr(db, ecr_id)
        if ecr.revision != revision or ecr.status != Status.SUBMITTED or ecr.current_owner != "resource":
            raise HTTPException(409, "This revision is no longer awaiting Resource review. Refresh the queue.")
        started_at = db.get(ResourceReviewStart, (ecr_id, revision)).started_at
    db.commit()
    return started_at.replace(tzinfo=timezone.utc)


def create_ecr(payload: dict, *, db: Session, actor: Actor) -> dict:
    _require_role(actor, "change_manager")
    fields = parse_fields(payload)
    warnings = validate_fields(fields, db=db)
    ecr = ECR(requester_subject=actor["sub"], status=Status.DRAFT, current_owner="ecm", fields=fields.model_dump(mode="json"))
    db.add(ecr)
    return _finish(db, ecr, actor, "ecr.created", warnings)


def edit_ecr(ecr_id: int, payload: dict, *, db: Session, actor: Actor) -> dict:
    ecr = _find_ecr(db, ecr_id)
    _require_requester(ecr, actor)
    if ecr.status not in {Status.DRAFT, Status.RETURNED}:
        raise HTTPException(409, "Only draft or returned ECRs can be edited")
    fields = parse_fields(payload)
    warnings = validate_fields(fields, db=db)
    ecr.fields = fields.model_dump(mode="json")
    ecr.updated_at = utc_now()
    sync_current_owner(ecr, db)
    return _finish(db, ecr, actor, "ecr.edited", warnings)


def attach_ecr(ecr_id: int, attachment: str, *, db: Session, actor: Actor) -> dict:
    """Add an attachment reference without changing status or revision."""
    ecr = _find_ecr(db, ecr_id)
    _require_role(actor, "change_manager")
    fields = parse_fields({**ecr.fields, "attachments": [*(ecr.fields.get("attachments") or []), attachment]})
    ecr.fields = fields.model_dump(mode="json")
    ecr.updated_at = utc_now()
    return _finish(db, ecr, actor, "ecr.attachment_added", [], attachment=attachment)


def update_ecr_status(
    ecr_id: int, status: Status, *, db: Session, actor: Actor, comment: str | None = None,
    commit: bool = True, expected_revision: int | None = None,
) -> dict:
    ecr = _find_ecr(db, ecr_id)
    resource_query = status == Status.RETURNED and "resource_manager" in actor.get("roles", ()) and "planner" not in actor.get("roles", ())
    if resource_query:
        _require_role(actor, "resource_manager")
        if not comment or not comment.strip() or expected_revision is None:
            raise HTTPException(422, "A revision and a question for Engineering are required")
    elif status == Status.SUBMITTED:
        _require_requester(ecr, actor)
    else:
        _require_role(actor, "planner")
        if status in {Status.APPROVED, Status.APPROVED_WITH_CONDITIONS} and ecr.requester_subject == actor["sub"]:
            raise HTTPException(403, "A planner cannot approve an ECR they requested")
    if expected_revision is not None and ecr.revision != expected_revision:
        raise HTTPException(409, "A newer ECR revision is available")

    previous = ecr.status
    if status not in TRANSITIONS[Status(previous)] and not (resource_query and previous == Status.SUBMITTED):
        raise HTTPException(409, f"Cannot change ECR status from {previous} to {status}")

    warnings = []
    if status == Status.SUBMITTED:
        fields = parse_fields(ecr.fields)
        warnings = validate_fields(fields, db=db)
        ecr.revision += 1
    ecr.status = status

    # Check the concurrent update before creating records for this transition.
    _flush(db)
    if status == Status.SUBMITTED:
        db.add(ECRRevision(
            ecr_id=ecr.id, number=ecr.revision, fields=fields.model_dump(mode="json"), submitted_by=actor["sub"],
        ))
        # New submission means Resource has not submitted a report for this revision yet.
        sync_current_owner(ecr, db, report_status=None)
    else:
        sync_current_owner(ecr, db)
    db.add(ECRFeedback(
        ecr_id=ecr.id, revision=ecr.revision, actor=actor["sub"],
        previous_status=previous, status=status, comment=comment,
    ))
    action = "ecr.submitted" if status == Status.SUBMITTED else "ecr.status_changed"
    return _finish(db, ecr, actor, action, warnings, commit=commit, previous_status=previous, comment=comment)


def _readable_ecr(db: Session, ecr_id: int, actor: Actor) -> ECR:
    ecr = _find_ecr(db, ecr_id)
    if actor.get("sub") != ecr.requester_subject or "change_manager" not in actor.get("roles", ()):
        raise HTTPException(404, "ECR not found")
    return ecr


def requester_ecr(ecr_id: int, *, db: Session, actor: Actor) -> dict:
    return _ecr_data(_readable_ecr(db, ecr_id, actor))


def list_revisions(ecr_id: int, *, db: Session, actor: Actor) -> list[dict]:
    _readable_ecr(db, ecr_id, actor)
    return [_revision_data(row) for row in db.scalars(
        select(ECRRevision).where(ECRRevision.ecr_id == ecr_id).order_by(ECRRevision.number)
    )]


def list_feedback(ecr_id: int, *, db: Session, actor: Actor) -> list[dict]:
    _readable_ecr(db, ecr_id, actor)
    return feedback_history(ecr_id, db)


def feedback_history(ecr_id: int, db: Session) -> list[dict]:
    rows = db.scalars(select(ECRFeedback).where(ECRFeedback.ecr_id == ecr_id).order_by(ECRFeedback.id))
    return [
        {
            "revision": row.revision,
            "actor": row.actor,
            "previous_status": row.previous_status,
            "status": row.status,
            "comment": row.comment,
            "created_at": row.created_at,
        }
        for row in rows
    ]


def review_summary(ecr_id: int, *, db: Session, actor: Actor) -> dict:
    ecr = _readable_ecr(db, ecr_id, actor)
    revision = _find_revision(db, ecr_id, ecr.revision) if ecr.revision else None
    return {
        "ecr_id": ecr_id,
        "revision": ecr.revision,
        "impact_summary": revision.impact_summary if revision else None,
        "planner_decision": revision.planner_decision if revision else None,
    }


def pending_submissions(*, db: Session, limit: int = 100) -> list[dict]:
    """Read the durable submission events awaiting an impact summary."""
    rows = db.scalars(
        select(ECRRevision)
        .where(ECRRevision.impact_summary.is_(None))
        .order_by(ECRRevision.id)
        .limit(limit)
    )
    return [{"type": "change.ecr_submitted", **_revision_data(row)} for row in rows]


def get_revision(ecr_id: int, revision: int, *, db: Session) -> dict:
    return _revision_data(_find_revision(db, ecr_id, revision))


def publish_impact_summary(ecr_id: int, revision: int, summary: dict, *, db: Session) -> None:
    """Record the result for the revision processed by Analysis."""
    _find_revision(db, ecr_id, revision).impact_summary = summary
    db.flush()


def publish_planner_decision(ecr_id: int, revision: int, decision: dict, *, db: Session) -> None:
    """Record a decision supplied by Planner for a specific revision."""
    _find_revision(db, ecr_id, revision).planner_decision = decision
    db.flush()
