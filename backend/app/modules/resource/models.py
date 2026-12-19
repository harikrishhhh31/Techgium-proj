"""Resource-owned planning data and upload provenance."""

from datetime import datetime

from sqlalchemy import DateTime, JSON, String
from sqlalchemy.orm import Mapped, mapped_column

from app.db.session import Base


class SourceRow:
    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    source_name: Mapped[str] = mapped_column(String(255))
    uploaded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    data: Mapped[dict] = mapped_column(JSON)


class BomItem(SourceRow, Base):
    __tablename__ = "bom_item"


class InventoryBalance(SourceRow, Base):
    __tablename__ = "inventory_balance"


class ResourcePurchaseOrder(SourceRow, Base):
    __tablename__ = "purchase_order"


class POScheduleLine(SourceRow, Base):
    __tablename__ = "po_schedule_line"


class PlannedBuild(SourceRow, Base):
    __tablename__ = "planned_build"


class DemandPeriod(SourceRow, Base):
    __tablename__ = "demand_period"


class ResourceSupplier(SourceRow, Base):
    __tablename__ = "supplier"


class SupplierRestriction(SourceRow, Base):
    __tablename__ = "supplier_restriction"


class MaterialPrice(SourceRow, Base):
    __tablename__ = "material_price"


class ConstraintRule(SourceRow, Base):
    __tablename__ = "constraint_rule"


class ResourceReport(Base):
    __tablename__ = "resource_report"

    ecr_id: Mapped[int] = mapped_column(primary_key=True)
    revision: Mapped[int] = mapped_column(primary_key=True)
    status: Mapped[str] = mapped_column(String(12), default="draft")
    updated_by: Mapped[str] = mapped_column(String(255))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    ready_for_analysis: Mapped[bool] = mapped_column(default=False)
    data: Mapped[dict] = mapped_column(JSON)
    version: Mapped[int] = mapped_column(default=1)

    __mapper_args__ = {"version_id_col": version}
