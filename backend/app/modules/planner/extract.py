"""Deterministic extraction of ECR draft fields from engineering/supplier documents."""

from __future__ import annotations

import re
from datetime import date
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.models import Part

CHANGE_TYPES = {
    "replacement": ("replace", "replacement", "substitut", "swap", "supersed"),
    "supplier_change": ("supplier", "vendor", "source change", "lead time"),
    "process_change": ("process", "routing", "manufactur"),
    "spec_change": ("spec", "specification", "tolerance", "drawing", "revision"),
    "quality": ("quality", "defect", "failure", "ncr", "corrective", "thermal"),
}
PRIORITIES = {
    "high": ("urgent", "critical", "asap", "safety", "line down", "high priority"),
    "medium": ("medium", "normal"),
    "low": ("low", "minor", "when possible"),
}


def _find_part(db: Session, token: str | None) -> Part | None:
    if not token:
        return None
    t = token.strip()
    if not t:
        return None
    part = db.scalar(select(Part).where(Part.part_number.ilike(t)))
    if part:
        return part
    if t.isdigit():
        return db.get(Part, int(t))
    return None


def _guess_parts(text: str, db: Session) -> list[Part]:
    mentioned: list[Part] = []
    seen: set[int] = set()
    for token in re.findall(r"\b([A-Z]{2,6}-[A-Z0-9-]{2,40})\b", text.upper()):
        part = _find_part(db, token)
        if part and part.id not in seen:
            mentioned.append(part)
            seen.add(part.id)
    for part in db.scalars(select(Part).order_by(Part.id)):
        hay = text.lower()
        if part.part_number.lower() in hay or (part.name and part.name.lower() in hay):
            if part.id not in seen:
                mentioned.append(part)
                seen.add(part.id)
    return mentioned


def _pick_change_type(text: str) -> str:
    low = text.lower()
    for value, keys in CHANGE_TYPES.items():
        if any(k in low for k in keys):
            return value
    return "replacement"


def _pick_priority(text: str) -> str:
    low = text.lower()
    for value, keys in PRIORITIES.items():
        if any(k in low for k in keys):
            return value
    return "medium"


def _extract_date(text: str) -> str | None:
    m = re.search(r"\b(\d{4}-\d{2}-\d{2})\b", text)
    if m:
        try:
            date.fromisoformat(m.group(1))
            return m.group(1)
        except ValueError:
            return None
    return None


def _extract_reason(text: str) -> str | None:
    m = re.search(r"(?:because|due to|reason[:\s]+|issue[:\s]+)([^.\n]+)", text, re.IGNORECASE)
    if m:
        return m.group(1).strip()[:10000]
    # fallback: first non-title line
    lines = [l.strip() for l in text.splitlines() if l.strip()]
    if len(lines) > 1:
        return lines[1][:10000]
    return None


def _extract_products(text: str) -> list[str]:
    products: list[str] = []
    for m in re.finditer(r"(?:affected products?|assembl(?:y|ies)|used on|applies to)[:\s]+([^\n.]+)", text, re.IGNORECASE):
        for token in re.split(r"[,;/]", m.group(1)):
            token = token.strip()
            if token and token.lower() not in {"none", "n/a"} and token not in products:
                products.append(token[:255])
    for token in re.findall(r"\b(ASM-[A-Z0-9-]+)\b", text.upper()):
        if token not in products:
            products.append(token)
    return products[:20]


def extract_ecr_from_document(text: str, *, db: Session) -> dict[str, Any]:
    text = (text or "").strip()
    if not text:
        return {
            "extracted": {}, "warnings": ["Input document text is empty."], "errors": ["Input document text is empty."],
            "confidence": "none", "source_type": "unknown",
        }

    low = text.lower()
    source_type = "supplier_update" if any(k in low for k in ("supplier", "vendor", "lead time", "purchase order", "po number", "delivery")) else "change_notice"
    parts = _guess_parts(text, db)
    old_part = parts[0] if len(parts) >= 1 else None
    new_part = parts[1] if len(parts) >= 2 else None

    m = re.search(r"replace\s+([A-Z0-9-]{3,40})\s+(?:with|by)\s+([A-Z0-9-]{3,40})", text, re.IGNORECASE)
    if m:
        p1, p2 = _find_part(db, m.group(1)), _find_part(db, m.group(2))
        if p1:
            old_part = p1
        if p2:
            new_part = p2

    effective = _extract_date(text)
    reason = _extract_reason(text)
    change_type = _pick_change_type(text)
    priority = _pick_priority(text)
    title = (text.splitlines()[0].strip()[:120] or "Extracted engineering change")
    if old_part and new_part:
        title = f"Replace {old_part.part_number} with {new_part.part_number}"

    warnings: list[str] = []
    errors: list[str] = []
    if not old_part:
        warnings.append("Old part not detected or not found in part master.")
    if not new_part:
        warnings.append("New part not detected or not found in part master.")
    if old_part and new_part and old_part.id == new_part.id:
        errors.append("Old and new part resolved to the same part.")
    if not effective:
        warnings.append("Proposed effective date not detected (use YYYY-MM-DD).")
    if not reason:
        warnings.append("Reason not detected; please review.")

    extracted = {
        "title": title,
        "reason": reason or "Review extracted document and confirm reason.",
        "change_type": change_type,
        "old_part_id": old_part.id if old_part else None,
        "new_part_id": new_part.id if new_part else None,
        "proposed_effective_date": effective,
        "requester": "Change Control",
        "priority": priority,
        "customer_or_market_basis": None,
        "expected_benefit": None,
        "affected_products": _extract_products(text),
        "preferred_option": None,
        "risk_notes": None,
        "attachments": [],
        "old_part_number": old_part.part_number if old_part else None,
        "new_part_number": new_part.part_number if new_part else None,
    }
    confidence = "high" if old_part and new_part and effective and not errors else "medium" if (old_part or new_part) and not errors else "low"
    return {"extracted": extracted, "warnings": warnings, "errors": errors, "confidence": confidence, "source_type": source_type}
