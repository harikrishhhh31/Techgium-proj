"""Fields and status labels accepted by the ECR workflow."""

from datetime import date
from enum import StrEnum
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, PositiveInt, StringConstraints

ShortText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=255)]
LongText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=10000)]


class Status(StrEnum):
    DRAFT = "draft"
    SUBMITTED = "submitted"
    UNDER_REVIEW = "under_review"
    APPROVED = "approved"
    APPROVED_WITH_CONDITIONS = "approved_with_conditions"
    HELD = "held"
    RETURNED = "returned"
    REJECTED = "rejected"


class ECRFields(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: ShortText
    reason: LongText
    change_type: ShortText
    old_part_id: PositiveInt
    new_part_id: PositiveInt
    proposed_effective_date: date
    requester: ShortText
    priority: ShortText
    description: LongText | None = None
    customer_or_market_basis: LongText | None = None
    expected_benefit: LongText | None = None
    affected_products: list[ShortText] = Field(default_factory=list, max_length=100)
    preferred_option: ShortText | None = None
    risk_notes: LongText | None = None
    attachments: list[ShortText] = Field(default_factory=list, max_length=100)


class StatusChange(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: Status
    comment: LongText | None = None
