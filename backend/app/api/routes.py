from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session
from typing import List, Optional
from datetime import date
from app.db.session import get_db
from app.models.models import (
    Part, BOMItem, Inventory, PurchaseOrder, Supplier, DemandHistory,
    EngineeringChangeRequest, DecisionRecord, OutcomeRecord, DepartmentConstraint
)
from app.schemas.schemas import ECRCreate, ECRExtractRequest, DecisionCreate, OutcomeCreate, WhatIfRequest
from app.services.impact_engine import calculate_impact
from app.services.forecasting import forecast_demand, predict_shortage, forecast_lead_time
from app.services.optimization import generate_scenarios
from app.services.conflicts import detect_conflicts
from app.services.ai_integration import extract_change_request, generate_decision_brief
from app.services.currency import money, get_fx_rate

router = APIRouter()


def _enrich_impact_money(db: Session, impact: dict) -> dict:
    if not impact:
        return impact
    fx = get_fx_rate(db, 'USD', 'INR')
    impact = {**impact, 'currency_meta': {'source_currency': 'USD', 'display_currency': 'INR', 'fx': fx, 'note': 'Financial values calculated deterministically in source currency; INR conversion uses stored FX metadata.'}}
    exp = dict(impact.get('exposure') or {})
    if 'obsolete_exposure_value' in exp:
        exp['obsolete_exposure_value_money'] = money(db, exp.get('obsolete_exposure_value'), 'USD')
    if 'old_open_po_exposure_value' in exp:
        exp['old_open_po_exposure_value_money'] = money(db, exp.get('old_open_po_exposure_value'), 'USD')
    impact['exposure'] = exp
    # enrich PO line values
    for side in ('old_part', 'new_part'):
        rows = []
        for po in (impact.get('open_purchase_orders', {}) or {}).get(side, []) or []:
            po2 = dict(po)
            po2['line_value_money'] = money(db, po.get('line_value'), po.get('currency', 'USD') or 'USD')
            rows.append(po2)
        impact.setdefault('open_purchase_orders', {})[side] = rows
    return impact


def _enrich_scenarios_money(db: Session, scenarios_payload: dict) -> dict:
    if not scenarios_payload:
        return scenarios_payload
    fx = get_fx_rate(db, 'USD', 'INR')
    out = dict(scenarios_payload)
    out['currency_meta'] = {'source_currency': 'USD', 'display_currency': 'INR', 'fx': fx}
    new_scenarios = []
    for s in out.get('scenarios', []) or []:
        s2 = dict(s)
        for field in ('total_material_cost', 'obsolete_cost', 'expedite_cost', 'cancel_cost'):
            if field in s2:
                s2[f'{field}_money'] = money(db, s2.get(field), 'USD')
        new_scenarios.append(s2)
    out['scenarios'] = new_scenarios
    return out

@router.get('/health')
def health():
    return {'status': 'ok'}

# Master data
@router.get('/parts')
def list_parts(db: Session = Depends(get_db)):
    parts = db.query(Part).all()
    return [{
        'id': p.id,
        'part_number': p.part_number,
        'name': p.name,
        'category': p.category,
        'unit_cost': p.unit_cost,
        'currency': getattr(p, 'currency', 'USD') or 'USD',
        'unit_cost_money': money(db, p.unit_cost, getattr(p, 'currency', 'USD') or 'USD'),
        'supplier_id': p.supplier_id,
        'lead_time_days_default': p.lead_time_days_default,
    } for p in parts]

@router.get('/bom')
def list_bom(db: Session = Depends(get_db)):
    rows = db.query(BOMItem).all()
    out = []
    for b in rows:
        out.append({
            'id': b.id,
            'parent_part_id': b.parent_part_id,
            'parent_part_number': b.parent_part.part_number if b.parent_part else None,
            'component_part_id': b.component_part_id,
            'component_part_number': b.component_part.part_number if b.component_part else None,
            'component_name': b.component_part.name if b.component_part else None,
            'quantity': b.quantity,
            'level': b.level
        })
    return out

@router.get('/inventory')
def list_inventory(db: Session = Depends(get_db)):
    rows = db.query(Inventory).all()
    out = []
    for i in rows:
        part = i.part
        unit_cost = part.unit_cost if part else 0.0
        cur = (getattr(part, 'currency', 'USD') or 'USD') if part else 'USD'
        total_qty = (i.on_hand or 0) + (i.in_transit or 0)
        value_original = total_qty * unit_cost
        out.append({
            'id': i.id, 'part_id': i.part_id,
            'part_number': part.part_number if part else None,
            'part_name': part.name if part else None,
            'on_hand': i.on_hand, 'reserved': i.reserved, 'safety_stock': i.safety_stock,
            'in_transit': i.in_transit, 'available': i.on_hand - i.reserved, 'location': i.location,
            'unit_cost': unit_cost,
            'currency': cur,
            'inventory_value_money': money(db, value_original, cur),
        })
    return out

@router.get('/purchase-orders')
def list_pos(db: Session = Depends(get_db)):
    rows = db.query(PurchaseOrder).order_by(PurchaseOrder.expected_date.desc()).all()
    out = []
    for po in rows:
        cur = getattr(po, 'currency', 'USD') or 'USD'
        open_qty = po.quantity - po.quantity_received
        line_value = open_qty * po.unit_cost
        out.append({
            'id': po.id, 'po_number': po.po_number, 'part_id': po.part_id,
            'part_number': po.part.part_number if po.part else None,
            'supplier_id': po.supplier_id,
            'supplier_name': po.supplier.name if po.supplier else None,
            'quantity': po.quantity, 'quantity_received': po.quantity_received,
            'open_qty': open_qty,
            'order_date': po.order_date.isoformat(), 'expected_date': po.expected_date.isoformat(),
            'status': po.status, 'unit_cost': po.unit_cost,
            'currency': cur,
            'line_value_money': money(db, line_value, cur),
        })
    return out

@router.get('/suppliers')
def list_suppliers(db: Session = Depends(get_db)):
    rows = db.query(Supplier).all()
    return [{
        'id': s.id, 'name': s.name, 'code': s.code, 'reliability_score': s.reliability_score, 'region': s.region
    } for s in rows]

@router.get('/fx-rates')
def list_fx_rates(db: Session = Depends(get_db)):
    from app.models.models import FxRate
    rows = db.query(FxRate).order_by(FxRate.effective_date.desc()).all()
    return {
        'display_currency': 'INR',
        'latest': get_fx_rate(db, 'USD', 'INR'),
        'rates': [{
            'id': r.id, 'base_currency': r.base_currency, 'quote_currency': r.quote_currency,
            'rate': r.rate, 'source': r.source, 'effective_date': r.effective_date.isoformat(),
            'is_synthetic': r.is_synthetic, 'notes': r.notes
        } for r in rows]
    }

@router.get('/demand-history')
def demand_history(part_id: Optional[int] = None, limit: int = 200, db: Session = Depends(get_db)):
    q = db.query(DemandHistory)
    if part_id:
        q = q.filter(DemandHistory.part_id == part_id)
    rows = q.order_by(DemandHistory.week_start.asc()).limit(limit).all()
    return [{
        'id': r.id, 'part_id': r.part_id,
        'part_number': r.part.part_number if r.part else None,
        'week_start': r.week_start.isoformat(), 'demand_qty': r.demand_qty, 'source': r.source
    } for r in rows]

@router.get('/constraints')
def list_constraints(db: Session = Depends(get_db)):
    rows = db.query(DepartmentConstraint).all()
    return [{
        'id': c.id, 'department': c.department, 'name': c.name, 'constraint_type': c.constraint_type,
        'value': c.value, 'part_id': c.part_id, 'notes': c.notes
    } for c in rows]

# ECRs
def _ecr_to_dict(ecr: EngineeringChangeRequest):
    return {
        'id': ecr.id, 'ecr_number': ecr.ecr_number, 'title': ecr.title, 'description': ecr.description,
        'old_part_id': ecr.old_part_id, 'new_part_id': ecr.new_part_id,
        'old_part_number': ecr.old_part.part_number if ecr.old_part else None,
        'new_part_number': ecr.new_part.part_number if ecr.new_part else None,
        'effective_date': ecr.effective_date.isoformat() if ecr.effective_date else None,
        'reason': ecr.reason, 'status': ecr.status, 'requested_by': ecr.requested_by,
        'created_at': ecr.created_at.isoformat() if ecr.created_at else None,
        'extracted_data': ecr.extracted_data
    }

@router.get('/ecrs')
def list_ecrs(db: Session = Depends(get_db)):
    rows = db.query(EngineeringChangeRequest).order_by(EngineeringChangeRequest.created_at.desc()).all()
    return [_ecr_to_dict(r) for r in rows]

@router.get('/ecrs/{ecr_id}')
def get_ecr(ecr_id: int, db: Session = Depends(get_db)):
    ecr = db.get(EngineeringChangeRequest, ecr_id)
    if not ecr:
        raise HTTPException(status_code=404, detail='ECR not found')
    return _ecr_to_dict(ecr)

@router.post('/ecrs')
def create_ecr(payload: ECRCreate, db: Session = Depends(get_db)):
    old_part = db.query(Part).filter(Part.part_number == payload.old_part_number).first() if payload.old_part_number else None
    new_part = db.query(Part).filter(Part.part_number == payload.new_part_number).first() if payload.new_part_number else None
    if payload.old_part_number and not old_part:
        raise HTTPException(status_code=400, detail=f'Old part {payload.old_part_number} not found')
    if payload.new_part_number and not new_part:
        raise HTTPException(status_code=400, detail=f'New part {payload.new_part_number} not found')
    # generate number
    count = db.query(EngineeringChangeRequest).count()
    ecr_number = f"ECR-2026-{count+1:03d}"
    while db.query(EngineeringChangeRequest).filter(EngineeringChangeRequest.ecr_number == ecr_number).first():
        count += 1
        ecr_number = f"ECR-2026-{count+1:03d}"
    ecr = EngineeringChangeRequest(
        ecr_number=ecr_number,
        title=payload.title,
        description=payload.description,
        old_part_id=old_part.id if old_part else None,
        new_part_id=new_part.id if new_part else None,
        effective_date=payload.effective_date,
        reason=payload.reason,
        status='draft',
        requested_by=payload.requested_by,
        extracted_data={'source': 'manual'}
    )
    db.add(ecr)
    db.commit()
    db.refresh(ecr)
    return _ecr_to_dict(ecr)

@router.post('/ecrs/extract')
async def extract_ecr(payload: ECRExtractRequest, db: Session = Depends(get_db)):
    return await extract_change_request(payload.text, db)

@router.post('/ecrs/{ecr_id}/analyze')
async def analyze_ecr(ecr_id: int, demand_multiplier: float = 1.0, lead_time_delta_days: int = 0, effective_date: Optional[date] = None, db: Session = Depends(get_db)):
    ecr = db.get(EngineeringChangeRequest, ecr_id)
    if not ecr:
        raise HTTPException(status_code=404, detail='ECR not found')
    try:
        impact = calculate_impact(db, ecr_id, override_effective_date=effective_date)
        forecast = predict_shortage(db, ecr_id, horizon_weeks=26, demand_multiplier=demand_multiplier, lead_time_delta_days=lead_time_delta_days, effective_date_override=effective_date)
        scenarios = generate_scenarios(db, ecr_id, demand_multiplier=demand_multiplier, lead_time_delta_days=lead_time_delta_days, effective_date_override=effective_date)
        conflicts = detect_conflicts(db, ecr_id, effective_date_override=effective_date)
        impact = _enrich_impact_money(db, impact)
        scenarios = _enrich_scenarios_money(db, scenarios)
        brief = await generate_decision_brief({'ecr': _ecr_to_dict(ecr), 'impact': impact, 'forecast': forecast, 'scenarios': scenarios, 'conflicts': conflicts})
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    ecr.status = 'analyzed'
    # store latest analysis snapshot in extracted_data
    meta = ecr.extracted_data or {}
    meta['last_analysis'] = {
        'at': __import__('datetime').datetime.utcnow().isoformat(),
        'demand_multiplier': demand_multiplier,
        'lead_time_delta_days': lead_time_delta_days,
        'effective_date_override': effective_date.isoformat() if effective_date else None
    }
    ecr.extracted_data = meta
    db.commit()
    return {
        'ecr': _ecr_to_dict(ecr),
        'impact': impact,
        'forecast': forecast,
        'scenarios': scenarios,
        'conflicts': conflicts,
        'brief': brief
    }

@router.get('/ecrs/{ecr_id}/impact')
def get_impact(ecr_id: int, effective_date: Optional[date] = None, db: Session = Depends(get_db)):
    try:
        return calculate_impact(db, ecr_id, override_effective_date=effective_date)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

@router.get('/ecrs/{ecr_id}/forecast')
def get_forecast(ecr_id: int, horizon_weeks: int = 26, demand_multiplier: float = 1.0, lead_time_delta_days: int = 0, effective_date: Optional[date] = None, db: Session = Depends(get_db)):
    try:
        return predict_shortage(db, ecr_id, horizon_weeks=horizon_weeks, demand_multiplier=demand_multiplier, lead_time_delta_days=lead_time_delta_days, effective_date_override=effective_date)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

@router.get('/ecrs/{ecr_id}/scenarios')
def get_scenarios(ecr_id: int, demand_multiplier: float = 1.0, lead_time_delta_days: int = 0, effective_date: Optional[date] = None, db: Session = Depends(get_db)):
    try:
        return generate_scenarios(db, ecr_id, demand_multiplier=demand_multiplier, lead_time_delta_days=lead_time_delta_days, effective_date_override=effective_date)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

@router.get('/ecrs/{ecr_id}/conflicts')
def get_conflicts(ecr_id: int, effective_date: Optional[date] = None, db: Session = Depends(get_db)):
    try:
        return detect_conflicts(db, ecr_id, effective_date_override=effective_date)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

# Decisions
@router.post('/decisions')
def create_decision(payload: DecisionCreate, db: Session = Depends(get_db)):
    ecr = db.get(EngineeringChangeRequest, payload.ecr_id)
    if not ecr:
        raise HTTPException(status_code=404, detail='ECR not found')
    # capture latest scenario/impact context if available
    scenario_payload = None
    impact_payload = None
    forecast_payload = None
    brief_text = None
    try:
        impact_payload = calculate_impact(db, payload.ecr_id)
        forecast_payload = predict_shortage(db, payload.ecr_id)
        scenario_payload = generate_scenarios(db, payload.ecr_id)
        # don't regenerate LLM here to keep it fast; use template summary
        from app.services.ai_integration import _template_brief
        brief_text = _template_brief({'ecr': _ecr_to_dict(ecr), 'impact': impact_payload, 'forecast': forecast_payload, 'scenarios': scenario_payload, 'conflicts': detect_conflicts(db, payload.ecr_id)})
    except Exception:
        pass
    rec = scenario_payload.get('recommendation') if scenario_payload else None
    dr = DecisionRecord(
        ecr_id=payload.ecr_id,
        recommended_scenario=rec,
        selected_scenario=payload.selected_scenario,
        decision=payload.decision,
        reason=payload.reason,
        decided_by=payload.decided_by,
        scenario_payload=scenario_payload,
        impact_payload=impact_payload,
        forecast_payload=forecast_payload,
        brief_text=brief_text
    )
    db.add(dr)
    ecr.status = 'decided'
    db.commit()
    db.refresh(dr)
    return {
        'id': dr.id, 'ecr_id': dr.ecr_id, 'recommended_scenario': dr.recommended_scenario,
        'selected_scenario': dr.selected_scenario, 'decision': dr.decision, 'reason': dr.reason,
        'decided_by': dr.decided_by, 'decided_at': dr.decided_at.isoformat()
    }

@router.get('/decisions')
def list_decisions(db: Session = Depends(get_db)):
    rows = db.query(DecisionRecord).order_by(DecisionRecord.decided_at.desc()).all()
    return [{
        'id': r.id, 'ecr_id': r.ecr_id, 'ecr_number': r.ecr.ecr_number if r.ecr else None,
        'recommended_scenario': r.recommended_scenario, 'selected_scenario': r.selected_scenario,
        'decision': r.decision, 'reason': r.reason, 'decided_by': r.decided_by,
        'decided_at': r.decided_at.isoformat(), 'brief_text': r.brief_text
    } for r in rows]

@router.post('/outcomes')
def create_outcome(payload: OutcomeCreate, db: Session = Depends(get_db)):
    dr = db.get(DecisionRecord, payload.decision_id)
    if not dr:
        raise HTTPException(status_code=404, detail='Decision not found')
    # compute prediction error if possible
    pred_err = None
    try:
        impact = dr.impact_payload or {}
        pred_shortage = (impact.get('exposure',{}) or {}).get('new_part_shortage_qty_post_change_8w')
        if pred_shortage is not None and payload.actual_shortage_qty is not None:
            pred_err = {
                'predicted_shortage_qty': pred_shortage,
                'actual_shortage_qty': payload.actual_shortage_qty,
                'absolute_error': abs(pred_shortage - payload.actual_shortage_qty),
                'error': payload.actual_shortage_qty - pred_shortage
            }
    except Exception:
        pass
    rec = OutcomeRecord(
        decision_id=payload.decision_id,
        actual_shortage_qty=payload.actual_shortage_qty,
        actual_cost=payload.actual_cost,
        actual_implementation_date=payload.actual_implementation_date,
        prediction_error=pred_err,
        notes=payload.notes
    )
    db.add(rec)
    db.commit()
    db.refresh(rec)
    return {'id': rec.id, 'decision_id': rec.decision_id, 'prediction_error': rec.prediction_error}

@router.get('/outcomes')
def list_outcomes(db: Session = Depends(get_db)):
    rows = db.query(OutcomeRecord).order_by(OutcomeRecord.recorded_at.desc()).all()
    return [{
        'id': r.id, 'decision_id': r.decision_id, 'actual_shortage_qty': r.actual_shortage_qty,
        'actual_cost': r.actual_cost, 'actual_implementation_date': r.actual_implementation_date.isoformat() if r.actual_implementation_date else None,
        'prediction_error': r.prediction_error, 'notes': r.notes, 'recorded_at': r.recorded_at.isoformat()
    } for r in rows]

# Dashboard summary
@router.get('/dashboard/summary')
def dashboard_summary(db: Session = Depends(get_db)):
    ecrs = db.query(EngineeringChangeRequest).all()
    decisions = db.query(DecisionRecord).all()
    pos = db.query(PurchaseOrder).filter(PurchaseOrder.status=='open').all()
    inv = db.query(Inventory).all()
    # compute simple aggregates (source currency assumed USD from master data)
    total_open_po_value = sum((p.quantity - p.quantity_received) * p.unit_cost for p in pos)
    total_inventory_value = 0.0
    for i in inv:
        part = db.get(Part, i.part_id)
        total_inventory_value += (i.on_hand + i.in_transit) * (part.unit_cost if part else 0)
    # pending conflicts count for draft/analyzed ecrs
    conflict_count = 0
    for e in ecrs:
        if e.status in ('draft','analyzed'):
            try:
                c = detect_conflicts(db, e.id)
                conflict_count += c['summary']['total']
            except Exception:
                pass
    fx = get_fx_rate(db, 'USD', 'INR')
    return {
        'ecr_counts': {
            'total': len(ecrs),
            'active': sum(1 for e in ecrs if e.status in ('draft','analyzed')),
            'draft': sum(1 for e in ecrs if e.status=='draft'),
            'analyzed': sum(1 for e in ecrs if e.status=='analyzed'),
            'decided': sum(1 for e in ecrs if e.status=='decided'),
        },
        'decision_counts': {
            'total': len(decisions),
            'accepted': sum(1 for d in decisions if d.decision=='accepted'),
            'rejected': sum(1 for d in decisions if d.decision=='rejected'),
            'edited': sum(1 for d in decisions if d.decision=='edited'),
        },
        'open_po_count': len(pos),
        'open_po_value': round(total_open_po_value,2),
        'inventory_value': round(total_inventory_value,2),
        'open_po_value_money': money(db, total_open_po_value, 'USD'),
        'inventory_value_money': money(db, total_inventory_value, 'USD'),
        'fx': fx,
        'active_conflicts': conflict_count,
        'generated_at': __import__('datetime').datetime.utcnow().isoformat()
    }

@router.post('/what-if')
async def what_if(payload: WhatIfRequest, db: Session = Depends(get_db)):
    ecr = db.get(EngineeringChangeRequest, payload.ecr_id)
    if not ecr:
        raise HTTPException(status_code=404, detail='ECR not found')
    effective_date = payload.effective_date or ecr.effective_date
    # run analysis with overrides
    return await analyze_ecr(payload.ecr_id, demand_multiplier=payload.demand_multiplier, lead_time_delta_days=payload.lead_time_delta_days, effective_date=effective_date, db=db)

@router.get('/parts/{part_id}/forecast')
def part_forecast(part_id: int, horizon_weeks: int = 26, demand_multiplier: float = 1.0, db: Session = Depends(get_db)):
    part = db.get(Part, part_id)
    if not part:
        raise HTTPException(status_code=404, detail='Part not found')
    return forecast_demand(db, part_id, horizon_weeks=horizon_weeks, demand_multiplier=demand_multiplier)

@router.get('/suppliers/{supplier_id}/lead-time')
def supplier_lead_time(supplier_id: int, part_id: Optional[int] = None, db: Session = Depends(get_db)):
    sup = db.get(Supplier, supplier_id)
    if not sup:
        raise HTTPException(status_code=404, detail='Supplier not found')
    return forecast_lead_time(db, supplier_id, part_id)

@router.post('/admin/seed')
def admin_seed(force: bool = False, db: Session = Depends(get_db)):
    # Guard: only allow force in non-empty dev scenarios explicitly
    return seed(db, force=force)
