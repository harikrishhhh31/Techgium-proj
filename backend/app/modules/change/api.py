"""Public Change Management workflow, events, and HTTP routes."""

from typing import Annotated

from fastapi import APIRouter, Body, Depends, HTTPException
from fastapi.responses import FileResponse
from pathlib import Path
from sqlalchemy import inspect, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.db.session import get_db
from app.models.models import EngineeringChangeRequest
from app.modules.auth.api import get_current_user, require_role

from . import workflow
from .schemas import ECRFields, Status, StatusChange
from .workflow import (
    create_ecr,
    edit_ecr,
    get_ecr,
    get_revision,
    list_ecrs,
    pending_submissions,
    publish_impact_summary,
    publish_planner_decision,
    start_resource_review,
    update_ecr_status,
)

router = APIRouter(prefix="/change-control/ecrs", tags=["change-management"])
Db = Annotated[Session, Depends(get_db)]
Actor = Annotated[dict, Depends(get_current_user)]
requester_role = Depends(require_role("change_manager"))


def _legacy_ecrs(db: Session):
    return select(EngineeringChangeRequest).where(
        EngineeringChangeRequest.extracted_data["module_ecr_id"].as_integer().is_not(None)
    )


def _linked_legacy_ecr(db: Session, ecr_id: int):
    if inspect(db.connection()).has_table(EngineeringChangeRequest.__tablename__):
        return db.scalar(_legacy_ecrs(db).where(
            EngineeringChangeRequest.extracted_data["module_ecr_id"].as_integer() == ecr_id
        ))
    return None


def _attachment_paths(ecr: dict, legacy: EngineeringChangeRequest | None, revision_fields: dict) -> list[str]:
    paths = ecr.get("attachments") or []
    uploaded = (legacy.extracted_data or {}).get("justification_path") if legacy else None
    return list(dict.fromkeys([*paths, *([uploaded] if uploaded else []), *(revision_fields.get("attachments") or [])]))


@router.post(
    "",
    summary="Create an engineering change request draft",
    status_code=201,
    dependencies=[requester_role],
)
def create(payload: ECRFields, db: Db, actor: Actor):
    return create_ecr(payload.model_dump(mode="json"), db=db, actor=actor)


@router.get("", summary="List your engineering change requests", dependencies=[requester_role])
def list_requests(db: Db, actor: Actor):
    return list_ecrs(db=db, requester_subject=actor["sub"])


@router.get(
    "/resource-queue",
    summary="List submitted ECR revisions for Resource Planning",
    dependencies=[Depends(require_role("resource_manager"))],
)
def resource_queue(db: Db):
    review_starts = workflow.resource_review_starts(db=db)
    legacy_by_id = {}
    if inspect(db.connection()).has_table(EngineeringChangeRequest.__tablename__):
        legacy_by_id = {row.extracted_data["module_ecr_id"]: row for row in db.scalars(_legacy_ecrs(db))}
    return [
        {**fields,
         "description": fields.get("description") or (legacy.description if legacy else None),
         "resource_review_started_at": review_starts.get((ecr["id"], ecr["revision"])),
         "attachments": _attachment_paths(ecr, legacy, fields),
         "engineering_reply": next((entry["comment"] for entry in reversed(workflow.feedback_history(ecr["id"], db))
                                    if entry["revision"] == ecr["revision"] and entry["status"] == Status.SUBMITTED), None),
         **{key: ecr[key] for key in ("id", "status", "current_owner", "revision", "updated_at")}}
        for ecr in list_ecrs(db=db) if ecr["revision"]
        for fields in [get_revision(ecr["id"], ecr["revision"], db=db)["fields"]]
        for legacy in [legacy_by_id.get(ecr["id"])]
    ]


@router.get(
    "/{ecr_id}/revisions/{revision}/resource-view",
    summary="Read a submitted revision for Resource Planning",
    dependencies=[Depends(require_role("resource_manager"))],
)
def resource_revision(ecr_id: int, revision: int, db: Db):
    return review_revision(ecr_id, revision, db=db)


def review_revision(ecr_id: int, revision: int, *, db: Session):
    record = get_revision(ecr_id, revision, db=db)
    live = get_ecr(ecr_id, db=db)
    legacy = _linked_legacy_ecr(db, ecr_id)
    fields = record["fields"]
    current_fields = fields if revision == live["revision"] else get_revision(ecr_id, live["revision"], db=db)["fields"]
    return {**record, "fields": {**fields, "attachments": _attachment_paths(live, legacy, current_fields),
            "description": fields.get("description") or (legacy.description if legacy and revision == live["revision"] else None)}}


@router.get("/{ecr_id}", summary="Read your engineering change request", dependencies=[requester_role])
def read(ecr_id: int, db: Db, actor: Actor):
    return workflow.requester_ecr(ecr_id, db=db, actor=actor)


@router.get(
    "/{ecr_id}/attachments/{index}",
    summary="Download an ECR attachment",
    dependencies=[Depends(get_current_user)],
)
def attachment(ecr_id: int, index: int, db: Db):
    ecr = get_ecr(ecr_id, db=db)
    legacy = _linked_legacy_ecr(db, ecr_id)
    fields = get_revision(ecr_id, ecr["revision"], db=db)["fields"] if ecr["revision"] else {}
    attachments = _attachment_paths(ecr, legacy, fields)
    if index < 0 or index >= len(attachments):
        raise HTTPException(404, "Attachment not found")
    root = Path(settings.JUSTIFICATION_DIR).resolve()
    path = (root / attachments[index]).resolve()
    if root not in path.parents or not path.is_file():
        raise HTTPException(404, "Attachment not found")
    return FileResponse(path, media_type="application/pdf", filename=path.name)


@router.post("/{ecr_id}/revisions/{revision}/reply", summary="Resubmit a returned ECR with Engineering clarification",
             dependencies=[requester_role])
def reply(ecr_id: int, revision: int, db: Db, actor: Actor,
          answer: str = Body(embed=True, min_length=1, max_length=10000)):
    current = workflow.requester_ecr(ecr_id, db=db, actor=actor)
    if current["status"] != Status.RETURNED or not answer.strip():
        raise HTTPException(409, "A returned revision and a clarification are required")
    return update_ecr_status(ecr_id, Status.SUBMITTED, db=db, actor=actor,
                             expected_revision=revision, comment=answer.strip())


@router.put("/{ecr_id}", summary="Edit a draft or returned ECR", dependencies=[requester_role])
def edit(ecr_id: int, payload: ECRFields, db: Db, actor: Actor):
    return edit_ecr(ecr_id, payload.model_dump(mode="json"), db=db, actor=actor)


@router.post("/{ecr_id}/submit", summary="Submit the ECR as a new revision", dependencies=[requester_role])
def submit(ecr_id: int, db: Db, actor: Actor):
    return update_ecr_status(ecr_id, Status.SUBMITTED, db=db, actor=actor)


@router.patch("/{ecr_id}/status", summary="Submit an ECR or move it under review")
def set_status(ecr_id: int, payload: StatusChange, db: Db, actor: Actor):
    if payload.status not in {Status.SUBMITTED, Status.UNDER_REVIEW}:
        raise HTTPException(409, "Record review decisions through the Planner API")
    return update_ecr_status(ecr_id, payload.status, db=db, actor=actor, comment=payload.comment)


@router.get(
    "/{ecr_id}/revisions",
    summary="List the ECR's submitted revisions",
    dependencies=[requester_role],
)
def revisions(ecr_id: int, db: Db, actor: Actor):
    return workflow.list_revisions(ecr_id, db=db, actor=actor)


@router.get(
    "/{ecr_id}/feedback",
    summary="Read ECR status history and feedback",
    dependencies=[requester_role],
)
def feedback(ecr_id: int, db: Db, actor: Actor):
    return workflow.list_feedback(ecr_id, db=db, actor=actor)


@router.get(
    "/{ecr_id}/review",
    summary="Read the ECR's impact summary and planner decision",
    dependencies=[requester_role],
)
def review(ecr_id: int, db: Db, actor: Actor):
    return workflow.review_summary(ecr_id, db=db, actor=actor)
