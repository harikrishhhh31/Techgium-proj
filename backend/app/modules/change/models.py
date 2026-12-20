"""Persistence for records owned by Change Management."""

from datetime import datetime, timezone

from sqlalchemy import DateTime, ForeignKey, ForeignKeyConstraint, JSON, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.db.session import Base


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


class ECR(Base):
    __tablename__ = "ecr"

    id: Mapped[int] = mapped_column(primary_key=True)
    requester_subject: Mapped[str] = mapped_column(String(255), index=True)
    status: Mapped[str] = mapped_column(String(32))
    current_owner: Mapped[str] = mapped_column(String(16), default="ecm")
    fields: Mapped[dict] = mapped_column(JSON)
    revision: Mapped[int] = mapped_column(default=0)
    version: Mapped[int] = mapped_column(default=1)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, onupdate=utc_now)

    __mapper_args__ = {"version_id_col": version}


class ECRRevision(Base):
    __tablename__ = "ecr_revision"
    __table_args__ = (UniqueConstraint("ecr_id", "number"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    ecr_id: Mapped[int] = mapped_column(ForeignKey("ecr.id"), index=True)
    number: Mapped[int]
    fields: Mapped[dict] = mapped_column(JSON)
    submitted_by: Mapped[str] = mapped_column(String(255))
    submitted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    impact_summary: Mapped[dict | None] = mapped_column(JSON(none_as_null=True))
    planner_decision: Mapped[dict | None] = mapped_column(JSON(none_as_null=True))


class ResourceReviewStart(Base):
    __tablename__ = "resource_review_start"
    __table_args__ = (ForeignKeyConstraint(["ecr_id", "revision"], ["ecr_revision.ecr_id", "ecr_revision.number"]),)

    ecr_id: Mapped[int] = mapped_column(primary_key=True)
    revision: Mapped[int] = mapped_column(primary_key=True)
    started_by: Mapped[str] = mapped_column(String(255))
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class ECRFeedback(Base):
    __tablename__ = "ecr_feedback"

    id: Mapped[int] = mapped_column(primary_key=True)
    ecr_id: Mapped[int] = mapped_column(ForeignKey("ecr.id"), index=True)
    revision: Mapped[int]
    actor: Mapped[str] = mapped_column(String(255))
    previous_status: Mapped[str] = mapped_column(String(32))
    status: Mapped[str] = mapped_column(String(32))
    comment: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
