import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

import seed_resource_demo as demo
from app.db.initialize import initialize_database
from app.api.resource_assessment import assessment_context, prepare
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
            actor = {"sub": "res@dev.com"}
            for report in resource.list_reports(db=db):
                args = report["ecr_id"], report["revision"], db, actor
                prepared = prepare(*args)
                assert prepare(*args)["version"] == prepared["version"]
                if report["status"] == "submitted":
                    assert prepared == report
                else:
                    assert prepared["generated_fields"]["summary"]
                    assert prepared["summary"] == report["summary"]
    finally:
        engine.dispose()
