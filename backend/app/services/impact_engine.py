from sqlalchemy.orm import Session
from sqlalchemy import select
from datetime import date, timedelta
from collections import defaultdict, deque
from app.models.models import (
    EngineeringChangeRequest, Part, BOMItem, Inventory, PurchaseOrder, DemandHistory
)

def _get_part(db: Session, part_id: int):
    return db.get(Part, part_id)

def _bom_where_used(db: Session, component_part_id: int):
    """Return BOM rows where component is used (parents)."""
    return db.query(BOMItem).filter(BOMItem.component_part_id == component_part_id).all()

def _bom_components(db: Session, parent_part_id: int):
    return db.query(BOMItem).filter(BOMItem.parent_part_id == parent_part_id).all()

def traverse_bom_impact(db: Session, part_id: int):
    """Traverse upward (where-used) to find affected assemblies and downward to find components."""
    visited_up = set()
    queue = deque([(part_id, 1.0, [])])  # (part_id, qty_multiplier, path)
    affected_assemblies = []
    while queue:
        pid, mult, path = queue.popleft()
        parents = _bom_where_used(db, pid)
        if not parents:
            # top-level or orphan; include self as affected if path exists
            pass
        for bom in parents:
            if bom.id in visited_up:
                continue
            visited_up.add(bom.id)
            parent = _get_part(db, bom.parent_part_id)
            comp = _get_part(db, bom.component_part_id)
            entry = {
                'parent_part_id': parent.id,
                'parent_part_number': parent.part_number,
                'parent_name': parent.name,
                'component_part_id': comp.id,
                'component_part_number': comp.part_number,
                'quantity_per': bom.quantity,
                'cumulative_quantity': mult * bom.quantity,
                'path': [*path, comp.part_number, parent.part_number]
            }
            affected_assemblies.append(entry)
            queue.append((parent.id, mult * bom.quantity, entry['path']))

    # also include downstream components of the changed part (for awareness)
    visited_down = set()
    dq = deque([(part_id, 1.0, [])])
    downstream = []
    while dq:
        pid, mult, path = dq.popleft()
        children = _bom_components(db, pid)
        for bom in children:
            if bom.id in visited_down:
                continue
            visited_down.add(bom.id)
            child = _get_part(db, bom.component_part_id)
            parent = _get_part(db, bom.parent_part_id)
            entry = {
                'parent_part_id': parent.id,
                'parent_part_number': parent.part_number,
                'component_part_id': child.id,
                'component_part_number': child.part_number,
                'component_name': child.name,
                'quantity_per': bom.quantity,
                'cumulative_quantity': mult * bom.quantity,
                'path': [*path, parent.part_number, child.part_number]
            }
            downstream.append(entry)
            dq.append((child.id, mult * bom.quantity, entry['path']))
    return {'where_used': affected_assemblies, 'downstream_components': downstream}

def _inventory_snapshot(db: Session, part_id: int):
    inv = db.query(Inventory).filter(Inventory.part_id == part_id).first()
    if not inv:
        return {'on_hand': 0, 'reserved': 0, 'safety_stock': 0, 'in_transit': 0, 'available': 0}
    available = inv.on_hand - inv.reserved
    return {
        'inventory_id': inv.id,
        'on_hand': inv.on_hand,
        'reserved': inv.reserved,
        'safety_stock': inv.safety_stock,
        'in_transit': inv.in_transit,
        'available': available,
        'location': inv.location
    }

def _open_pos(db: Session, part_id: int):
    pos = db.query(PurchaseOrder).filter(PurchaseOrder.part_id == part_id, PurchaseOrder.status == 'open').all()
    return [{
        'po_number': po.po_number,
        'quantity': po.quantity,
        'quantity_received': po.quantity_received,
        'open_qty': po.quantity - po.quantity_received,
        'order_date': po.order_date.isoformat(),
        'expected_date': po.expected_date.isoformat(),
        'supplier_id': po.supplier_id,
        'unit_cost': po.unit_cost,
        'status': po.status
    } for po in pos]

def _demand_stats(db: Session, part_id: int, weeks=12):
    rows = db.query(DemandHistory).filter(DemandHistory.part_id == part_id).order_by(DemandHistory.week_start.desc()).limit(weeks).all()
    if not rows:
        return {'avg_weekly_demand': 0.0, 'total_recent_demand': 0.0, 'weeks': 0}
    vals = [r.demand_qty for r in rows]
    return {
        'avg_weekly_demand': sum(vals)/len(vals),
        'total_recent_demand': sum(vals),
        'weeks': len(vals)
    }

def calculate_impact(db: Session, ecr_id: int, override_effective_date: date = None):
    ecr = db.get(EngineeringChangeRequest, ecr_id)
    if not ecr:
        raise ValueError(f'ECR {ecr_id} not found')
    if not ecr.old_part_id:
        raise ValueError('ECR missing old_part_id')

    old_part = _get_part(db, ecr.old_part_id)
    new_part = _get_part(db, ecr.new_part_id) if ecr.new_part_id else None
    effective_date = override_effective_date or ecr.effective_date
    today = date.today()

    bom = traverse_bom_impact(db, ecr.old_part_id)
    old_inv = _inventory_snapshot(db, ecr.old_part_id)
    new_inv = _inventory_snapshot(db, ecr.new_part_id) if ecr.new_part_id else None
    old_pos = _open_pos(db, ecr.old_part_id)
    new_pos = _open_pos(db, ecr.new_part_id) if ecr.new_part_id else []
    old_demand = _demand_stats(db, ecr.old_part_id)
    new_demand = _demand_stats(db, ecr.new_part_id) if ecr.new_part_id else None

    # Time-phased exposure: weeks until effectivity
    weeks_to_effectivity = 0
    if effective_date:
        weeks_to_effectivity = max(0, (effective_date - today).days / 7.0)

    avg_demand = old_demand['avg_weekly_demand']
    demand_before_effectivity = avg_demand * weeks_to_effectivity
    available_old = old_inv['available'] + old_inv['in_transit'] + sum(p['open_qty'] for p in old_pos)
    # excess if we have more than needed before changeover
    excess_inventory = max(0.0, old_inv['available'] - demand_before_effectivity)
    # obsolete risk = excess on-hand at effectivity (simplified, auditable)
    obsolete_exposure_qty = excess_inventory
    obsolete_exposure_value = obsolete_exposure_qty * (old_part.unit_cost or 0)
    # shortage for new part after effectivity (next 8 weeks window)
    post_window_weeks = 8
    new_avg = (new_demand['avg_weekly_demand'] if new_demand else avg_demand)
    new_demand_post = new_avg * post_window_weeks
    new_available = 0.0
    if new_inv:
        new_available = max(0, new_inv['available']) + new_inv['in_transit'] + sum(p['open_qty'] for p in new_pos)
    new_shortage_qty = max(0.0, new_demand_post - new_available)
    new_shortage_risk = min(1.0, new_shortage_qty / new_demand_post) if new_demand_post > 0 else 0.0

    # old part shortage before effectivity (if we cut too hard)
    old_shortage_qty = max(0.0, demand_before_effectivity - (old_inv['available'] + old_inv['in_transit'] + sum(p['open_qty'] for p in old_pos)))
    old_shortage_risk = min(1.0, old_shortage_qty / demand_before_effectivity) if demand_before_effectivity > 0 else 0.0

    # affected POs (old part open POs are at risk)
    affected_pos = []
    for po in old_pos:
        po_date = date.fromisoformat(po['expected_date'])
        action = 'review'
        if effective_date and po_date > effective_date:
            action = 'cancel_or_defer'
        elif effective_date:
            action = 'expedite_or_consume'
        affected_pos.append({**po, 'recommended_action': action, 'part_number': old_part.part_number})

    # time-phased requirement (simple weekly buckets)
    time_phased = []
    for w in range(0, 12):
        wk_date = today + timedelta(weeks=w)
        is_after = bool(effective_date and wk_date >= effective_date)
        req_part = new_part.part_number if (is_after and new_part) else old_part.part_number
        req_qty = new_avg if is_after else avg_demand
        time_phased.append({
            'week_start': (wk_date - timedelta(days=wk_date.weekday())).isoformat(),
            'required_part_number': req_part,
            'required_qty': round(req_qty, 2),
            'phase': 'post-change' if is_after else 'pre-change'
        })

    result = {
        'ecr_id': ecr.id,
        'ecr_number': ecr.ecr_number,
        'effective_date': effective_date.isoformat() if effective_date else None,
        'weeks_to_effectivity': round(weeks_to_effectivity, 2),
        'old_part': {'id': old_part.id, 'part_number': old_part.part_number, 'name': old_part.name, 'unit_cost': old_part.unit_cost},
        'new_part': ({'id': new_part.id, 'part_number': new_part.part_number, 'name': new_part.name, 'unit_cost': new_part.unit_cost} if new_part else None),
        'bom_impact': bom,
        'affected_assemblies_count': len(bom['where_used']),
        'downstream_components_count': len(bom['downstream_components']),
        'inventory': {
            'old_part': old_inv,
            'new_part': new_inv
        },
        'open_purchase_orders': {
            'old_part': old_pos,
            'new_part': new_pos
        },
        'demand': {
            'old_part_avg_weekly': round(avg_demand, 2),
            'new_part_avg_weekly': round(new_avg, 2),
            'demand_before_effectivity': round(demand_before_effectivity, 2),
            'new_demand_post_window_8w': round(new_demand_post, 2)
        },
        'exposure': {
            'excess_old_inventory_qty': round(excess_inventory, 2),
            'obsolete_exposure_qty': round(obsolete_exposure_qty, 2),
            'obsolete_exposure_value': round(obsolete_exposure_value, 2),
            'old_part_shortage_qty_before_effectivity': round(old_shortage_qty, 2),
            'old_part_shortage_risk': round(old_shortage_risk, 4),
            'new_part_shortage_qty_post_change_8w': round(new_shortage_qty, 2),
            'new_part_shortage_risk_8w': round(new_shortage_risk, 4),
        },
        'affected_purchase_orders': affected_pos,
        'time_phased_requirements': time_phased,
        'calculation_trace': {
            'inputs': {
                'ecr_id': ecr_id,
                'old_part_id': ecr.old_part_id,
                'new_part_id': ecr.new_part_id,
                'effective_date': effective_date.isoformat() if effective_date else None,
                'today': today.isoformat(),
                'post_window_weeks': post_window_weeks
            },
            'formulas': {
                'demand_before_effectivity': 'avg_weekly_demand_old * weeks_to_effectivity',
                'excess_old_inventory_qty': 'max(0, available_old - demand_before_effectivity)',
                'obsolete_exposure_value': 'obsolete_exposure_qty * old_unit_cost',
                'new_part_shortage_qty_post_change_8w': 'max(0, new_demand_post_window_8w - new_available)'
            }
        }
    }
    return result
