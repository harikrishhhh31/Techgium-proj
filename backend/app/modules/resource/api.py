"""Resource Planning public reads, ingestion, and report routes."""

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.modules.auth.api import get_current_user, require_app_access, require_role

from .data import (
    MAX_UPLOAD_BYTES,
    TEMPLATES,
    get_bom,
    get_constraints,
    get_inventory,
    get_part,
    get_snapshot,
    ingest_csv,
    list_open_pos,
    list_suppliers,
    save_constraint,
    save_restriction,
)
from .reports import get_report, mark_ready_for_analysis, save_report, submit_report
from .schemas import ConstraintInput, ReadinessInput, ReportInput, RestrictionInput

router = APIRouter(prefix="/resource-planning", tags=["resource-planning"],
                   dependencies=[Depends(require_app_access)])
Db = Annotated[Session, Depends(get_db)]
Actor = Annotated[dict, Depends(get_current_user)]
resource_writer = Depends(require_role("resource_manager"))
UploadType = Literal["bom", "inventory", "po", "demand", "supplier", "price"]


@router.get("/templates", summary="List required CSV columns by upload type")
def templates():
    return {kind: list(spec.model_fields) for kind, (spec, _, _) in TEMPLATES.items()}


@router.post(
    "/uploads/{kind}",
    summary="Validate and import a Resource Planning CSV",
    status_code=201,
    dependencies=[resource_writer],
)
def upload_csv(kind: UploadType, file: Annotated[UploadFile, File()], db: Db, actor: Actor):
    return ingest_csv(kind, file.file.read(MAX_UPLOAD_BYTES + 1), file.filename or "", actor["sub"], db=db)


@router.get("/stock/{part_id}", summary="Read stock balances and locations for a part")
def stock(part_id: int, db: Db):
    return get_inventory(part_id, db=db)


@router.get("/open-purchase-orders", summary="List open purchase orders and schedule lines")
def open_pos(db: Db):
    return list_open_pos(db=db)


@router.get("/supplier-lead-times", summary="List supplier lead times and on-time rates")
def supplier_lead_times(db: Db):
    return list_suppliers(db=db)


@router.get("/constraints", summary="List applicable planning constraints")
def constraints(db: Db):
    return get_constraints(db=db)


@router.put("/constraints", summary="Create or update a planning constraint", dependencies=[resource_writer])
def update_constraint(payload: ConstraintInput, db: Db, actor: Actor):
    return save_constraint(payload, actor["sub"], db=db)


@router.put(
    "/supplier-restrictions",
    summary="Create or update a supplier restriction for a part",
    dependencies=[resource_writer],
)
def update_restriction(payload: RestrictionInput, db: Db, actor: Actor):
    return save_restriction(payload, actor["sub"], db=db)


@router.get(
    "/ecrs/{ecr_id}/revisions/{revision}/report",
    summary="Read the Resource report for an ECR revision",
)
def read_report(ecr_id: int, revision: int, db: Db, actor: Actor):
    report = get_report(ecr_id, revision, db=db)
    if report is None or (report["status"] == "draft" and "resource_manager" not in actor["roles"]):
        raise HTTPException(404, "Resource report not found")
    return report


@router.put(
    "/ecrs/{ecr_id}/revisions/{revision}/report",
    summary="Save a draft Resource report",
    dependencies=[resource_writer],
)
def draft_report(ecr_id: int, revision: int, payload: ReportInput, db: Db, actor: Actor):
    return save_report(ecr_id, revision, payload.model_dump(), actor["sub"], db=db)


@router.post(
    "/ecrs/{ecr_id}/revisions/{revision}/report/submit",
    summary="Submit the Resource report for review",
    dependencies=[resource_writer],
)
def submit_resource_report(ecr_id: int, revision: int, db: Db, actor: Actor):
    return submit_report(ecr_id, revision, actor["sub"], db=db)


@router.post(
    "/ecrs/{ecr_id}/revisions/{revision}/ready",
    summary="Mark the ECR revision ready for analysis",
    dependencies=[resource_writer],
)
def ready(ecr_id: int, revision: int, payload: ReadinessInput, db: Db, actor: Actor):
    return mark_ready_for_analysis(
        ecr_id, revision, payload.old_part_id, payload.new_part_id, actor["sub"], db=db,
    )
