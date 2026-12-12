import random
from datetime import date, timedelta, datetime
from sqlalchemy.orm import Session
from app.models.models import (
    Supplier, Part, BOMItem, Inventory, PurchaseOrder, SupplierLeadTime,
    DemandHistory, EngineeringChangeRequest, DepartmentConstraint, DecisionRecord, OutcomeRecord, FxRate
)

SYNTHETIC_LABEL = 'synthetic'

def week_start(d: date) -> date:
    return d - timedelta(days=d.weekday())

def seed(db: Session, force: bool = False):
    if db.query(Part).count() > 0 and not force:
        return {'seeded': False, 'message': 'Data already exists. Use force to reseed.'}
    if force:
        # delete in dependency order
        db.query(OutcomeRecord).delete()
        db.query(DecisionRecord).delete()
        db.query(EngineeringChangeRequest).delete()
        db.query(DepartmentConstraint).delete()
        db.query(DemandHistory).delete()
        db.query(SupplierLeadTime).delete()
        db.query(PurchaseOrder).delete()
        db.query(Inventory).delete()
        db.query(BOMItem).delete()
        db.query(Part).delete()
        db.query(Supplier).delete()
        db.query(FxRate).delete()
        db.commit()

    random.seed(42)
    today = date.today()
    start_hist = today - timedelta(weeks=52)

    # Synthetic demo FX rate (explicitly labeled). Not a live market rate.
    db.add(FxRate(
        base_currency='USD',
        quote_currency='INR',
        rate=83.50,
        source='synthetic_demo_reference_rate',
        effective_date=date(2026, 1, 1),
        is_synthetic=True,
        notes='Synthetic demo USD->INR reference rate for local demonstration only. Replace with verified historical rates for real use.'
    ))

    suppliers = [
        Supplier(name='Apex Components', code='SUP-APEX', contact_email='sales@apex.example', reliability_score=0.92, region='North America'),
        Supplier(name='Nova Materials', code='SUP-NOVA', contact_email='orders@nova.example', reliability_score=0.85, region='Europe'),
        Supplier(name='Zenith Supply', code='SUP-ZEN', contact_email='supply@zenith.example', reliability_score=0.78, region='Asia'),
    ]
    db.add_all(suppliers)
    db.flush()

    parts = [
        Part(part_number='ASM-1000', name='Main Drive Assembly', category='assembly', unit_cost=1200.0, supplier_id=suppliers[0].id, lead_time_days_default=7),
        Part(part_number='CMP-2001', name='Motor Housing V1', category='component', unit_cost=180.0, supplier_id=suppliers[0].id, lead_time_days_default=21),
        Part(part_number='CMP-2001B', name='Motor Housing V2', category='component', unit_cost=210.0, supplier_id=suppliers[0].id, lead_time_days_default=28),
        Part(part_number='CMP-3001', name='Control Board', category='component', unit_cost=95.0, supplier_id=suppliers[1].id, lead_time_days_default=35),
        Part(part_number='CMP-4001', name='Bearing Kit', category='component', unit_cost=45.0, supplier_id=suppliers[2].id, lead_time_days_default=42),
        Part(part_number='CMP-5001', name='Sensor Module', category='component', unit_cost=60.0, supplier_id=suppliers[1].id, lead_time_days_default=18),
        Part(part_number='RAW-9001', name='Aluminum Casing', category='raw', unit_cost=30.0, supplier_id=suppliers[2].id, lead_time_days_default=25),
    ]
    db.add_all(parts)
    db.flush()
    p = {part.part_number: part for part in parts}

    bom = [
        BOMItem(parent_part_id=p['ASM-1000'].id, component_part_id=p['CMP-2001'].id, quantity=1, level=1),
        BOMItem(parent_part_id=p['ASM-1000'].id, component_part_id=p['CMP-3001'].id, quantity=1, level=1),
        BOMItem(parent_part_id=p['ASM-1000'].id, component_part_id=p['CMP-4001'].id, quantity=2, level=1),
        BOMItem(parent_part_id=p['ASM-1000'].id, component_part_id=p['CMP-5001'].id, quantity=1, level=1),
        BOMItem(parent_part_id=p['CMP-2001'].id, component_part_id=p['RAW-9001'].id, quantity=2, level=2),
        BOMItem(parent_part_id=p['CMP-2001B'].id, component_part_id=p['RAW-9001'].id, quantity=2, level=2),
    ]
    db.add_all(bom)

    inventories = [
        Inventory(part_id=p['ASM-1000'].id, on_hand=40, reserved=10, safety_stock=15, in_transit=5, location='MAIN'),
        Inventory(part_id=p['CMP-2001'].id, on_hand=120, reserved=20, safety_stock=30, in_transit=20, location='MAIN'),
        Inventory(part_id=p['CMP-2001B'].id, on_hand=15, reserved=0, safety_stock=20, in_transit=10, location='MAIN'),
        Inventory(part_id=p['CMP-3001'].id, on_hand=60, reserved=10, safety_stock=20, in_transit=15, location='MAIN'),
        Inventory(part_id=p['CMP-4001'].id, on_hand=200, reserved=30, safety_stock=50, in_transit=40, location='MAIN'),
        Inventory(part_id=p['CMP-5001'].id, on_hand=80, reserved=10, safety_stock=25, in_transit=20, location='MAIN'),
        Inventory(part_id=p['RAW-9001'].id, on_hand=300, reserved=40, safety_stock=80, in_transit=60, location='MAIN'),
    ]
    db.add_all(inventories)

    # Purchase orders (past and future)
    po_rows = []
    def add_po(po_number, part_key, supplier_idx, qty, order_days_ago, lead_days, status, received=0.0):
        od = today - timedelta(days=order_days_ago)
        po_rows.append(PurchaseOrder(
            po_number=po_number,
            part_id=p[part_key].id,
            supplier_id=suppliers[supplier_idx].id,
            quantity=qty,
            quantity_received=received,
            order_date=od,
            expected_date=od + timedelta(days=lead_days),
            status=status,
            unit_cost=p[part_key].unit_cost
        ))
    add_po('PO-1001','CMP-2001',0,100,60,21,'received',100)
    add_po('PO-1002','CMP-2001',0,80,20,21,'open',0)
    add_po('PO-1003','CMP-2001',0,60,5,21,'open',0)
    add_po('PO-1004','CMP-2001B',0,40,15,28,'open',0)
    add_po('PO-1005','CMP-3001',1,50,30,35,'received',50)
    add_po('PO-1006','CMP-3001',1,40,10,35,'open',0)
    add_po('PO-1007','CMP-4001',2,120,25,42,'open',0)
    add_po('PO-1008','CMP-5001',1,60,12,18,'open',0)
    add_po('PO-1009','RAW-9001',2,200,18,25,'open',0)
    add_po('PO-1010','CMP-4001',2,80,5,42,'open',0)
    db.add_all(po_rows)

    # Demand history 52 weeks - seasonal pattern with noise
    # base weekly demand for assembly; components derived via usage but we store per-part demand for simplicity
    demand_specs = {
        'ASM-1000': (18, 6),
        'CMP-2001': (20, 7),
        'CMP-2001B': (5, 2),
        'CMP-3001': (20, 6),
        'CMP-4001': (40, 12),
        'CMP-5001': (20, 5),
        'RAW-9001': (45, 10),
    }
    for wk in range(52):
        ws = week_start(start_hist + timedelta(weeks=wk))
        season = 1.0 + 0.25 * __import__('math').sin(2 * __import__('math').pi * wk / 52)
        trend = 1.0 + (wk * 0.002)
        for part_key, (base, noise) in demand_specs.items():
            # CMP-2001B is newer, lower early demand
            extra = 0.0
            if part_key == 'CMP-2001B':
                extra = max(0, (wk - 30) * 0.3)
            if part_key == 'CMP-2001':
                extra = -max(0, (wk - 30) * 0.2)
            qty = max(0, round((base * season * trend + random.uniform(-noise, noise) + extra), 2))
            db.add(DemandHistory(part_id=p[part_key].id, week_start=ws, demand_qty=qty, source=SYNTHETIC_LABEL))

    # Supplier lead time history (variations)
    for i in range(30):
        d = today - timedelta(days=7*i)
        db.add(SupplierLeadTime(supplier_id=suppliers[0].id, part_id=p['CMP-2001'].id, reported_date=d, lead_time_days=int(random.gauss(21,3)), on_time=random.random()>0.2))
        db.add(SupplierLeadTime(supplier_id=suppliers[0].id, part_id=p['CMP-2001B'].id, reported_date=d, lead_time_days=int(random.gauss(28,4)), on_time=random.random()>0.25))
        db.add(SupplierLeadTime(supplier_id=suppliers[1].id, part_id=p['CMP-3001'].id, reported_date=d, lead_time_days=int(random.gauss(35,5)), on_time=random.random()>0.3))
        db.add(SupplierLeadTime(supplier_id=suppliers[2].id, part_id=p['CMP-4001'].id, reported_date=d, lead_time_days=int(random.gauss(42,6)), on_time=random.random()>0.35))
        db.add(SupplierLeadTime(supplier_id=suppliers[1].id, part_id=p['CMP-5001'].id, reported_date=d, lead_time_days=int(random.gauss(18,2)), on_time=random.random()>0.1))
        db.add(SupplierLeadTime(supplier_id=suppliers[2].id, part_id=p['RAW-9001'].id, reported_date=d, lead_time_days=int(random.gauss(25,4)), on_time=random.random()>0.2))

    # Constraints
    constraints = [
        DepartmentConstraint(department='material_planning', name='Min service level', constraint_type='min_service_level', value='0.95', notes='Target fill rate'),
        DepartmentConstraint(department='material_planning', name='Max obsolete inventory value', constraint_type='max_obsolete_value', value='50000', notes='USD'),
        DepartmentConstraint(department='resource_planning', name='Assembly line capacity', constraint_type='capacity_units_per_week', value='30', part_id=p['ASM-1000'].id, notes='Main line weekly capacity'),
        DepartmentConstraint(department='resource_planning', name='Changeover blackout', constraint_type='blackout_window', value=f'{(today+timedelta(days=14)).isoformat()}:{(today+timedelta(days=21)).isoformat()}', notes='No changeover during audit'),
        DepartmentConstraint(department='change_control', name='Min validation lead time', constraint_type='min_validation_days', value='14', notes='Engineering validation required before effectivity'),
        DepartmentConstraint(department='material_planning', name='Supplier expedite max', constraint_type='max_expedite_days', value='10', notes='Max days can pull in'),
    ]
    db.add_all(constraints)

    # Sample ECR
    ecr = EngineeringChangeRequest(
        ecr_number='ECR-2026-001',
        title='Replace Motor Housing V1 with V2',
        description='Due to quality issues and improved thermal performance, replace CMP-2001 Motor Housing V1 with CMP-2001B Motor Housing V2 on ASM-1000.',
        old_part_id=p['CMP-2001'].id,
        new_part_id=p['CMP-2001B'].id,
        effective_date=today + timedelta(days=35),
        reason='Quality improvement and thermal performance',
        status='draft',
        requested_by='Change Control',
        extracted_data={'source': 'seed', 'synthetic': True}
    )
    db.add(ecr)

    db.commit()
    return {'seeded': True, 'message': 'Synthetic demo data created (labeled synthetic).', 'parts': len(parts), 'pos': len(po_rows)}
