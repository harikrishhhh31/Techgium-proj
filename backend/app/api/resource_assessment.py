"""Compose Resource reports with Change revisions and verified Analysis evidence."""

from fastapi import APIRouter, Body, HTTPException
from sqlalchemy.orm import Session

from app.core.config import settings
from app.modules.analysis import api as analysis
from app.modules.change import api as change
from app.modules.resource import api as resource

router = APIRouter(prefix="/resource-planning", tags=["resource-planning"],
                   dependencies=[resource.resource_writer])


@router.post("/ecrs/{ecr_id}/revisions/{revision}/start-review", summary="Start Resource review of an ECR revision")
def start_review(ecr_id: int, revision: int, db: resource.Db, actor: resource.Actor):
    return {"resource_review_started_at": change.start_resource_review(ecr_id, revision, db=db, actor=actor)}


@router.post("/ecrs/{ecr_id}/revisions/{revision}/query", summary="Return a revision with a question for Engineering")
def return_query(ecr_id: int, revision: int, db: resource.Db, actor: resource.Actor,
                 question: str = Body(embed=True, min_length=1, max_length=10000)):
    report = resource.get_report(ecr_id, revision, db=db)
    if report and report["status"] == "submitted":
        raise HTTPException(409, "This assessment has already been sent to Planner")
    return change.update_ecr_status(ecr_id, change.Status.RETURNED, db=db,
                                    actor={"sub": actor["sub"], "roles": ["resource_manager"]},
                                    comment=question.strip(), expected_revision=revision)


@router.post("/ecrs/{ecr_id}/revisions/{revision}/prepare", summary="Prepare a Resource assessment from verified planning data")
def prepare(ecr_id: int, revision: int, db: resource.Db, actor: resource.Actor):
    report = resource.get_report(ecr_id, revision, db=db)
    if change.get_ecr(ecr_id, db=db)["status"] == change.Status.RETURNED:
        return report
    if report and report["status"] == "submitted":
        return report
    fields = change.get_revision(ecr_id, revision, db=db)["fields"]
    old, new = fields["old_part_id"], fields["new_part_id"]
    if not resource.check_readiness(old, new, db=db)["can_mark_ready"]:
        return report
    if not report or not report["ready_for_analysis"]:
        report = resource.mark_ready_for_analysis(ecr_id, revision, old, new, actor["sub"], db=db)
    run = analysis.run_impact_analysis(ecr_id, revision, db=db, actor=actor["sub"])
    if (report.get("analysis_reference") or {}).get("run_id") == run["run_id"] and report.get("generated_fields"):
        return report
    context = assessment_context(ecr_id, revision, db=db, run_id=run["run_id"])
    points = context["dated_balances"]
    shortage = next((point for point in points if point["new_shortage"]), None)
    finding = (f'{shortage["new_shortage"]:g} units uncovered on {shortage["date"]}.' if shortage
               else "Recorded demand is covered within the projection.")
    generated = {
        "stock_exposure": f'{points[-1]["old_balance"]:g} old units projected at the end of the horizon.',
        "shortage_risk": finding,
        "lead_time_check": f'{len(context["suppliers"])} linked suppliers. Review receipt dates before commitment.',
        "summary": finding,
    }
    previous = report.get("generated_fields", {})
    updates = {key: value for key, value in generated.items()
               if not report.get(key) or report[key] == previous.get(key)}
    return resource.save_report(ecr_id, revision, {**updates, "generated_fields": generated},
                                actor["sub"], db=db, expected_version=report["version"], context=context)


def assessment_context(ecr_id: int, revision: int, *, db: Session,
                       run_id: int | None = None, use_latest: bool = True) -> dict:
    record = change.get_revision(ecr_id, revision, db=db)
    ecr = change.get_ecr(ecr_id, db=db)
    run = (analysis.get_verified_numbers(run_id, db=db) if run_id is not None else
           analysis.get_latest_run(ecr_id, revision, db=db) if use_latest else None)
    if run is not None and (run["ecr_id"], run["revision"]) != (ecr_id, revision):
        raise HTTPException(422, "Analysis run belongs to a different ECR revision")
    snapshot = (analysis.get_resource_snapshot(run["run_id"], db=db) if run else
                resource.get_snapshot(db=db) if use_latest else {})
    return resource.build_assessment(record, ecr, run, snapshot, settings.PLANNING_CURRENCY)
