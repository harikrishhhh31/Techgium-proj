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
    except Exception:
        connection.rollback()
        raise
    finally:
        connection.close()


if __name__ == "__main__":
    initialize_database()
