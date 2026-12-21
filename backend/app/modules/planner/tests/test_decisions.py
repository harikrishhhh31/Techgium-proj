from datetime import datetime, timezone
from types import SimpleNamespace

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

PLANNER = {"sub": "planner-1", "roles": ["planner"]}
OWNER = {"sub": "owner-1", "roles": ["change_manager"]}
RUN = {
    "ecr_id": 7, "revision": 2, "run_id": 42,
    "new_shortage_quantity": 12.5, "new_shortage_probability": 0.25,
    "exposure": {"old_obsolete_quantity": 30},
    "scenarios": [{"id": "S1", "eligible": True}, {"id": "S2", "eligible": False}],
    "conflicts": [],
}


@pytest.fixture
def store(tmp_path, monkeypatch):
    from app.db.session import Base
    from app.modules.planner import api
    from app.modules.planner import brief

    monkeypatch.setenv("OPENAI_BASE_URL", "")
    engine = create_engine(f"sqlite:///{tmp_path / 'test.db'}")
    Base.metadata.create_all(engine)
    factory = sessionmaker(bind=engine)
    ecr = {"id": 7, "revision": 2, "requester_subject": OWNER["sub"], "status": "under_review"}
    changes = []
    published = []
    monkeypatch.setattr(api.change_api, "get_ecr", lambda ecr_id, **kwargs: dict(ecr))
    monkeypatch.setattr(api.change_api, "update_ecr_status",
                        lambda ecr_id, status, **kwargs: changes.append((ecr_id, status, kwargs["comment"])))
    monkeypatch.setattr(api.change_api, "publish_planner_decision",
                        lambda ecr_id, revision, result, **kwargs: published.append(result))
    monkeypatch.setattr(api.analysis_api, "get_latest_run", lambda *args, **kwargs: RUN)
    with factory() as db:
        yield SimpleNamespace(api=api, db=db, factory=factory, changes=changes, published=published, brief=brief, ecr=ecr)
    engine.dispose()


@pytest.mark.parametrize("decision,scenario,conditions,status", [
    ("approve", "S1", [], "approved"),
    ("approve_with_conditions", "S1", ["Verify fit", "Notify QA"], "approved_with_conditions"),
    ("hold", None, [], "held"),
    ("return", None, [], "returned"),
    ("reject", None, [], "rejected"),
])
def test_decision_types_and_conditions(store, decision, scenario, conditions, status):
    data = store.api.DecisionInput(
        decision=decision, reason="Reason from review", selected_scenario=scenario, conditions=conditions,
    )
    result = store.api.record_decision(7, data, db=store.db, actor=PLANNER)
    assert result["conditions"] == conditions
    assert result["brief_verified"] is True
    assert result["brief_source"] == "template"
    assert store.changes == [(7, status, "Reason from review")]
    assert store.published == [result]
    assert store.api.list_decisions(db=store.db)[0]["analysis_run_id"] == RUN["run_id"]


def test_inbox_includes_completed_reviews_and_excludes_resource_returns(store, monkeypatch):
    statuses = ["submitted", "under_review", "held", "approved", "approved_with_conditions", "rejected", "returned", "returned"]
    rows = [{"id": index, "revision": 2, "requester": "Engineering", "status": status}
            for index, status in enumerate(statuses, start=1)]
    monkeypatch.setattr(store.api.change_api, "list_ecrs", lambda **kwargs: rows)
    monkeypatch.setattr(store.api.change_api, "get_revision", lambda *args, **kwargs: {
        "fields": {"title": "Replace part", "proposed_effective_date": "2027-01-01"},
    })
    store.db.add_all([store.api.Decision(ecr_id=ecr_id, revision=revision, decision="return", reason="Clarify",
                                       planner=PLANNER["sub"], created_at=datetime.now(timezone.utc))
                      for ecr_id, revision in [(7, 2), (8, 1)]])
    store.db.commit()

    assert [item["ecr_id"] for item in store.api.inbox(store.db)] == list(range(1, 8))


@pytest.mark.parametrize("decision", ["approve", "approve_with_conditions", "hold", "return", "reject"])
def test_reason_required(store, decision):
    with pytest.raises(ValidationError):
        store.api.DecisionInput(decision=decision, reason="   ")


def test_scenario_and_conditions_required(store):
    with pytest.raises(ValidationError, match="selected scenario"):
        store.api.DecisionInput(decision="approve", reason="Reason")
    with pytest.raises(ValidationError, match="at least one condition"):
        store.api.DecisionInput(decision="approve_with_conditions", reason="Reason", selected_scenario="S1")
    data = store.api.DecisionInput(decision="approve", reason="Reason", selected_scenario="S2")
    with pytest.raises(HTTPException) as exc:
        store.api.record_decision(7, data, db=store.db, actor=PLANNER)
    assert exc.value.status_code == 422


def test_self_approval_is_blocked(store):
    store.ecr["requester_subject"] = PLANNER["sub"]
    data = store.api.DecisionInput(decision="approve", reason="Reason", selected_scenario="S1")
    with pytest.raises(HTTPException) as exc:
        store.api.record_decision(7, data, db=store.db, actor=PLANNER)
    assert exc.value.status_code == 403
    assert store.changes == []


def test_number_consistency_and_llm_fallback(store, monkeypatch):
    brief = store.brief
    off = brief.BriefSettings(openai_base_url=None)
    assert brief.generate_brief(RUN, off)["source"] == "template"
    assert brief.verify_numbers("Projected shortage is 12.50 units.", RUN)
    assert not brief.verify_numbers("Projected shortage is 999 units.", RUN)
    assert not brief.verify_numbers("Projected shortage is 999 units.", {**RUN, "snapshot_id": "aa999bb"})
    local = brief.BriefSettings(openai_base_url="http://127.0.0.1:11434/v1")
    monkeypatch.setattr(brief, "_llm_prose", lambda *args: "Shortage is 999 units.")
    fallback = brief.generate_brief(RUN, local)
    assert fallback["source"] == "template_fallback"
    assert "999" not in fallback["text"]
    monkeypatch.setattr(brief, "_llm_prose", lambda *args: (
        "{OLD_PART_OBSOLETE_QUANTITY} {PROJECTED_NEW_PART_SHORTAGE} {NEW_PART_SHORTAGE_PROBABILITY}"
    ))
    generated = brief.generate_brief(RUN, local)
    assert generated["source"] == "llm"
    assert generated["verified"]
    assert generated["text"].startswith("Projected obsolete old stock")


@pytest.mark.parametrize("role", ["change_manager", "resource_manager"])
def test_non_planner_can_read_but_cannot_write(store, role):
    from app.db.session import get_db
    from app.modules.auth.api import get_current_user

    app = FastAPI()
    app.include_router(store.api.router)

    def get_test_db():
        with store.factory() as db:
            yield db

    app.dependency_overrides[get_db] = get_test_db
    app.dependency_overrides[get_current_user] = lambda: {"sub": "reader", "roles": [role]}
    with TestClient(app) as client:
        assert client.get("/planner/decisions").status_code == 200
        assert client.post("/planner/ecrs/7/decisions", json={"decision": "hold", "reason": "Reason"}).status_code == 403
