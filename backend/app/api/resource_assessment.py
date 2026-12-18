"""Compose Resource reports with Change revisions and verified Analysis evidence."""

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.core.config import settings
from app.modules.analysis import api as analysis
from app.modules.change import api as change
from app.modules.resource import api as resource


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
