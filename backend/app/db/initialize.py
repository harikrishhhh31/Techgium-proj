"""Initialize the configured SQLite database from the application schema."""

from pathlib import Path

from sqlalchemy.engine import Engine

from app.db.session import engine


def initialize_database(target: Engine = engine) -> None:
    if target.dialect.name != "sqlite":
        raise RuntimeError("Database initialization requires a SQLite DATABASE_URL")

    schema = Path(__file__).with_name("schema.sql").read_text(encoding="utf-8")
    connection = target.raw_connection()
    try:
        connection.driver_connection.executescript(schema)
        cols = {row[1] for row in connection.driver_connection.execute("PRAGMA table_info(ecr)").fetchall()}
        if "current_owner" not in cols:
            connection.driver_connection.execute("ALTER TABLE ecr ADD COLUMN current_owner VARCHAR(16) NOT NULL DEFAULT 'ecm'")
        connection.driver_connection.execute(
            """UPDATE ecr SET current_owner = CASE
                 WHEN status IN ('draft','returned') THEN 'ecm'
                 WHEN status IN ('approved','approved_with_conditions','rejected') THEN 'done'
                 WHEN status IN ('under_review','held') THEN 'planner'
                 WHEN status = 'submitted' AND EXISTS (
                   SELECT 1 FROM resource_report rr WHERE rr.ecr_id = ecr.id AND rr.revision = ecr.revision AND rr.status = 'submitted'
                 ) THEN 'planner'
                 WHEN status = 'submitted' THEN 'resource'
                 ELSE 'ecm' END"""
        )
        connection.commit()
    except Exception:
        connection.rollback()
        raise
    finally:
        connection.close()


if __name__ == "__main__":
    initialize_database()
