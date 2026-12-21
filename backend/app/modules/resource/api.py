"""Resource Planning public reads, ingestion, and report routes."""

from typing import Annotated, Callable, Literal

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.modules.audit.api import log_event, query_audit_log
from app.modules.auth.api import get_current_user, require_app_access, require_role

from .assessment import build_assessment
from .data import (
    MAX_UPLOAD_BYTES,
    TEMPLATES,
    dataset_counts,
    get_bom,
    get_constraints,
    get_inventory,
    get_part,
    get_snapshot,
    ingest_csv,
    list_dataset,
    list_open_pos,
    list_restrictions,
    list_suppliers,
    preview_csv,
    save_constraint,
    save_restriction,
)
from .reports import check_readiness, get_report, list_reports, mark_ready_for_analysis, save_report, submit_report
from .schemas import ConstraintInput, ReadinessInput, ReportDraftInput, ReportSubmission, RestrictionInput

router = APIRouter(prefix="/resource-planning", tags=["resource-planning"],
                   dependencies=[Depends(require_app_access)])
Db = Annotated[Session, Depends(get_db)]
Actor = Annotated[dict, Depends(get_current_user)]
resource_writer = Depends(require_role("resource_manager"))
ColumnMapping = Annotated[str | None, Form(description="JSON object mapping required fields to CSV column names")]
UploadType = Literal["part-master", "bom", "inventory", "po", "demand", "supplier", "price", "planned-builds"]


def assessment_reader():
    """The application supplies the Change and Analysis read APIs."""
    raise RuntimeError("Assessment reader is not configured")


AssessmentReader = Annotated[Callable[..., dict], Depends(assessment_reader)]


def require_dataset_reader(actor: Actor):
    if not {"change_manager", "resource_manager"}.intersection(actor["roles"]):
        raise HTTPException(403, "Role required")


dataset_reader = Depends(require_dataset_reader)


@router.get("/templates", summary="List required CSV columns by upload type")
def templates():
    return {kind: list(spec.model_fields) for kind, (spec, _, _) in TEMPLATES.items()}


@router.post(
    "/uploads/{kind}",
    summary="Validate and import a Resource Planning CSV",
    status_code=201,
    dependencies=[resource_writer],
)
def upload_csv(kind: UploadType, file: Annotated[UploadFile, File()], db: Db, actor: Actor,
                 mapping: ColumnMapping = None):
    source = file.filename or ""
    try:
        return ingest_csv(kind, file.file.read(MAX_UPLOAD_BYTES + 1), source, actor["sub"], db=db, mapping=mapping)
    except HTTPException as exc:
        log_event(actor["sub"], "resource.upload_failed", f"resource:{kind}",
                  {"source_name": source[:255], "status_code": exc.status_code}, db=db)
        db.commit()
        raise


@router.post("/uploads/{kind}/validate", summary="Preview and validate CSV without importing", dependencies=[resource_writer])
def validate_csv(kind: UploadType, file: Annotated[UploadFile, File()], db: Db, actor: Actor,
                 mapping: ColumnMapping = None):
    return preview_csv(kind, file.file.read(MAX_UPLOAD_BYTES + 1), file.filename or "", actor["sub"], db=db, mapping=mapping)


@router.get("/datasets", summary="Read counts for uploaded planning datasets", dependencies=[dataset_reader])
def dataset_summary(db: Db):
    return dataset_counts(db=db)


@router.get("/datasets/{kind}", summary="Read uploaded rows for a planning dataset", dependencies=[dataset_reader])
def dataset(kind: UploadType, db: Db):
    return list_dataset(kind, db=db)


@router.get("/activity", summary="Read Resource Planning audit history", dependencies=[resource_writer])
def activity(db: Db):
    return [event for event in query_audit_log(limit=500, db=db)
            if event["action"].startswith(("resource.", "ecr.", "analysis.", "planner."))]


@router.get("/reports", summary="List Resource reports across submitted ECR revisions", dependencies=[resource_writer])
def reports(db: Db, read_context: AssessmentReader):
    reports = []
    for report in list_reports(db=db):
        if not report.get("ecr_overview"):
            try:
                context = read_context(report["ecr_id"], report["revision"], db=db, use_latest=False)
            except HTTPException as exc:
                if exc.status_code != 404:
                    raise
                continue
            report["ecr_overview"] = context["ecr"]
        reports.append(report)
    return reports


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


@router.get("/constraints/manage", summary="Read active and inactive constraints", dependencies=[resource_writer])
def managed_constraints(db: Db):
    return get_constraints(db=db, include_inactive=True)


@router.get("/supplier-restrictions", summary="List supplier and material restrictions")
def restrictions(db: Db):
    return list_restrictions(db=db)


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


@router.get("/ecrs/{ecr_id}/revisions/{revision}/assessment",
            summary="Read evidence for the Resource assessment")
def read_assessment(ecr_id: int, revision: int, db: Db, actor: Actor, read_context: AssessmentReader):
    report = get_report(ecr_id, revision, db=db)
    roles = actor["roles"]
    if "resource_manager" not in roles and not ("planner" in roles and report and report["status"] == "submitted"):
        raise HTTPException(404, "Resource assessment not found")
    if report and report["status"] == "submitted":
        reference = report.get("analysis_reference") or {}
        context = read_context(ecr_id, revision, db=db, run_id=reference.get("run_id"), use_latest=False)
        context["ecr"] = report.get("ecr_overview") or context["ecr"]
        context["currency"] = report.get("report_metadata", {}).get("currency")
        return context
    context = read_context(ecr_id, revision, db=db)
    if report and report.get("report_metadata", {}).get("currency"):
        context["currency"] = report["report_metadata"]["currency"]
    return context


@router.put(
    "/ecrs/{ecr_id}/revisions/{revision}/report",
    summary="Save a draft Resource report",
    dependencies=[resource_writer],
)
def draft_report(ecr_id: int, revision: int, payload: ReportDraftInput, db: Db, actor: Actor, read_context: AssessmentReader):
    context = read_context(ecr_id, revision, db=db)
    return save_report(ecr_id, revision, payload.model_dump(exclude={"version"}, exclude_unset=True), actor["sub"],
                       db=db, expected_version=payload.version, context=context)


@router.post(
    "/ecrs/{ecr_id}/revisions/{revision}/report/submit",
    summary="Submit the Resource report for review",
    dependencies=[resource_writer],
)
def submit_resource_report(ecr_id: int, revision: int, db: Db, actor: Actor, read_context: AssessmentReader,
                           payload: ReportSubmission | None = None):
    context = read_context(ecr_id, revision, db=db, run_id=payload.run_id if payload else None)
    if context["ecr"]["status"] == "returned":
        raise HTTPException(409, "Awaiting an Engineering revision")
    return submit_report(ecr_id, revision, actor["sub"], db=db,
                         expected_version=payload.version if payload else None, context=context)


@router.post(
    "/ecrs/{ecr_id}/revisions/{revision}/ready",
    summary="Mark the ECR revision ready for analysis",
    dependencies=[resource_writer],
)
def ready(ecr_id: int, revision: int, payload: ReadinessInput, db: Db, actor: Actor, read_context: AssessmentReader):
    fields = read_context(ecr_id, revision, db=db, use_latest=False)["ecr"]
    if (fields["old_part_id"], fields["new_part_id"]) != (payload.old_part_id, payload.new_part_id):
        raise HTTPException(422, "Parts must match the submitted ECR revision")
    return mark_ready_for_analysis(
        ecr_id, revision, payload.old_part_id, payload.new_part_id, actor["sub"], db=db,
    )


@router.get("/readiness", summary="Check mandatory data for both parts", dependencies=[resource_writer])
def readiness(old_part_id: int, new_part_id: int, db: Db):
    return check_readiness(old_part_id, new_part_id, db=db)
