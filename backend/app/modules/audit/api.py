"""Append-only audit API. Callers can enlist records in their own transaction."""

from datetime import datetime, timezone

from sqlalchemy import DateTime, JSON, String, select
from sqlalchemy.orm import Mapped, Session, mapped_column

from app.db.session import Base, SessionLocal


class AuditLog(Base):
    __tablename__ = "audit_logs"

    id: Mapped[int] = mapped_column(primary_key=True)
    actor: Mapped[str] = mapped_column(String(255))
    action: Mapped[str] = mapped_column(String(100))
    target: Mapped[str] = mapped_column(String(255))
    details: Mapped[dict] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc),
    )


def log_event(
    actor: str, action: str, target: str, details: dict | None = None, *, db: Session | None = None,
) -> None:
    event = AuditLog(actor=actor, action=action, target=target, details=details or {})
    if db is not None:
        db.add(event)
        db.flush()
    else:
        with SessionLocal.begin() as session:
            session.add(event)


def query_audit_log(limit: int = 100, *, db: Session | None = None) -> list[dict]:
    if db is None:
        with SessionLocal() as session:
            return query_audit_log(limit, db=session)
    rows = db.scalars(select(AuditLog).order_by(AuditLog.id.desc()).limit(limit))
    return [
        {
            "id": event.id, "actor": event.actor, "action": event.action,
            "target": event.target, "details": event.details, "created_at": event.created_at,
        }
        for event in rows
    ]
