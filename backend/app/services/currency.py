from __future__ import annotations
from dataclasses import dataclass
from datetime import date, datetime
from typing import Optional, Dict, Any
from sqlalchemy.orm import Session
from app.models.models import FxRate

SUPPORTED_QUOTES = {"INR"}
DEFAULT_DISPLAY_CURRENCY = "INR"

# Demo fallback only when DB has no FX rate. Clearly labeled synthetic/non-authoritative.
DEMO_FALLBACK = {
    "base_currency": "USD",
    "quote_currency": "INR",
    "rate": 83.0,
    "source": "synthetic_demo_fallback_not_live",
    "effective_date": date(2026, 1, 1),
    "is_synthetic": True,
    "notes": "Fallback demo rate used only because no FX rate record was found. Not a live market rate.",
}


def _latest_rate(db: Session, base: str, quote: str) -> Optional[FxRate]:
    return (
        db.query(FxRate)
        .filter(FxRate.base_currency == base.upper(), FxRate.quote_currency == quote.upper())
        .order_by(FxRate.effective_date.desc(), FxRate.id.desc())
        .first()
    )


def get_fx_rate(db: Session, base_currency: str = "USD", quote_currency: str = "INR") -> Dict[str, Any]:
    base = (base_currency or "USD").upper()
    quote = (quote_currency or "INR").upper()
    if base == quote:
        return {
            "base_currency": base,
            "quote_currency": quote,
            "rate": 1.0,
            "source": "identity",
            "effective_date": date.today().isoformat(),
            "is_synthetic": False,
            "stale": False,
            "missing": False,
            "warning": None,
        }
    row = _latest_rate(db, base, quote)
    if row is None:
        fb = DEMO_FALLBACK.copy()
        fb["warning"] = "FX rate missing; using labeled synthetic demo fallback. Configure an FX rate record for auditable conversion."
        fb["missing"] = True
        fb["stale"] = True
        fb["effective_date"] = fb["effective_date"].isoformat()
        return fb
    age_days = (date.today() - row.effective_date).days
    stale = age_days > 45
    warning = None
    if stale:
        warning = f"FX rate is {age_days} days old (effective {row.effective_date.isoformat()}); verify before operational use."
    if row.is_synthetic:
        warning = (warning + " " if warning else "") + "FX rate is labeled synthetic demo data."
    return {
        "id": row.id,
        "base_currency": row.base_currency,
        "quote_currency": row.quote_currency,
        "rate": float(row.rate),
        "source": row.source,
        "effective_date": row.effective_date.isoformat(),
        "is_synthetic": bool(row.is_synthetic),
        "stale": stale,
        "missing": False,
        "warning": warning,
        "notes": row.notes,
    }


def convert_amount(
    db: Session,
    amount: Optional[float],
    from_currency: str = "USD",
    to_currency: str = "INR",
) -> Dict[str, Any]:
    if amount is None:
        return {
            "original_amount": None,
            "original_currency": (from_currency or "USD").upper(),
            "display_currency": (to_currency or "INR").upper(),
            "converted_amount": None,
            "fx": get_fx_rate(db, from_currency, to_currency),
        }
    fx = get_fx_rate(db, from_currency, to_currency)
    rate = float(fx["rate"])
    converted = round(float(amount) * rate, 2)
    return {
        "original_amount": round(float(amount), 2),
        "original_currency": fx["base_currency"],
        "display_currency": fx["quote_currency"],
        "exchange_rate": rate,
        "exchange_rate_source": fx["source"],
        "exchange_rate_effective_date": fx["effective_date"],
        "exchange_rate_is_synthetic": fx.get("is_synthetic", False),
        "exchange_rate_warning": fx.get("warning"),
        "converted_amount": converted,
        "fx": fx,
    }


def money(db: Session, amount: Optional[float], from_currency: str = "USD", to_currency: str = "INR") -> Dict[str, Any]:
    """Compact money payload for API responses."""
    c = convert_amount(db, amount, from_currency, to_currency)
    return {
        "amount_original": c["original_amount"],
        "currency_original": c["original_currency"],
        "amount_inr": c["converted_amount"] if c["display_currency"] == "INR" else None,
        "currency_display": c["display_currency"],
        "fx_rate": c.get("exchange_rate"),
        "fx_source": c.get("exchange_rate_source"),
        "fx_effective_date": c.get("exchange_rate_effective_date"),
        "fx_is_synthetic": c.get("exchange_rate_is_synthetic"),
        "fx_warning": c.get("exchange_rate_warning"),
    }
