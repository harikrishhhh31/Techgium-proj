"""Fixed CSV column types and Resource Planning request shapes."""

import re
from datetime import date
from typing import Annotated, Literal

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, StringConstraints, model_validator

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


class BomRow(Row):
    parent_part: Name
    component_part: Name
    quantity: Positive

    @model_validator(mode="after")
    def check_parts(self):
        if self.component_part == self.parent_part:
            raise ValueError("A part cannot contain itself")
        return self


class InventoryRow(Row):
    part_number: Name
    location: Name
    on_hand: NonNegative
    reserved: NonNegative
    safety_stock: NonNegative


class PORow(Row):
    po_number: Name
    schedule_line: Annotated[int, Field(gt=0)]
    part_number: Name
    supplier_code: Name
    order_date: IsoDate
    due_date: IsoDate
    quantity: Positive
    received_quantity: NonNegative
    status: Literal["open", "closed", "cancelled"]

    @model_validator(mode="after")
    def check_schedule(self):
        if self.due_date < self.order_date:
            raise ValueError("Due date cannot precede order date")
        if self.received_quantity > self.quantity:
            raise ValueError("Received quantity cannot exceed quantity ordered")
        return self


class DemandRow(Row):
    part_number: Name
    period_start: IsoDate
    quantity: NonNegative


class SupplierRow(Row):
    supplier_code: Name
    name: Name
    lead_time_days: Annotated[int, Field(ge=0)]
    on_time_rate: Annotated[float, Field(ge=0, le=1, allow_inf_nan=False)]


class PriceRow(Row):
    part_number: Name
    unit_price: NonNegative


class ConstraintInput(Row):
    name: Name
    constraint_type: Literal["blackout_window", "min_validation_days", "max_expedite_days", "weekly_capacity"]
    value: Name
    part_number: Name | None = None

    @model_validator(mode="after")
    def check_value(self):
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


class ReadinessInput(Row):
    old_part_id: Annotated[int, Field(gt=0)]
    new_part_id: Annotated[int, Field(gt=0)]
