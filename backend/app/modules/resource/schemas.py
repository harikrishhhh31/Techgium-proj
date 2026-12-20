"""Fixed CSV column types and Resource Planning request shapes."""

import re
from datetime import date
from typing import Annotated, Literal

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, StringConstraints, ValidationInfo, field_validator, model_validator

from pydantic_core import PydanticCustomError

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
Notes = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=10000)]
NonNegative = Annotated[float, Field(ge=0, allow_inf_nan=False)]
Positive = Annotated[float, Field(gt=0, allow_inf_nan=False)]


def iso_date(value: str | date) -> date:
    if type(value) is date:
        return value
    if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        raise ValueError("Use YYYY-MM-DD")
    return date.fromisoformat(value)


IsoDate = Annotated[date, BeforeValidator(iso_date)]


class Row(BaseModel):
    model_config = ConfigDict(extra="forbid")


class PartMasterRow(Row):
    part_number: Name
    name: Name


class PartReferencedRow(Row):
    @field_validator("part_number", "parent_part", "component_part", "assembly_part", check_fields=False)
    @classmethod
    def existing_part(cls, value: str, info: ValidationInfo) -> str:
        if info.context is not None and value not in info.context["parts"]:
            raise PydanticCustomError("unknown_part", "Part number does not exist in the part master")
        return value


class BomRow(PartReferencedRow):
    parent_part: Name
    component_part: Name
    quantity: Positive

    @field_validator("component_part")
    @classmethod
    def distinct_component(cls, value: str, info: ValidationInfo) -> str:
        if value == info.data.get("parent_part"):
            raise ValueError("A part cannot contain itself")
        return value


class InventoryRow(PartReferencedRow):
    part_number: Name
    location: Name
    on_hand: NonNegative
    reserved: NonNegative
    safety_stock: NonNegative


class PORow(PartReferencedRow):
    po_number: Name
    schedule_line: Annotated[int, Field(gt=0)]
    part_number: Name
    supplier_code: Name
    order_date: IsoDate
    due_date: IsoDate
    quantity: Positive
    received_quantity: NonNegative
    status: Literal["open", "closed", "cancelled"]

    @field_validator("supplier_code")
    @classmethod
    def existing_supplier(cls, value: str, info: ValidationInfo) -> str:
        if info.context is not None and value not in info.context["suppliers"]:
            raise PydanticCustomError(
                "unknown_supplier",
                "Use a supplier code listed in Suppliers. For a new supplier, import it in Suppliers first, then validate this file again.",
            )
        return value

    @field_validator("due_date")
    @classmethod
    def check_delivery(cls, value: date, info: ValidationInfo) -> date:
        order_date = info.data.get("order_date")
        if order_date is not None and value < order_date:
            raise ValueError("Due date cannot precede order date")
        return value

    @field_validator("received_quantity")
    @classmethod
    def check_received(cls, value: float, info: ValidationInfo) -> float:
        quantity = info.data.get("quantity")
        if quantity is not None and value > quantity:
            raise ValueError("Received quantity cannot exceed quantity ordered")
        return value


class PlannedBuildRow(PartReferencedRow):
    assembly_part: Name
    build_date: IsoDate
    build_quantity: Positive


class DemandRow(PartReferencedRow):
    part_number: Name
    period_start: IsoDate
    quantity: NonNegative


class SupplierRow(Row):
    supplier_code: Name
    name: Name
    lead_time_days: Annotated[int, Field(ge=0)]
    on_time_rate: Annotated[float, Field(ge=0, le=1, allow_inf_nan=False)]


class PriceRow(PartReferencedRow):
    part_number: Name
    unit_price: NonNegative


class ConstraintInput(Row):
    name: Name
    constraint_type: Literal["blackout_window", "min_validation_days", "max_expedite_days", "weekly_capacity"]
    value: Name
    part_number: Name | None = None
    active: bool = True
    reason: Notes | None = None
    effective_from: IsoDate | None = None
    effective_until: IsoDate | None = None

    @model_validator(mode="after")
    def check_value(self):
        if self.effective_from and self.effective_until and self.effective_from > self.effective_until:
            raise ValueError("Effective end date cannot precede the start date")
        if self.constraint_type == "blackout_window":
            dates = self.value.split(":")
            if len(dates) != 2 or iso_date(dates[0]) > iso_date(dates[1]):
                raise ValueError("Use an ordered YYYY-MM-DD:YYYY-MM-DD date range")
        elif not self.value.isascii() or not self.value.isdecimal():
            raise ValueError("Use a nonnegative whole number")
        return self


class RestrictionInput(Row):
    supplier_code: Name
    part_number: Name
    reason: Notes


class ReportInput(Row):
    stock_exposure: Notes | None = None
    shortage_risk: Notes | None = None
    lead_time_check: Notes | None = None
    cost_questions: Notes | None = None
    stock_dumping_questions: Notes | None = None
    summary: Notes | None = None
    risk_level: Literal["low", "medium", "high", "critical"] | None = None
    mitigation: Notes | None = None
    delivery_observations: Notes | None = None
    expedite_requirements: Notes | None = None
    material_cost_notes: Notes | None = None
    po_cancellation_notes: Notes | None = None
    po_deferral_notes: Notes | None = None
    disposal_requirements: Notes | None = None
    alternative_uses: Notes | None = None
    additional_remarks: Notes | None = None

    bom_observations: Notes | None = None
    po_observations: Notes | None = None
    demand_observations: Notes | None = None
    constraint_observations: Notes | None = None
    supplier_feedback: Notes | None = None
    alternate_suppliers: Notes | None = None
    supplier_commitments: Notes | None = None
    existing_stock_use: Notes | None = None
    rework_options: Notes | None = None
    supplier_returns: Notes | None = None
    identified_risks: Notes | None = None
    operational_actions: Notes | None = None
    recommendations: Notes | None = None


class ReportDraftInput(ReportInput):
    version: Annotated[int, Field(ge=0)] | None = None


class ReportSubmission(Row):
    version: Annotated[int, Field(gt=0)] | None = None
    run_id: Annotated[int, Field(gt=0)] | None = None


class ReadinessInput(Row):
    old_part_id: Annotated[int, Field(gt=0)]
    new_part_id: Annotated[int, Field(gt=0)]
