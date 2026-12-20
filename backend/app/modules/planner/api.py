"""Planner inbox, read-only review, and audited decisions."""

from datetime import datetime, timezone
from enum import StrEnum
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.modules.analysis import api as analysis_api
from app.modules.audit import api as audit_api
from app.modules.auth.api import get_current_user, require_app_access, require_role
from app.modules.change import api as change_api
from app.modules.resource import api as resource_api

from .brief import generate_brief
from .models import Decision, DecisionCondition, PlannerComment

router = APIRouter(prefix="/planner", tags=["planner"], dependencies=[Depends(require_app_access)])
planner_write = Depends(require_role("planner"))
Db = Annotated[Session, Depends(get_db)]
Actor = Annotated[dict, Depends(get_current_user)]
Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=10000)]
SEVERITY = {"critical": 4, "high": 3, "medium": 2, "low": 1}
INBOX = {"submitted", "under_review", "held"}


class DecisionType(StrEnum):
    APPROVE = "approve"
    APPROVE_WITH_CONDITIONS = "approve_with_conditions"
    HOLD = "hold"
    RETURN = "return"
    REJECT = "reject"


TARGET_STATUS = {
    DecisionType.APPROVE: change_api.Status.APPROVED,
    DecisionType.APPROVE_WITH_CONDITIONS: change_api.Status.APPROVED_WITH_CONDITIONS,
    DecisionType.HOLD: change_api.Status.HELD,
    DecisionType.RETURN: change_api.Status.RETURNED,
    DecisionType.REJECT: change_api.Status.REJECTED,
}
APPROVALS = {DecisionType.APPROVE, DecisionType.APPROVE_WITH_CONDITIONS}


class DecisionInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    decision: DecisionType
    reason: Text
    selected_scenario: Annotated[str, StringConstraints(pattern=r"^S[1-4]$")] | None = None
    conditions: list[Text] = Field(default_factory=list, max_length=100)
    analysis_run_id: int | None = Field(default=None, gt=0)

    @model_validator(mode="after")
    def check_decision(self):
        if self.decision in APPROVALS and self.selected_scenario is None:
            raise ValueError("A selected scenario is required for approval")
        if self.decision == DecisionType.APPROVE_WITH_CONDITIONS:
            if not self.conditions:
                raise ValueError("Approve with conditions requires at least one condition")
        elif self.conditions:
            raise ValueError("Conditions belong to approve with conditions")
        return self


class CommentInput(BaseModel):
    comment: Text


def _planner(actor: dict) -> None:
    if not actor.get("sub") or "planner" not in actor.get("roles", ()):
        raise HTTPException(403, "Planner role required")


def _submitted(ecr_id: int, db: Session) -> dict:
    ecr = change_api.get_ecr(ecr_id, db=db)
    if not ecr["revision"]:
        raise HTTPException(404, "Submitted ECR not found")
    return ecr


def list_decisions(*, db: Session, ecr_id: int | None = None) -> list[dict]:
    query = select(Decision).order_by(Decision.id.desc())
    if ecr_id is not None:
        query = query.where(Decision.ecr_id == ecr_id)
    return [_decision_data(db, row) for row in db.scalars(query)]


def _decision_data(db: Session, row: Decision) -> dict:
    conditions = db.scalars(select(DecisionCondition.condition).where(
        DecisionCondition.decision_id == row.id,
    ).order_by(DecisionCondition.id))
    return {
        "id": row.id, "ecr_id": row.ecr_id, "revision": row.revision, "decision": row.decision,
        "reason": row.reason, "planner": row.planner, "selected_scenario": row.selected_scenario,
        "analysis_run_id": row.analysis_run_id, "conditions": list(conditions),
        "brief": row.brief, "brief_verified": row.brief_verified, "brief_source": row.brief_source,
        "created_at": row.created_at.isoformat(),
    }


def record_decision(ecr_id: int, payload: DecisionInput, *, db: Session, actor: dict) -> dict:
    _planner(actor)
    ecr = _submitted(ecr_id, db)
    revision = ecr["revision"]
    if payload.decision in APPROVALS and ecr["requester_subject"] == actor["sub"]:
        raise HTTPException(403, "A planner cannot approve an ECR they requested")
    if payload.analysis_run_id is not None:
        run = analysis_api.get_verified_numbers(payload.analysis_run_id, db=db)
        if (run["ecr_id"], run["revision"]) != (ecr_id, revision):
            raise HTTPException(422, "The analysis run must belong to the current ECR revision")
    else:
        run = _review_run(ecr_id, revision, resource_api.get_report(ecr_id, revision, db=db), db)
    if payload.selected_scenario and (
        not run or payload.selected_scenario not in {
            scenario["id"] for scenario in run["scenarios"] if scenario["eligible"]
        }
    ):
        raise HTTPException(422, "Select an eligible scenario from the analysis for this revision")
    brief = generate_brief(run) if run else None

    try:
        change_api.update_ecr_status(
            ecr_id, TARGET_STATUS[payload.decision], db=db, actor=actor, comment=payload.reason,
            commit=False, expected_revision=revision,
        )
        row = Decision(
            ecr_id=ecr_id, revision=revision, decision=payload.decision, reason=payload.reason,
            planner=actor["sub"], analysis_run_id=run["run_id"] if run else None,
            selected_scenario=payload.selected_scenario, brief=brief["text"] if brief else None,
            brief_verified=brief["verified"] if brief else None, brief_source=brief["source"] if brief else None,
            created_at=datetime.now(timezone.utc),
        )
        db.add(row)
        db.flush()
        db.add_all([DecisionCondition(decision_id=row.id, condition=text) for text in payload.conditions])
        audit_api.log_event(actor["sub"], "planner.decision_recorded", f"ecr:{ecr_id}", {
            "decision_id": row.id, "revision": revision, "decision": payload.decision,
            "selected_scenario": payload.selected_scenario,
        }, db=db)
        result = _decision_data(db, row)
        change_api.publish_planner_decision(ecr_id, revision, result, db=db)
        db.commit()
        return result
    except Exception:
        db.rollback()
        raise


def _comment_data(row: PlannerComment) -> dict:
    return {
        "id": row.id, "ecr_id": row.ecr_id, "revision": row.revision,
        "planner": row.planner, "comment": row.comment, "created_at": row.created_at.isoformat(),
    }


@router.get("/inbox", summary="List submitted ECRs by conflict severity and effective date")
def inbox(db: Db):
    items = []
    for ecr in change_api.list_ecrs(db=db):
        if ecr["status"] not in INBOX:
            continue
        revision = change_api.get_revision(ecr["id"], ecr["revision"], db=db)
        run = analysis_api.get_latest_run(ecr["id"], ecr["revision"], db=db)
        conflicts = run["conflicts"] if run else []
        items.append({
            "ecr_id": ecr["id"], "revision": ecr["revision"], "status": ecr["status"],
            "current_owner": ecr.get("current_owner"), "owner": ecr["requester"], "title": revision["fields"]["title"],
            "effective_date": revision["fields"]["proposed_effective_date"], "active_conflicts": conflicts,
        })
    return sorted(items, key=lambda item: (
        -max((SEVERITY.get(conflict["severity"], 0) for conflict in item["active_conflicts"]), default=0),
        item["effective_date"], item["ecr_id"],
    ))


def _review_run(ecr_id: int, revision: int, report: dict | None, db: Session) -> dict | None:
    reference = (report.get("analysis_reference") or {}) if report and report["status"] == "submitted" else {}
    return (analysis_api.get_verified_numbers(reference["run_id"], db=db) if reference
            else analysis_api.get_latest_run(ecr_id, revision, db=db))


@router.get("/ecrs/{ecr_id}/review", summary="Read the ECR revision, Resource report, and analysis")
def review(ecr_id: int, db: Db):
    ecr = _submitted(ecr_id, db)
    revision = ecr["revision"]
    record = change_api.get_revision(ecr_id, revision, db=db)
    report = resource_api.get_report(ecr_id, revision, db=db)
    comments = db.scalars(select(PlannerComment).where(
        PlannerComment.ecr_id == ecr_id, PlannerComment.revision == revision,
    ).order_by(PlannerComment.id))
    return {
        "ecr": {**record, "status": ecr["status"],
                "fields": {**record["fields"], "attachments": ecr.get("attachments") or []}},
        "resource_report": report if report and report["status"] == "submitted" else None,
        "analysis": _review_run(ecr_id, revision, report, db),
        "decisions": list_decisions(db=db, ecr_id=ecr_id),
        "comments": [_comment_data(comment) for comment in comments],
    }


@router.get("/decisions", summary="List recorded planner decisions")
def decisions(db: Db):
    return list_decisions(db=db)


@router.post(
    "/ecrs/{ecr_id}/review",
    summary="Move a submitted or held ECR under review",
    dependencies=[planner_write],
)
def start_review(ecr_id: int, db: Db, actor: Actor):
    return change_api.update_ecr_status(ecr_id, change_api.Status.UNDER_REVIEW, db=db, actor=actor)


@router.post(
    "/ecrs/{ecr_id}/decisions",
    summary="Record a planner decision and its reason",
    status_code=201,
    dependencies=[planner_write],
)
def decide(ecr_id: int, payload: DecisionInput, db: Db, actor: Actor):
    return record_decision(ecr_id, payload, db=db, actor=actor)


@router.post(
    "/ecrs/{ecr_id}/comments",
    summary="Add a planner comment to the current ECR revision",
    status_code=201,
    dependencies=[planner_write],
)
def add_comment(ecr_id: int, payload: CommentInput, db: Db, actor: Actor):
    ecr = _submitted(ecr_id, db)
    row = PlannerComment(
        ecr_id=ecr_id, revision=ecr["revision"], planner=actor["sub"], comment=payload.comment,
        created_at=datetime.now(timezone.utc),
    )
    db.add(row)
    db.flush()
    result = _comment_data(row)
    db.commit()
    return result
