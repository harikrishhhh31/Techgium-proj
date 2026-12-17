"""Stored, revision-specific results of deterministic analysis."""

from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, JSON, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.db.session import Base


class AnalysisRun(Base):
    __tablename__ = "analysis_run"
    __table_args__ = (UniqueConstraint("ecr_id", "revision", "snapshot_id", "seed", "horizon_weeks", "as_of"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    ecr_id: Mapped[int] = mapped_column(index=True)
    revision: Mapped[int]
    snapshot_id: Mapped[str] = mapped_column(String(64))
    snapshot: Mapped[dict] = mapped_column(JSON)
    result: Mapped[dict] = mapped_column(JSON)
    seed: Mapped[int]
    horizon_weeks: Mapped[int]
    as_of: Mapped[str] = mapped_column(String(10))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class Scenario(Base):
    __tablename__ = "scenario"
    __table_args__ = (UniqueConstraint("run_id", "code"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    run_id: Mapped[int] = mapped_column(ForeignKey("analysis_run.id"), index=True)
    code: Mapped[str] = mapped_column(String(2))
    data: Mapped[dict] = mapped_column(JSON)


class Conflict(Base):
    __tablename__ = "conflict"

    id: Mapped[int] = mapped_column(primary_key=True)
    run_id: Mapped[int] = mapped_column(ForeignKey("analysis_run.id"), index=True)
    rule_id: Mapped[str] = mapped_column(String(40))
    severity: Mapped[str] = mapped_column(String(12))
    data: Mapped[dict] = mapped_column(JSON)
