import os
import sqlite3
import subprocess
import sys
from pathlib import Path

from sqlalchemy import create_engine, inspect, text

from app.db.initialize import initialize_database
from app.db.session import Base
import app.main  # Registers models for the schema comparison.


def test_sql_schema_matches_orm_and_preserves_existing_data(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    sql_engine = create_engine("sqlite:///from-sql.db")
    orm_engine = create_engine("sqlite://")
    try:
        Base.metadata.create_all(orm_engine)
        initialize_database(sql_engine)
        actual, expected = inspect(sql_engine), inspect(orm_engine)
        assert actual.get_table_names() == expected.get_table_names()
        for table in expected.get_table_names():
            actual_columns = [{**column, "type": str(column["type"])} for column in actual.get_columns(table)]
            expected_columns = [{**column, "type": str(column["type"])} for column in expected.get_columns(table)]
            assert actual_columns == expected_columns, table
            assert actual.get_pk_constraint(table) == expected.get_pk_constraint(table), table
            assert actual.get_foreign_keys(table) == expected.get_foreign_keys(table), table
            assert actual.get_unique_constraints(table) == expected.get_unique_constraints(table), table
            assert actual.get_indexes(table) == expected.get_indexes(table), table

        with sql_engine.begin() as connection:
            connection.execute(text("INSERT INTO parts (part_number, name) VALUES ('PART-1', 'Bracket')"))
        initialize_database(sql_engine)
        with sql_engine.connect() as connection:
            assert connection.execute(text("SELECT part_number, name FROM parts")).one() == ("PART-1", "Bracket")
    finally:
        sql_engine.dispose()
        orm_engine.dispose()


def test_manual_setup_and_startup_from_another_directory(tmp_path):
    backend = Path(__file__).resolve().parents[1]
    for args, filename in (
        (["-m", "app.db.initialize"], "manual.db"),
        (["-c", "import app.main"], "startup.db"),
    ):
        subprocess.run(
            [sys.executable, *args], cwd=tmp_path, check=True,
            env={**os.environ, "PYTHONPATH": str(backend), "DATABASE_URL": f"sqlite:///{filename}"},
        )
        with sqlite3.connect(tmp_path / filename) as connection:
            tables = connection.execute("SELECT name FROM sqlite_master WHERE type = 'table'")
            assert {name for (name,) in tables} == set(Base.metadata.tables)
