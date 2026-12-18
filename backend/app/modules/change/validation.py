"""Validate replacement parts and effectivity with the Resource public API."""

from datetime import date

from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy.orm import Session

from app.modules.resource import api as resource_api

from .schemas import ECRFields


def parse_fields(payload: dict) -> ECRFields:
    try:
        return ECRFields.model_validate(payload)
    except ValidationError as exc:
        errors = [
            {"field": ".".join(map(str, error["loc"])), "message": error["msg"]}
            for error in exc.errors(include_input=False, include_context=False, include_url=False)
        ]
        raise HTTPException(422, {"errors": errors, "warnings": []}) from exc


def validate_fields(fields: ECRFields, *, db: Session) -> list[dict[str, str]]:
    errors = []
    warnings = []

    part_ids = {fields.old_part_id, fields.new_part_id}
    parts = {part_id: resource_api.get_part(part_id, db=db) for part_id in sorted(part_ids)}
    for field in ("old_part_id", "new_part_id"):
        if parts[getattr(fields, field)] is None:
            errors.append({"field": field, "message": "Part does not exist"})
    if fields.old_part_id == fields.new_part_id:
        errors.append({"field": "new_part_id", "message": "New part must differ from old part"})

    effective_date = fields.proposed_effective_date
    today = date.today()
    lead_time = 0
    for constraint in resource_api.get_constraints(db=db):
        proposed = effective_date.isoformat()
        if (constraint.get("effective_from") or proposed) > proposed or (
            constraint.get("effective_until") or proposed
        ) < proposed:
            continue
        if constraint.get("part_id") is not None and constraint["part_id"] not in part_ids:
            continue
        kind = constraint["constraint_type"]
        value = constraint["value"]
        if kind == "min_validation_days":
            try:
                days = int(value)
                if days < 0:
                    raise ValueError("Negative validation lead time")
            except (TypeError, ValueError) as exc:
                raise HTTPException(503, "Minimum validation lead time is misconfigured") from exc
            lead_time = max(lead_time, days)
        elif kind == "blackout_window":
            try:
                start, end = map(date.fromisoformat, value.split(":"))
                if start > end:
                    raise ValueError("Blackout window ends before it starts")
            except (AttributeError, TypeError, ValueError):
                warnings.append({
                    "field": "proposed_effective_date",
                    "message": "A blackout window is misconfigured and could not be checked",
                })
                continue
            if start <= effective_date <= end:
                warnings.append({
                    "field": "proposed_effective_date",
                    "message": f"Effective date falls in the blackout window {start} to {end}",
                })

    if effective_date < today:
        errors.append({"field": "proposed_effective_date", "message": "Effective date cannot be in the past"})
    elif (effective_date - today).days < lead_time:
        errors.append({
            "field": "proposed_effective_date",
            "message": f"Effective date must allow at least {lead_time} days for validation",
        })
    if errors:
        raise HTTPException(422, {"errors": errors, "warnings": warnings})
    return warnings
