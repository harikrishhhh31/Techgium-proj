import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

import seed_resource_demo as demo
from app.db.initialize import initialize_database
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
                runs.append({(row["ecr_id"], row["revision"], row["analysis_reference"]["run_id"])
                             for row in reports})
        assert len(runs[0]) == 5
        assert runs[0] == runs[1]
    finally:
        engine.dispose()
