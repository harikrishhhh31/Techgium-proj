"""Planner-owned decisions, conditions, and review comments."""

from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.session import Base


class Decision(Base):
    __tablename__ = "decision"

    id: Mapped[int] = mapped_column(primary_key=True)
    ecr_id: Mapped[int] = mapped_column(index=True)
    revision: Mapped[int]
    decision: Mapped[str] = mapped_column(String(32))
    reason: Mapped[str] = mapped_column(Text)
    planner: Mapped[str] = mapped_column(String(255))
    analysis_run_id: Mapped[int | None]
    selected_scenario: Mapped[str | None] = mapped_column(String(2))
    brief: Mapped[str | None] = mapped_column(Text)
    brief_verified: Mapped[bool | None]
    brief_source: Mapped[str | None] = mapped_column(String(32))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class DecisionCondition(Base):
    __tablename__ = "decision_condition"

    id: Mapped[int] = mapped_column(primary_key=True)
    decision_id: Mapped[int] = mapped_column(ForeignKey("decision.id"), index=True)
    condition: Mapped[str] = mapped_column(Text)


class PlannerComment(Base):
    __tablename__ = "planner_comment"

    id: Mapped[int] = mapped_column(primary_key=True)
    ecr_id: Mapped[int] = mapped_column(index=True)
    revision: Mapped[int]
    planner: Mapped[str] = mapped_column(String(255))
    comment: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
