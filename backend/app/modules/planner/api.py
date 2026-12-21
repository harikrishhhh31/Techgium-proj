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
from app.modules.change.models import ECR, ECRRevision
from app.modules.resource import api as resource_api

from .assistant import answer_question
from .brief import generate_brief
from .extract import extract_ecr_from_document
from .models import Decision, DecisionCondition, PlannerComment

router = APIRouter(prefix="/planner", tags=["planner"], dependencies=[Depends(require_app_access)])
planner_write = Depends(require_role("planner"))
Db = Annotated[Session, Depends(get_db)]
Actor = Annotated[dict, Depends(get_current_user)]
Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=10000)]
SEVERITY = {"critical": 4, "high": 3, "medium": 2, "low": 1}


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
COMPLETED_STATUSES = {status for decision, status in TARGET_STATUS.items() if decision != DecisionType.HOLD}
INBOX = {change_api.Status.SUBMITTED, change_api.Status.UNDER_REVIEW, change_api.Status.HELD} | COMPLETED_STATUSES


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


class AssistantQuestion(BaseModel):
    question: Text


class ExtractRequest(BaseModel):
    text: Text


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


def _revision_number(ecr_id: int, revision: int, db: Session) -> ECRRevision | None:
    return db.scalar(select(ECRRevision).where(
        ECRRevision.ecr_id == ecr_id, ECRRevision.number == revision,
    ))


def _outcome_label(decision: str) -> str:
    labels = {
        DecisionType.APPROVE: "Change proceeded as approved.",
        DecisionType.APPROVE_WITH_CONDITIONS: "Change proceeded with conditions tracked.",
        DecisionType.HOLD: "Change was held pending further review.",
        DecisionType.RETURN: "Change was returned for clarification or rework.",
        DecisionType.REJECT: "Change was stopped.",
    }
    try:
        return labels[DecisionType(decision)]
    except ValueError:
        return "Outcome recorded."


def _similarity(ecr: dict, revision: dict, report: dict | None, analysis: dict | None,
                decision: dict, *, ecr_id: int, old_part_id: int, new_part_id: int,
                change_type: str, requester: str) -> tuple[int, list[str]]:
    fields = revision["fields"]
    score = 0
    reasons: list[str] = []
    if fields["old_part_id"] == old_part_id:
        score += 5
        reasons.append("same old part")
    if fields["new_part_id"] == new_part_id:
        score += 4
        reasons.append("same new part")
    if (fields.get("change_type") or "").casefold() == change_type.casefold() and change_type:
        score += 3
        reasons.append("same change type")
    same_products = sorted(set(fields.get("affected_products") or []) & set(ecr["revision_fields"].get("affected_products") or []))
    if same_products:
        score += 2
        reasons.append(f"shared affected products ({len(same_products)})")
    if (fields.get("requester") or "").casefold() == requester.casefold() and requester:
        score += 1
        reasons.append("same requester")
    report_risk = ((report or {}).get("risk_level") or "").casefold()
    current_risk = ((ecr.get("resource_report") or {}).get("risk_level") or "").casefold()
    if report_risk and report_risk == current_risk:
        score += 1
        reasons.append("same resource risk level")
    current_rules = {c.get("rule_id") for c in (ecr.get("analysis") or {}).get("conflicts", [])}
    overlap = sorted(current_rules & {c.get("rule_id") for c in (analysis or {}).get("conflicts", [])})
    if overlap:
        score += min(3, len(overlap))
        reasons.append(f"shared conflicts: {', '.join(overlap[:2])}")
    if decision["decision"] in {d.value for d in APPROVALS} and (analysis or {}).get("new_shortage_quantity", 0) > 0:
        score += 1
        reasons.append("approved despite shortage exposure")
    if ecr_id == decision["ecr_id"]:
        score -= 100
    return score, reasons


def _precedent_data(row: Decision, db: Session, *, ecr_id: int, old_part_id: int, new_part_id: int,
                    change_type: str, requester: str, current: dict) -> dict | None:
    revision = _revision_number(row.ecr_id, row.revision, db)
    if revision is None:
        return None
    ecr = db.get(ECR, row.ecr_id)
    fields = revision.fields or {}
    report = resource_api.get_report(row.ecr_id, row.revision, db=db)
    analysis = _review_run(row.ecr_id, row.revision, report, db)
    decision = _decision_data(db, row)
    score, reasons = _similarity(
        current, revision={"fields": fields}, report=report, analysis=analysis, decision=decision,
        ecr_id=ecr_id, old_part_id=old_part_id, new_part_id=new_part_id, change_type=change_type, requester=requester,
    )
    if score <= 0:
        return None
    return {
        "ecr_id": row.ecr_id,
        "revision": row.revision,
        "title": fields.get("title"),
        "status": ecr.status if ecr else None,
        "change_type": fields.get("change_type"),
        "requester": fields.get("requester"),
        "old_part_id": fields.get("old_part_id"),
        "new_part_id": fields.get("new_part_id"),
        "proposed_effective_date": fields.get("proposed_effective_date"),
        "decision": decision,
        "outcome": _outcome_label(decision["decision"]),
        "resource_risk_level": (report or {}).get("risk_level"),
        "conflict_count": len((analysis or {}).get("conflicts", [])),
        "match_score": score,
        "match_reasons": reasons,
    }


def similar_precedents(ecr_id: int, *, db: Session, limit: int = 5) -> list[dict]:
    ecr = _submitted(ecr_id, db)
    revision = change_api.get_revision(ecr_id, ecr["revision"], db=db)
    fields = revision["fields"]
    report = resource_api.get_report(ecr_id, ecr["revision"], db=db)
    current = {
        "revision_fields": fields,
        "resource_report": report if report and report.get("status") == "submitted" else None,
        "analysis": _review_run(ecr_id, ecr["revision"], report, db),
    }
    rows = db.scalars(select(Decision).where(Decision.ecr_id != ecr_id).order_by(Decision.id.desc()).limit(200))
    items = []
    for row in rows:
        item = _precedent_data(
            row, db, ecr_id=ecr_id, old_part_id=fields["old_part_id"], new_part_id=fields["new_part_id"],
            change_type=fields.get("change_type") or "", requester=fields.get("requester") or "", current=current,
        )
        if item:
            items.append(item)
    items.sort(key=lambda item: (item["match_score"], item["decision"]["created_at"]), reverse=True)
    return items[:limit]


def record_decision(ecr_id: int, payload: DecisionInput, *, db: Session, actor: dict) -> dict:
    _planner(actor)
    ecr = _submitted(ecr_id, db)
    revision = ecr["revision"]
    if payload.decision in APPROVALS and ecr["requester_subject"] == actor["sub"]:
        raise HTTPException(403, "A planner cannot approve an ECR they requested")
    if payload.analysis_run_id is not None:
        run = _eligible_run(analysis_api.get_verified_numbers(payload.analysis_run_id, db=db), db)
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


@router.get("/inbox", summary="List Planner queue ECRs by conflict severity and effective date")
def inbox(db: Db):
    items = []
    for ecr in change_api.list_ecrs(db=db):
        if ecr["status"] not in INBOX:
            continue
        if ecr["status"] == change_api.Status.RETURNED and db.scalar(select(Decision.id).where(
            Decision.ecr_id == ecr["id"], Decision.revision == ecr["revision"],
            Decision.decision == DecisionType.RETURN,
        ).limit(1)) is None:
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
    run = (analysis_api.get_verified_numbers(reference["run_id"], db=db) if reference
           else analysis_api.get_latest_run(ecr_id, revision, db=db))
    return _eligible_run(run, db)


def _eligible_run(run: dict | None, db: Session) -> dict | None:
    if run is None:
        return None
    snapshot = analysis_api.get_resource_snapshot(run["run_id"], db=db)
    current_codes = {order["supplier_code"] for order in snapshot.get("open_pos", [])
                     if order.get("part_number") == run["new_part"]}
    current_codes.update(part["supplier_code"] for part in snapshot.get("parts", [])
                         if part.get("part_number") == run["new_part"] and part.get("supplier_code"))
    scenarios = [{**scenario, "eligible": False}
                 if scenario.get("alternate_supplier_code") in current_codes else scenario
                 for scenario in run["scenarios"]]
    eligible = [scenario for scenario in scenarios if scenario["eligible"]]
    return {**run, "scenarios": scenarios,
            "recommended_scenario": max(eligible, key=lambda scenario: scenario["score"])["id"] if eligible else None}


@router.get("/ecrs/{ecr_id}/review", summary="Read the ECR revision, Resource report, and analysis")
def review(ecr_id: int, db: Db):
    ecr = _submitted(ecr_id, db)
    revision = ecr["revision"]
    record = change_api.review_revision(ecr_id, revision, db=db)
    fields = record["fields"]
    old_part = resource_api.get_part(fields["old_part_id"], db=db) or {}
    new_part = resource_api.get_part(fields["new_part_id"], db=db) or {}
    report = resource_api.get_report(ecr_id, revision, db=db)
    comments = db.scalars(select(PlannerComment).where(
        PlannerComment.ecr_id == ecr_id, PlannerComment.revision == revision,
    ).order_by(PlannerComment.id))
    analysis = _review_run(ecr_id, revision, report, db)
    supplier_evidence = None
    if analysis:
        snapshot = analysis_api.get_resource_snapshot(analysis["run_id"], db=db)
        suppliers = {row["supplier_code"]: row for row in snapshot.get("suppliers", [])}
        saved_new_part = next((part for part in snapshot.get("parts", [])
                               if part.get("part_number") == analysis["new_part"]), {})
        current_codes = {order["supplier_code"] for order in snapshot.get("open_pos", [])
                         if order.get("part_number") == analysis["new_part"]}
        if saved_new_part.get("supplier_code"):
            current_codes.add(saved_new_part["supplier_code"])
        eligible_codes = snapshot.get("part_suppliers", {}).get(analysis["new_part"], [])
        restricted_codes = {row["supplier_code"] for row in snapshot.get("restrictions", [])
                            if row.get("part_number") == analysis["new_part"]}
        supplier_evidence = {
            "current": [suppliers[code] for code in sorted(current_codes) if code in suppliers],
            "alternatives": [{**supplier, "qualified": code in eligible_codes and code not in restricted_codes
                              and supplier["lead_time_days"] < analysis["horizon_weeks"] * 7,
                              "restricted": code in restricted_codes}
                             for code, supplier in suppliers.items() if code not in current_codes],
        }
    return {
        "ecr": {**record, "status": ecr["status"], "fields": {
            **fields, "old_part_number": old_part.get("part_number"), "new_part_number": new_part.get("part_number"),
        }},
        "resource_report": report if report and report["status"] == "submitted" else None,
        "analysis": analysis,
        "supplier_evidence": supplier_evidence,
        "decisions": list_decisions(db=db, ecr_id=ecr_id),
        "comments": [_comment_data(comment) for comment in comments],
        "precedents": similar_precedents(ecr_id, db=db),
    }


@router.get("/ecrs/{ecr_id}/precedents", summary="List similar past ECR decisions and outcomes")
def precedents(ecr_id: int, db: Db):
    _submitted(ecr_id, db)
    return similar_precedents(ecr_id, db=db)


@router.post("/ecrs/{ecr_id}/assistant", summary="Ask a grounded question about the current ECR analysis")
def assistant(ecr_id: int, payload: AssistantQuestion, db: Db):
    ecr = _submitted(ecr_id, db)
    revision = ecr["revision"]
    record = change_api.get_revision(ecr_id, revision, db=db)
    report = resource_api.get_report(ecr_id, revision, db=db)
    report = report if report and report["status"] == "submitted" else None
    analysis = _review_run(ecr_id, revision, report, db)
    return answer_question(payload.question, ecr={**record, "status": ecr["status"]}, analysis=analysis, resource_report=report)


@router.post("/extract-ecr", summary="Extract ECR draft fields from an engineering or supplier document")
def extract_ecr(payload: ExtractRequest, db: Db):
    return extract_ecr_from_document(payload.text, db=db)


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
