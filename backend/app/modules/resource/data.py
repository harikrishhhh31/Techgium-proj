"""Resource queries and atomic CSV ingestion."""

import csv
import hashlib
import io
import json
from datetime import datetime, timezone

from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db.session import SessionLocal
from app.models.models import DepartmentConstraint, Part
from app.modules.audit import api as audit_api

from . import models, schemas

TEMPLATES = {
    "bom": (schemas.BomRow, models.BomItem, ("parent_part", "component_part")),
    "inventory": (schemas.InventoryRow, models.InventoryBalance, ("part_number", "location")),
    "po": (schemas.PORow, models.POScheduleLine, ("po_number", "schedule_line")),
    "demand": (schemas.DemandRow, models.DemandPeriod, ("part_number", "period_start")),
    "supplier": (schemas.SupplierRow, models.ResourceSupplier, ("supplier_code",)),
    "price": (schemas.PriceRow, models.MaterialPrice, ("part_number",)),
}
PO_HEADER = ("po_number", "part_number", "supplier_code", "order_date", "status")
PO_LINE = ("po_number", "schedule_line", "due_date", "quantity", "received_quantity")
MAX_UPLOAD_BYTES = 5 * 1024 * 1024


def _key(values) -> str:
    return hashlib.sha256(json.dumps(list(values), separators=(",", ":")).encode()).hexdigest()


def _master_data(part: Part) -> dict:
    return {
        "id": part.id, "part_number": part.part_number, "name": part.name,
        "lead_time_days": part.lead_time_days_default,
        "supplier_code": part.supplier.code if part.supplier else None,
    }


def get_part(part_id: int, *, db: Session | None = None) -> dict | None:
    if db is None:
        with SessionLocal() as session:
            return get_part(part_id, db=session)
    part = db.get(Part, part_id)
    return _master_data(part) if part else None


def _rows(model, db: Session) -> list[dict]:
    return [
        {**row.data, "source_name": row.source_name, "uploaded_at": row.uploaded_at.isoformat()}
        for row in db.scalars(select(model).order_by(model.key))
    ]


def get_bom(part_id: int, *, db: Session | None = None) -> list[dict]:
    if db is None:
        with SessionLocal() as session:
            return get_bom(part_id, db=session)
    part = get_part(part_id, db=db)
    if part is None:
        return []
    number = part["part_number"]
    return [row for row in _rows(models.BomItem, db) if number in (row["parent_part"], row["component_part"])]


def get_inventory(part_id: int, *, db: Session | None = None) -> dict:
    if db is None:
        with SessionLocal() as session:
            return get_inventory(part_id, db=session)
    part = get_part(part_id, db=db)
    locations = [
        row for row in _rows(models.InventoryBalance, db)
        if part and row["part_number"] == part["part_number"]
    ]
    return {
        "part_id": part_id, "part_number": part["part_number"] if part else None,
        "on_hand": sum(row["on_hand"] for row in locations),
        "reserved": sum(row["reserved"] for row in locations),
        "safety_stock": sum(row["safety_stock"] for row in locations),
        "locations": locations,
    }


def list_suppliers(*, db: Session | None = None) -> list[dict]:
    if db is None:
        with SessionLocal() as session:
            return list_suppliers(db=session)
    return sorted(_rows(models.ResourceSupplier, db), key=lambda row: row["supplier_code"])


def get_constraints(*, db: Session | None = None) -> list[dict]:
    if db is None:
        with SessionLocal() as session:
            return get_constraints(db=session)
    current = _rows(models.ConstraintRule, db)
    overrides = {(row["constraint_type"], row["part_id"]) for row in current}
    legacy = [
        {"name": row.name, "constraint_type": row.constraint_type, "part_id": row.part_id, "value": row.value}
        for row in db.scalars(select(DepartmentConstraint).order_by(DepartmentConstraint.id))
        if (row.constraint_type, row.part_id) not in overrides
    ]
    return current + legacy


def list_open_pos(*, db: Session) -> list[dict]:
    orders = {row["po_number"]: {**row, "schedule_lines": []} for row in _rows(models.ResourcePurchaseOrder, db)
              if row["status"] == "open"}
    for line in _rows(models.POScheduleLine, db):
        order = orders.get(line["po_number"])
        if order is not None and line["quantity"] > line["received_quantity"]:
            order["schedule_lines"].append({
                **line, "open_quantity": line["quantity"] - line["received_quantity"],
            })
    for order in orders.values():
        order["schedule_lines"].sort(key=lambda row: (row["due_date"], row["schedule_line"]))
    return sorted((order for order in orders.values() if order["schedule_lines"]), key=lambda row: row["po_number"])


def get_snapshot(*, db: Session) -> dict:
    """Return a JSON-ready copy of inputs for deterministic analysis."""
    parts = [_master_data(row) for row in db.scalars(select(Part).order_by(Part.id))]
    relationships = {}
    for part in parts:
        if part["supplier_code"] is not None:
            relationships.setdefault(part["part_number"], set()).add(part["supplier_code"])
    for order in _rows(models.ResourcePurchaseOrder, db):
        if order["status"] != "cancelled":
            relationships.setdefault(order["part_number"], set()).add(order["supplier_code"])
    return {
        "parts": parts,
        "part_suppliers": {part: sorted(codes) for part, codes in sorted(relationships.items())},
        "bom": _rows(models.BomItem, db),
        "inventory": _rows(models.InventoryBalance, db),
        "open_pos": list_open_pos(db=db),
        "demand": _rows(models.DemandPeriod, db),
        "suppliers": list_suppliers(db=db),
        "restrictions": _rows(models.SupplierRestriction, db),
        "prices": _rows(models.MaterialPrice, db),
        "constraints": get_constraints(db=db),
    }


def _issue(row: int, field: str, message: str) -> dict:
    return {"row": row, "field": field, "message": message}


def _read_csv(content: bytes, spec, keys: tuple[str, ...], db: Session) -> list[dict]:
    errors = []
    records = []
    seen = set()
    headers = {}
    parts = set(db.scalars(select(Part.part_number)))
    suppliers = {row["supplier_code"] for row in list_suppliers(db=db)} if spec is schemas.PORow else set()
    reader = None
    try:
        reader = csv.DictReader(io.StringIO(content.decode("utf-8-sig"), newline=""), strict=True)
        required = list(spec.model_fields)
        header = reader.fieldnames or []
        if set(header) != set(required) or len(header) != len(required):
            raise HTTPException(422, {"errors": [
                _issue(1, "header", f"Expected columns: {', '.join(required)}")
            ]})
        while True:
            row_no = reader.line_num + 1
            raw = next(reader, None)
            if raw is None:
                break
            if None in raw or any(value is None for value in raw.values()):
                errors.append(_issue(row_no, "row", "Column count does not match the header"))
                continue
            try:
                row = spec.model_validate(raw).model_dump(mode="json")
            except ValidationError as exc:
                errors.extend(_issue(row_no, ".".join(map(str, item["loc"])) or "row", item["msg"])
                              for item in exc.errors(include_input=False, include_url=False))
                continue
            natural_key = tuple(row[key] for key in keys)
            if natural_key in seen:
                errors.append(_issue(row_no, ",".join(keys), "Duplicate key in file"))
            seen.add(natural_key)
            for field in ("part_number", "parent_part", "component_part"):
                if field in row and row[field] not in parts:
                    errors.append(_issue(row_no, field, "Part number does not exist in the part master"))
            if spec is schemas.PORow:
                if row["supplier_code"] not in suppliers:
                    errors.append(_issue(row_no, "supplier_code", "Supplier must be in the supplier upload"))
                po_header = tuple(row[key] for key in PO_HEADER)
                if headers.setdefault(row["po_number"], po_header) != po_header:
                    errors.append(_issue(row_no, "po_number", "PO header fields differ between schedule lines"))
            records.append(row)
    except (UnicodeDecodeError, csv.Error) as exc:
        errors.append(_issue(reader.line_num if reader else 1, "row", "Invalid UTF-8 CSV"))
    if not errors and not records:
        errors.append(_issue(2, "row", "File contains no data rows"))
    if errors:
        raise HTTPException(422, {"errors": errors})
    return records


def _save_row(db: Session, model, keys, data: dict, source: str, uploaded_at: datetime) -> None:
    digest = _key(keys)
    row = db.get(model, digest)
    if row is None:
        db.add(model(key=digest, data=data, source_name=source, uploaded_at=uploaded_at))
    else:
        row.data = data
        row.source_name = source
        row.uploaded_at = uploaded_at


def ingest_csv(kind: str, content: bytes, source: str, actor: str, *, db: Session) -> dict:
    if kind not in TEMPLATES:
        raise HTTPException(404, "Unknown CSV type")
    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, "CSV is larger than 5 MiB")
    spec, model, keys = TEMPLATES[kind]
    records = _read_csv(content, spec, keys, db)
    received_at = datetime.now(timezone.utc)
    source = source.strip()[:255] or f"{kind}.csv"
    seen_orders = set()
    try:
        for row in records:
            if kind == "po":
                po_number = row["po_number"]
                if po_number not in seen_orders:
                    _save_row(db, models.ResourcePurchaseOrder, (po_number,),
                              {field: row[field] for field in PO_HEADER}, source, received_at)
                    seen_orders.add(po_number)
                data = {field: row[field] for field in PO_LINE}
            else:
                data = row
            _save_row(db, model, (row[key] for key in keys), data, source, received_at)
        receipt = {"source_name": source, "uploaded_at": received_at.isoformat(), "row_count": len(records)}
        audit_api.log_event(actor, "resource.uploaded", f"resource:{kind}", receipt, db=db)
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, "Resource data changed during this upload. Retry the complete file.") from exc
    except Exception:
        db.rollback()
        raise
    return receipt


def save_constraint(payload: schemas.ConstraintInput, actor: str, *, db: Session) -> dict:
    part = db.scalar(select(Part).where(Part.part_number == payload.part_number)) if payload.part_number else None
    if payload.part_number and part is None:
        raise HTTPException(422, "Part number does not exist")
    data = {**payload.model_dump(), "part_id": part.id if part else None}
    _save_row(db, models.ConstraintRule, (payload.constraint_type, payload.name, data["part_id"]),
              data, f"user:{actor}"[:255], datetime.now(timezone.utc))
    db.commit()
    return data


def save_restriction(payload: schemas.RestrictionInput, actor: str, *, db: Session) -> dict:
    part = db.scalar(select(Part.id).where(Part.part_number == payload.part_number))
    if part is None or db.get(models.ResourceSupplier, _key((payload.supplier_code,))) is None:
        raise HTTPException(422, "Part number and supplier must exist")
    data = payload.model_dump()
    _save_row(db, models.SupplierRestriction, (payload.supplier_code, payload.part_number),
              data, f"user:{actor}"[:255], datetime.now(timezone.utc))
    db.commit()
    return data
