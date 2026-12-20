import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

import seed_resource_demo as demo
from app.db.initialize import initialize_database
from app.api.resource_assessment import assessment_context, prepare, return_query, start_review
from app.api.seed_resource_assessments import AUTHOR
from app.modules.change import api as change
from app.modules.planner import api as planner
from fastapi import HTTPException
from app.modules.auth.models import AuthUser
from app.modules.auth.seed_local import DEFAULT_DEMO_ACCOUNTS
from app.modules.resource import api as resource


def test_demo_rejects_non_development(monkeypatch):
    monkeypatch.setattr(demo.settings, "ENV", "production")
    monkeypatch.setattr(demo, "initialize_database", lambda: pytest.fail("Database touched"))
    with pytest.raises(RuntimeError, match="development"):
        demo.main()


def test_demo_is_repeatable(tmp_path, monkeypatch):
    engine = create_engine(f"sqlite:///{tmp_path / 'demo.db'}")
    sessions = sessionmaker(engine)
    monkeypatch.setattr(demo.settings, "ENV", "development")
    monkeypatch.setattr(demo, "initialize_database", lambda: initialize_database(engine))
    monkeypatch.setattr(demo, "SessionLocal", sessions)
    runs = []
    try:
        for _ in range(2):
            demo.main()
            with sessions() as db:
                users = {row.email: row.role for row in db.scalars(select(AuthUser))}
                assert users == DEFAULT_DEMO_ACCOUNTS
                reports = resource.list_reports(db=db)
                assert len(reports) == 5
                # Both early PO lines contribute 50 + 25 units in cases 1, 4 and 5.
                expected = [(275, 0), (-76, 76), (0, 0), (205, 0), (220, 0)]
                for row, (balance, shortage) in zip(sorted(reports, key=lambda r: r["ecr_id"]), expected):
                    evidence = assessment_context(row["ecr_id"], row["revision"], db=db,
                                                  run_id=row["analysis_reference"]["run_id"])
                    cutover = next(point for point in evidence["dated_balances"]
                                   if point["date"] == evidence["ecr"]["proposed_effective_date"])
                    assert (cutover["new_balance"], cutover["new_shortage"]) == (balance, shortage)
                runs.append({(row["ecr_id"], row["revision"], row["analysis_reference"]["run_id"])
                             for row in reports})
        assert len(runs[0]) == 5
        assert runs[0] == runs[1]
        with sessions() as db:
            actor = {"sub": "res@dev.com", "roles": ["resource_manager"]}
            for report in resource.list_reports(db=db):
                args = report["ecr_id"], report["revision"], db, actor
                prepared = prepare(*args)
                assert prepare(*args)["version"] == prepared["version"]
                if report["status"] == "submitted":
                    assert prepared == report
                else:
                    assert prepared["generated_fields"]["summary"]
                    assert prepared["summary"] == report["summary"]
            draft = next(row for row in resource.list_reports(db=db) if row["status"] == "draft")
            eid, revision = draft["ecr_id"], draft["revision"]
            pending = next(row for row in change.resource_queue(db) if row["id"] == eid)
            assert pending["resource_review_started_at"] is None
            with pytest.raises(HTTPException) as forbidden:
                start_review(eid, revision, db, AUTHOR)
            assert forbidden.value.status_code == 403
            started = start_review(eid, revision, db, actor)
            assert start_review(eid, revision, db, actor) == started
            with sessions() as other_db:
                item = next(row for row in change.resource_queue(other_db) if row["id"] == eid)
                assert item["resource_review_started_at"] == started["resource_review_started_at"]
            result = return_query(eid, revision, db, actor, "Can the effective date move?")
            assert result["status"] == "returned"
            with pytest.raises(HTTPException) as repeated:
                return_query(eid, revision, db, actor, "Repeated query")
            assert repeated.value.status_code == 409
            resubmitted = change.reply(eid, revision, db, AUTHOR, "The proposed date is fixed.")
            assert resubmitted["revision"] == revision + 1
            revised_item = next(row for row in change.resource_queue(db) if row["id"] == eid)
            assert revised_item["engineering_reply"] == "The proposed date is fixed."
            assert revised_item["resource_review_started_at"] is None
            with pytest.raises(HTTPException) as superseded:
                start_review(eid, revision, db, actor)
            assert superseded.value.status_code == 409
            db.rollback()
            revised = prepare(eid, revision + 1, db, actor)
            assert revised["generated_fields"]["summary"]
            assert planner.review(eid, db)["resource_report"] is None
            run_id = revised["analysis_reference"]["run_id"]
            context = assessment_context(eid, revision + 1, db=db, run_id=run_id)
            finalized = resource.submit_report(eid, revision + 1, actor["sub"], db=db,
                                               expected_version=revised["version"], context=context)
            assert planner.review(eid, db)["resource_report"] == finalized
            assert prepare(eid, revision + 1, db, actor) == finalized
    finally:
        engine.dispose()
