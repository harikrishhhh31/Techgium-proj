from datetime import date, timedelta
from typing import Dict, Any, List, Optional
from sqlalchemy.orm import Session
from app.services.impact_engine import calculate_impact
from app.services.forecasting import predict_shortage, forecast_lead_time
from app.models.models import EngineeringChangeRequest, Part, PurchaseOrder, Supplier

def _clamp(v, lo=0.0, hi=1.0):
    return max(lo, min(hi, v))

def generate_scenarios(db: Session, ecr_id: int, demand_multiplier: float = 1.0, lead_time_delta_days: int = 0, effective_date_override: Optional[date] = None) -> Dict[str, Any]:
    impact = calculate_impact(db, ecr_id, override_effective_date=effective_date_override)
    forecast = predict_shortage(db, ecr_id, horizon_weeks=26, demand_multiplier=demand_multiplier, lead_time_delta_days=lead_time_delta_days, effective_date_override=effective_date_override)
    ecr = db.get(EngineeringChangeRequest, ecr_id)
    old_part = db.get(Part, ecr.old_part_id) if ecr and ecr.old_part_id else None
    new_part = db.get(Part, ecr.new_part_id) if ecr and ecr.new_part_id else None

    eff = effective_date_override or ecr.effective_date
    today = date.today()
    weeks_to_eff = ((eff - today).days/7.0) if eff else 0

    old_inv_avail = impact['inventory']['old_part']['available']
    old_open_qty = sum(p['open_qty'] for p in impact['open_purchase_orders']['old_part'])
    new_open_qty = sum(p['open_qty'] for p in impact['open_purchase_orders']['new_part'])
    new_post_demand_8w = impact['demand']['new_demand_post_window_8w']
    old_unit_cost = old_part.unit_cost if old_part else 0
    new_unit_cost = new_part.unit_cost if new_part else 0
    obsolete_qty = impact['exposure']['obsolete_exposure_qty']
    new_shortage_qty = impact['exposure']['new_part_shortage_qty_post_change_8w']

    # supplier lead time info for new part
    new_lt = None
    if new_part and new_part.supplier_id:
        new_lt = forecast_lead_time(db, new_part.supplier_id, new_part.id)
    expedite_days_possible = 10
    expedite_cost_per_unit = 5.0
    cancel_fee_pct = 0.1
    holding_cost_per_unit_week = 0.5

    scenarios = []

    # Scenario 1: Consume existing stock (delay effectivity if needed)
    s1_delay_weeks = 0
    if impact['demand']['old_part_avg_weekly'] > 0:
        s1_delay_weeks = max(0, (old_inv_avail - impact['demand']['demand_before_effectivity']) / impact['demand']['old_part_avg_weekly'])
    s1_effective = (eff + timedelta(weeks=round(s1_delay_weeks))) if eff else None
    s1_obsolete = max(0.0, old_inv_avail - (impact['demand']['old_part_avg_weekly'] * (((s1_effective - today).days/7.0) if s1_effective else weeks_to_eff)))
    s1_cost = s1_obsolete * old_unit_cost + (s1_obsolete * holding_cost_per_unit_week * max(0,weeks_to_eff))
    s1_shortage = _clamp(new_shortage_qty / new_post_demand_8w) if new_post_demand_8w > 0 else 0
    scenarios.append({
        'id': 'S1',
        'name': 'Consume existing stock / align effectivity',
        'description': 'Use available old-part inventory before changeover; adjust effectivity to minimize obsolete stock.',
        'actions': ['consume_existing_stock','adjust_effectivity_date'],
        'proposed_effective_date': s1_effective.isoformat() if s1_effective else None,
        'total_material_cost': round(s1_cost,2),
        'obsolete_cost': round(s1_obsolete * old_unit_cost,2),
        'expedite_cost': 0.0,
        'cancel_cost': 0.0,
        'inventory_exposure_qty': round(s1_obsolete,2),
        'shortage_probability': round(s1_shortage,4),
        'feasibility_score': round(_clamp(0.8 - (0.05*s1_delay_weeks)),4),
        'supplier_risk': round(1 - (new_part.supplier.reliability_score if (new_part and new_part.supplier) else 0.8),4),
        'implementation_risk': round(_clamp(0.2 + 0.03*s1_delay_weeks),4),
        'notes': f'Delay of ~{round(s1_delay_weeks,1)} weeks suggested to consume on-hand stock.'
    })

    # Scenario 2: Cancel/defer open POs for old part
    cancel_qty = old_open_qty
    cancel_cost = cancel_qty * old_unit_cost * cancel_fee_pct
    s2_obsolete = max(0.0, old_inv_avail - impact['demand']['demand_before_effectivity'])
    s2_cost = cancel_cost + s2_obsolete * old_unit_cost
    # deferring POs may increase shortage risk if still needed
    s2_shortage = _clamp(impact['exposure']['old_part_shortage_risk'] * 0.6 + (new_shortage_qty/new_post_demand_8w if new_post_demand_8w>0 else 0)*0.8)
    scenarios.append({
        'id': 'S2',
        'name': 'Cancel / defer open old-part POs',
        'description': 'Cancel or defer open purchase orders for the old part that arrive after effectivity; keep minimal buffer.',
        'actions': ['cancel_or_defer_purchase_orders'],
        'proposed_effective_date': eff.isoformat() if eff else None,
        'total_material_cost': round(s2_cost,2),
        'obsolete_cost': round(s2_obsolete * old_unit_cost,2),
        'expedite_cost': 0.0,
        'cancel_cost': round(cancel_cost,2),
        'inventory_exposure_qty': round(s2_obsolete,2),
        'shortage_probability': round(s2_shortage,4),
        'feasibility_score': round(_clamp(0.75 - 0.1*impact['exposure']['old_part_shortage_risk']),4),
        'supplier_risk': round(1 - (old_part.supplier.reliability_score if (old_part and old_part.supplier) else 0.8),4),
        'implementation_risk': round(_clamp(0.3 + impact['exposure']['old_part_shortage_risk']*0.5),4),
        'notes': f'Open old-part PO qty at risk: {round(cancel_qty,2)} units. Cancel fee assumed {cancel_fee_pct*100}%.'
    })

    # Scenario 3: Expedite new part supply
    expedite_qty = min(new_shortage_qty, (new_open_qty if new_open_qty>0 else new_shortage_qty))
    expedite_cost = expedite_qty * expedite_cost_per_unit
    s3_cost = expedite_cost + (obsolete_qty * old_unit_cost * 0.7)
    s3_shortage = _clamp((new_shortage_qty / new_post_demand_8w) * 0.3) if new_post_demand_8w>0 else 0.1
    scenarios.append({
        'id': 'S3',
        'name': 'Expedite new-part deliveries',
        'description': 'Pull in new-part POs / expedite supplier deliveries to cover post-change demand window.',
        'actions': ['expedite_supplier_deliveries','place_new_part_orders'],
        'proposed_effective_date': eff.isoformat() if eff else None,
        'total_material_cost': round(s3_cost,2),
        'obsolete_cost': round(obsolete_qty * old_unit_cost * 0.7,2),
        'expedite_cost': round(expedite_cost,2),
        'cancel_cost': 0.0,
        'inventory_exposure_qty': round(obsolete_qty * 0.7,2),
        'shortage_probability': round(s3_shortage,4),
        'feasibility_score': round(_clamp(0.7 - 0.02*max(0,(new_lt['predicted_lead_time_days'] if new_lt and new_lt.get('predicted_lead_time_days') else 21) - expedite_days_possible)),4),
        'supplier_risk': round(_clamp(0.25 + (1 - (new_part.supplier.reliability_score if (new_part and new_part.supplier) else 0.8))),4),
        'implementation_risk': round(_clamp(0.25 + s3_shortage),4),
        'notes': f'Assumes expedite possible by up to {expedite_days_possible} days at /unit. Supplier lead-time estimate: {new_lt.get("predicted_lead_time_days") if new_lt else "n/a"} days.'
    })

    # Scenario 4: Hybrid - partial consume + defer + expedite
    hybrid_cancel_qty = old_open_qty * 0.5
    hybrid_expedite_qty = expedite_qty * 0.5
    hybrid_delay_weeks = s1_delay_weeks * 0.5
    hybrid_eff = (eff + timedelta(weeks=round(hybrid_delay_weeks))) if eff else None
    hybrid_obsolete = max(0.0, old_inv_avail - (impact['demand']['old_part_avg_weekly'] * (((hybrid_eff - today).days/7.0) if hybrid_eff else weeks_to_eff))) * 0.6
    hybrid_cancel_cost = hybrid_cancel_qty * old_unit_cost * cancel_fee_pct
    hybrid_expedite_cost = hybrid_expedite_qty * expedite_cost_per_unit
    hybrid_cost = hybrid_obsolete * old_unit_cost + hybrid_cancel_cost + hybrid_expedite_cost
    hybrid_shortage = _clamp((new_shortage_qty / new_post_demand_8w) * 0.2) if new_post_demand_8w>0 else 0.05
    scenarios.append({
        'id': 'S4',
        'name': 'Hybrid: consume + partial defer + targeted expedite',
        'description': 'Consume some old stock, defer/cancel part of old POs, and expedite limited new-part quantity.',
        'actions': ['consume_existing_stock','cancel_or_defer_purchase_orders','expedite_supplier_deliveries','adjust_effectivity_date'],
        'proposed_effective_date': hybrid_eff.isoformat() if hybrid_eff else None,
        'total_material_cost': round(hybrid_cost,2),
        'obsolete_cost': round(hybrid_obsolete * old_unit_cost,2),
        'expedite_cost': round(hybrid_expedite_cost,2),
        'cancel_cost': round(hybrid_cancel_cost,2),
        'inventory_exposure_qty': round(hybrid_obsolete,2),
        'shortage_probability': round(hybrid_shortage,4),
        'feasibility_score': round(_clamp(0.82 - 0.01*hybrid_delay_weeks),4),
        'supplier_risk': round(_clamp(0.2 + (1 - (new_part.supplier.reliability_score if (new_part and new_part.supplier) else 0.8))*0.5),4),
        'implementation_risk': round(_clamp(0.2 + hybrid_shortage*0.5),4),
        'notes': f'Balanced option. Delay ~{round(hybrid_delay_weeks,1)} weeks, cancel ~{round(hybrid_cancel_qty,1)} units, expedite ~{round(hybrid_expedite_qty,1)} units.'
    })

    # Ranking: lower cost, lower shortage, lower risk, higher feasibility
    def score(s):
        # normalize-ish weights; deterministic
        return (
            0.35 * (1 - _clamp(s['shortage_probability'])) +
            0.25 * (1 - _clamp(s['total_material_cost'] / max(1.0, max(x['total_material_cost'] for x in scenarios)))) +
            0.20 * _clamp(s['feasibility_score']) +
            0.10 * (1 - _clamp(s['supplier_risk'])) +
            0.10 * (1 - _clamp(s['implementation_risk']))
        )
    # compute scores after all scenarios exist
    max_cost = max((s['total_material_cost'] for s in scenarios), default=1.0)
    for s in scenarios:
        s['score'] = round(
            0.35 * (1 - _clamp(s['shortage_probability'])) +
            0.25 * (1 - _clamp(s['total_material_cost'] / max(1.0, max_cost))) +
            0.20 * _clamp(s['feasibility_score']) +
            0.10 * (1 - _clamp(s['supplier_risk'])) +
            0.10 * (1 - _clamp(s['implementation_risk'])),
        4)
    ranked = sorted(scenarios, key=lambda x: x['score'], reverse=True)
    for i, s in enumerate(ranked, start=1):
        s['rank'] = i

    recommendation = ranked[0]['id'] if ranked else None
    return {
        'ecr_id': ecr_id,
        'effective_date_used': eff.isoformat() if eff else None,
        'demand_multiplier': demand_multiplier,
        'lead_time_delta_days': lead_time_delta_days,
        'recommendation': recommendation,
        'ranking_method': 'Deterministic weighted score: 35% shortage avoidance, 25% cost, 20% feasibility, 10% supplier risk, 10% implementation risk.',
        'scenarios': ranked,
        'impact_summary': {
            'obsolete_exposure_value': impact['exposure']['obsolete_exposure_value'],
            'new_part_shortage_qty_post_change_8w': impact['exposure']['new_part_shortage_qty_post_change_8w'],
            'old_part_shortage_risk': impact['exposure']['old_part_shortage_risk'],
            'affected_assemblies_count': impact['affected_assemblies_count']
        },
        'forecast_summary': {
            'will_cause_shortage_post_change': forecast['will_cause_shortage_post_change'],
            'predicted_shortage_week': forecast['predicted_shortage_week']
        }
    }
