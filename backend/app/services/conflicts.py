from datetime import date, timedelta
from typing import Dict, Any, List, Optional
from sqlalchemy.orm import Session
from app.models.models import (
    EngineeringChangeRequest, DepartmentConstraint, PurchaseOrder, Inventory, Part, Supplier, BOMItem
)
from app.services.impact_engine import calculate_impact
from app.services.forecasting import forecast_lead_time

def detect_conflicts(db: Session, ecr_id: int, effective_date_override: Optional[date] = None) -> Dict[str, Any]:
    ecr = db.get(EngineeringChangeRequest, ecr_id)
    if not ecr:
        raise ValueError('ECR not found')
    eff = effective_date_override or ecr.effective_date
    today = date.today()
    conflicts: List[Dict[str, Any]] = []
    constraints = db.query(DepartmentConstraint).all()

    def add(severity, conflict_type, description, affected_entities, recommendation, rule):
        conflicts.append({
            'severity': severity, # high/medium/low
            'type': conflict_type,
            'description': description,
            'affected_entities': affected_entities,
            'recommendation': recommendation,
            'rule': rule
        })

    # Missing info
    if not ecr.old_part_id:
        add('high','missing_information','ECR is missing old part mapping.', {'ecr': ecr.ecr_number}, 'Specify the old part to be replaced.', 'ECR must have old_part_id')
    if not ecr.new_part_id:
        add('medium','missing_information','ECR is missing new part mapping.', {'ecr': ecr.ecr_number}, 'Specify replacement part or confirm no-replacement obsolescence.', 'ECR should have new_part_id')
    if not eff:
        add('high','missing_information','ECR has no effective date.', {'ecr': ecr.ecr_number}, 'Set an effectivity date to enable time-phased analysis.', 'ECR must have effective_date')
    if not ecr.reason:
        add('low','missing_information','ECR reason is empty.', {'ecr': ecr.ecr_number}, 'Provide a reason for auditability.', 'ECR should include reason')

    # Date conflicts
    if eff:
        min_val_days = None
        for c in constraints:
            if c.constraint_type == 'min_validation_days':
                try:
                    min_val_days = int(c.value)
                except:
                    pass
        if min_val_days is not None:
            if (eff - today).days < min_val_days:
                add('high','date_conflict', f'Effective date {eff.isoformat()} is within {min_val_days}-day validation window (only {(eff-today).days} days away).',
                    {'ecr': ecr.ecr_number, 'effective_date': eff.isoformat()}, 'Move effectivity date later or obtain validation waiver.', f'min_validation_days={min_val_days}')

        # blackout windows
        for c in constraints:
            if c.constraint_type == 'blackout_window':
                try:
                    start_s, end_s = c.value.split(':')
                    bs = date.fromisoformat(start_s)
                    be = date.fromisoformat(end_s)
                    if bs <= eff <= be:
                        add('high','date_conflict', f'Effective date {eff.isoformat()} falls in blackout window {bs.isoformat()} to {be.isoformat()} ({c.name}).',
                            {'ecr': ecr.ecr_number, 'constraint': c.name}, 'Move effectivity outside blackout window.', f'blackout_window={c.value}')
                except Exception:
                    add('low','data_quality','Blackout window constraint has invalid format.', {'constraint_id': c.id, 'value': c.value}, 'Fix constraint value to YYYY-MM-DD:YYYY-MM-DD.', 'blackout_window parse')

    # Contradictory / overlapping ECRs
    if ecr.old_part_id:
        others = db.query(EngineeringChangeRequest).filter(
            EngineeringChangeRequest.id != ecr.id,
            EngineeringChangeRequest.old_part_id == ecr.old_part_id,
            EngineeringChangeRequest.status.in_(['draft','analyzed'])
        ).all()
        for o in others:
            add('high','contradictory_change', f'Another active ECR ({o.ecr_number}) targets the same old part.', 
                {'ecr': ecr.ecr_number, 'other_ecr': o.ecr_number, 'old_part_id': ecr.old_part_id},
                'Consolidate or sequence ECRs to avoid conflicting part replacements.', 'single active replacement per old part')

    # Material availability / supplier conflicts
    impact = None
    try:
        if ecr.old_part_id:
            impact = calculate_impact(db, ecr_id, override_effective_date=eff)
    except Exception as ex:
        add('high','data_quality', f'Impact calculation failed: {ex}', {'ecr': ecr.ecr_number}, 'Fix underlying data issues.', 'impact engine')
    
    if impact:
        # material availability
        if impact['exposure']['new_part_shortage_qty_post_change_8w'] > 0:
            add('high','material_availability',
                f"New part {impact['new_part']['part_number'] if impact['new_part'] else 'N/A'} projected shortage of {impact['exposure']['new_part_shortage_qty_post_change_8w']} units in 8-week post-change window.",
                {'new_part': impact['new_part']['part_number'] if impact['new_part'] else None, 'shortage_qty': impact['exposure']['new_part_shortage_qty_post_change_8w']},
                'Expedite supply, increase safety stock, or delay effectivity.', 'new_available < post_change_demand_8w')

        if impact['exposure']['old_part_shortage_risk'] > 0.2 and eff:
            add('medium','material_availability',
                f"Old part {impact['old_part']['part_number']} has pre-change shortage risk {round(impact['exposure']['old_part_shortage_risk']*100,1)}%.",
                {'old_part': impact['old_part']['part_number'], 'risk': impact['exposure']['old_part_shortage_risk']},
                'Maintain old-part supply until effectivity or adjust date.', 'old_shortage_risk > 0.2')

        # supplier capacity / lead time
        if impact['new_part']:
            new_part = db.get(Part, impact['new_part']['id'])
            if new_part and new_part.supplier_id:
                lt = forecast_lead_time(db, new_part.supplier_id, new_part.id)
                if lt.get('predicted_lead_time_days') and eff:
                    days_available = (eff - today).days
                    if lt['predicted_lead_time_days'] > days_available:
                        add('high','supplier_capacity',
                            f"Predicted supplier lead time ({lt['predicted_lead_time_days']} days) exceeds time until effectivity ({days_available} days) for {new_part.part_number}.",
                            {'supplier_id': new_part.supplier_id, 'part': new_part.part_number, 'predicted_lead_time_days': lt['predicted_lead_time_days']},
                            'Expedite, use alternate supplier, or move effectivity date.', 'predicted_lead_time_days > days_until_effectivity')
                if lt.get('on_time_rate') is not None and lt['on_time_rate'] < 0.8:
                    add('medium','supplier_capacity',
                        f"Supplier on-time rate is {round(lt['on_time_rate']*100,1)}% for new part supply (below 80%).",
                        {'supplier_id': new_part.supplier_id, 'on_time_rate': lt['on_time_rate']},
                        'Qualify alternate supplier or add buffer stock.', 'on_time_rate < 0.8')

        # obsolete exposure constraint
        for c in constraints:
            if c.constraint_type == 'max_obsolete_value':
                try:
                    limit = float(c.value)
                    if impact['exposure']['obsolete_exposure_value'] > limit:
                        add('medium','inventory_policy',
                            f"Obsolete exposure  exceeds limit .",
                            {'obsolete_exposure_value': impact['exposure']['obsolete_exposure_value'], 'limit': limit},
                            'Consume stock before changeover or negotiate supplier return.', 'obsolete_exposure_value > max_obsolete_value')
                except:
                    pass

    # Resource planning / capacity conflicts
    for c in constraints:
        if c.constraint_type == 'capacity_units_per_week':
            # simple check: if demand avg > capacity
            try:
                cap = float(c.value)
                if impact and c.part_id:
                    # find demand for that part
                    part = db.get(Part, c.part_id)
                    # use old part avg as proxy
                    avg = impact['demand']['old_part_avg_weekly']
                    if avg > cap:
                        add('medium','production_capacity',
                            f'Average weekly demand ({avg}) exceeds capacity ({cap}) for {part.part_number if part else c.part_id}.',
                            {'part_id': c.part_id, 'avg_weekly_demand': avg, 'capacity': cap},
                            'Adjust production plan or phase changeover.', 'avg_weekly_demand > capacity_units_per_week')
            except:
                pass

    # severity summary
    summary = {
        'high': sum(1 for x in conflicts if x['severity']=='high'),
        'medium': sum(1 for x in conflicts if x['severity']=='medium'),
        'low': sum(1 for x in conflicts if x['severity']=='low'),
        'total': len(conflicts)
    }
    return {
        'ecr_id': ecr_id,
        'ecr_number': ecr.ecr_number,
        'effective_date': eff.isoformat() if eff else None,
        'conflicts': conflicts,
        'summary': summary,
        'has_blocking_conflicts': summary['high'] > 0
    }
