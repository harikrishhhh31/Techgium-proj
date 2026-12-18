from datetime import date, timedelta
from itertools import product
from types import SimpleNamespace

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.modules.change.schemas import Status

REQUESTER = {"sub": "requester", "roles": ["change_manager"]}
PLANNER = {"sub": "reviewer", "roles": ["planner"]}
ALLOWED = {
    (Status.DRAFT, Status.SUBMITTED),
    (Status.SUBMITTED, Status.UNDER_REVIEW),
    (Status.UNDER_REVIEW, Status.APPROVED),
    (Status.UNDER_REVIEW, Status.APPROVED_WITH_CONDITIONS),
    (Status.UNDER_REVIEW, Status.HELD),
    (Status.UNDER_REVIEW, Status.RETURNED),
    (Status.UNDER_REVIEW, Status.REJECTED),
    (Status.HELD, Status.UNDER_REVIEW),
    (Status.RETURNED, Status.SUBMITTED),
}


@pytest.fixture
def store(tmp_path):
    from app.db.session import Base
    from app.models.models import Part
    from app.modules.audit import api as audit
    from app.modules.change import api
    from app.modules.change.models import ECR

    engine = create_engine(f"sqlite:///{tmp_path / 'test.db'}")
    Base.metadata.create_all(engine)
    factory = sessionmaker(bind=engine)
    with factory.begin() as db:
        db.add_all([Part(id=1, part_number="OLD", name="Old"), Part(id=2, part_number="NEW", name="New")])
    with factory() as db:
        yield SimpleNamespace(api=api, audit=audit, db=db, factory=factory, model=ECR)
    engine.dispose()


@pytest.fixture
def payload():
    return {
        "title": "Replace the motor", "reason": "Reduce failures", "change_type": "replacement",
        "old_part_id": 1, "new_part_id": 2,
        "proposed_effective_date": (date.today() + timedelta(days=30)).isoformat(),
        "requester": "Requester", "priority": "high",
    }


@pytest.mark.parametrize("before,after", list(product(Status, repeat=2)))
def test_transition_matrix(store, payload, before, after):
    db, api = store.db, store.api
    request = api.create_ecr(payload, db=db, actor=REQUESTER)
    ecr = db.get(store.model, request["id"])
    ecr.status = before
    db.commit()

    def change():
        actor = REQUESTER if after == Status.SUBMITTED else PLANNER
        return api.update_ecr_status(ecr.id, after, db=db, actor=actor)

    if (before, after) in ALLOWED:
        assert change()["status"] == after
    else:
        with pytest.raises(HTTPException) as err:
            change()
        assert err.value.status_code == 409
        assert ecr.status == before


def test_required_fields_and_part_validation(store, payload):
    with pytest.raises(HTTPException) as err:
        store.api.create_ecr({"title": "Only a title"}, db=store.db, actor=REQUESTER)
    assert {item["field"] for item in err.value.detail["errors"]} == set(payload) - {"title"}
    with pytest.raises(HTTPException) as err:
        store.api.create_ecr(
            {**payload, "old_part_id": 999, "new_part_id": 999, "proposed_effective_date": "2000-01-01"},
            db=store.db, actor=REQUESTER,
        )
    assert {item["field"] for item in err.value.detail["errors"]} == {
        "old_part_id", "new_part_id", "proposed_effective_date",
    }
    assert any("differ" in item["message"] for item in err.value.detail["errors"])


def test_submit_rechecks_constraints_and_returns_blackout_warning(store, payload):
    from app.modules.resource import api as resource
    from app.modules.resource.schemas import ConstraintInput

    db, api = store.db, store.api
    ecr_id = api.create_ecr(payload, db=db, actor=REQUESTER)["id"]
    effective = payload["proposed_effective_date"]
    resource.save_constraint(ConstraintInput(name="Validation", constraint_type="min_validation_days", value="31"),
                             "resource", db=db)
    resource.save_constraint(ConstraintInput(name="Blackout", constraint_type="blackout_window",
                                             value=f"{effective}:{effective}"), "resource", db=db)
    with pytest.raises(HTTPException) as err:
        api.update_ecr_status(ecr_id, Status.SUBMITTED, db=db, actor=REQUESTER)
    assert err.value.detail["errors"][0]["field"] == "proposed_effective_date"
    assert "31 days" in err.value.detail["errors"][0]["message"]
    assert err.value.detail["warnings"]
    assert api.get_ecr(ecr_id, db=db)["status"] == "draft"
    assert api.pending_submissions(db=db) == []
    resource.save_constraint(ConstraintInput(name="Validation", constraint_type="min_validation_days", value="30"),
                             "resource", db=db)
    submitted = api.update_ecr_status(ecr_id, Status.SUBMITTED, db=db, actor=REQUESTER)
    assert submitted["status"] == Status.SUBMITTED
    assert len(submitted["warnings"]) == 1


def test_revision_history_and_audit(store, payload):
    db, api = store.db, store.api
    ecr_id = api.create_ecr(payload, db=db, actor=REQUESTER)["id"]
    api.update_ecr_status(ecr_id, Status.SUBMITTED, db=db, actor=REQUESTER)
    api.update_ecr_status(ecr_id, Status.UNDER_REVIEW, db=db, actor=PLANNER)
    api.update_ecr_status(ecr_id, Status.RETURNED, db=db, actor=PLANNER, comment="Explain the replacement")
    with pytest.raises(HTTPException) as err:
        api.edit_ecr(ecr_id, payload, db=db, actor={**REQUESTER, "sub": "another-user"})
    assert err.value.status_code == 403
    api.edit_ecr(ecr_id, {**payload, "reason": "Updated reason"}, db=db, actor=REQUESTER)
    api.update_ecr_status(ecr_id, Status.SUBMITTED, db=db, actor=REQUESTER)
    events = api.pending_submissions(db=db)
    assert [(event["revision"], event["fields"]["reason"]) for event in events] == [
        (1, payload["reason"]), (2, "Updated reason"),
    ]
    first_fields = api.get_revision(ecr_id, 1, db=db)["fields"]
    assert {key: first_fields[key] for key in payload} == payload
    api.publish_impact_summary(ecr_id, 1, {"obsolete_units": 3}, db=db)
    db.commit()
    assert [event["revision"] for event in api.pending_submissions(db=db)] == [2]
    assert [event["action"] for event in reversed(store.audit.query_audit_log(db=db))] == [
        "ecr.created", "ecr.submitted", "ecr.status_changed", "ecr.status_changed", "ecr.edited", "ecr.submitted",
    ]


def test_only_change_manager_can_create(store, payload):
    from app.db.session import get_db
    from app.modules.auth.api import get_current_user

    app = FastAPI()
    app.include_router(store.api.router)

    def get_test_db():
        with store.factory() as db:
            yield db

    app.dependency_overrides[get_db] = get_test_db
    app.dependency_overrides[get_current_user] = lambda: PLANNER
    with TestClient(app) as client:
        assert client.post("/change-control/ecrs", json=payload).status_code == 403
        app.dependency_overrides[get_current_user] = lambda: REQUESTER
        assert client.post("/change-control/ecrs", json=payload).status_code == 201
