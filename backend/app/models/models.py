from sqlalchemy import Column, Integer, String, Float, Date, DateTime, ForeignKey, Text, Boolean, JSON
from sqlalchemy.orm import relationship
from datetime import datetime
from app.db.session import Base

class Supplier(Base):
    __tablename__ = 'suppliers'
    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, unique=True, nullable=False)
    code = Column(String, unique=True, nullable=False)
    contact_email = Column(String, nullable=True)
    reliability_score = Column(Float, default=0.9)  # 0-1
    region = Column(String, nullable=True)

    lead_times = relationship('SupplierLeadTime', back_populates='supplier')
    purchase_orders = relationship('PurchaseOrder', back_populates='supplier')
    parts = relationship('Part', back_populates='supplier')

class Part(Base):
    __tablename__ = 'parts'
    id = Column(Integer, primary_key=True, index=True)
    part_number = Column(String, unique=True, index=True, nullable=False)
    name = Column(String, nullable=False)
    category = Column(String, nullable=True)
    unit_cost = Column(Float, default=0.0)
    currency = Column(String, default='USD')  # source currency for unit_cost
    supplier_id = Column(Integer, ForeignKey('suppliers.id'), nullable=True)
    is_active = Column(Boolean, default=True)
    lead_time_days_default = Column(Integer, default=14)

    supplier = relationship('Supplier', back_populates='parts')
    inventory = relationship('Inventory', back_populates='part', uselist=False)
    bom_parents = relationship('BOMItem', foreign_keys='BOMItem.component_part_id', back_populates='component_part')
    bom_children = relationship('BOMItem', foreign_keys='BOMItem.parent_part_id', back_populates='parent_part')

class BOMItem(Base):
    __tablename__ = 'bom_items'
    id = Column(Integer, primary_key=True, index=True)
    parent_part_id = Column(Integer, ForeignKey('parts.id'), nullable=False)
    component_part_id = Column(Integer, ForeignKey('parts.id'), nullable=False)
    quantity = Column(Float, nullable=False, default=1.0)
    level = Column(Integer, default=1)  # informational

    parent_part = relationship('Part', foreign_keys=[parent_part_id], back_populates='bom_children')
    component_part = relationship('Part', foreign_keys=[component_part_id], back_populates='bom_parents')

class Inventory(Base):
    __tablename__ = 'inventory'
    id = Column(Integer, primary_key=True, index=True)
    part_id = Column(Integer, ForeignKey('parts.id'), unique=True, nullable=False)
    on_hand = Column(Float, default=0.0)
    reserved = Column(Float, default=0.0)
    safety_stock = Column(Float, default=0.0)
    in_transit = Column(Float, default=0.0)
    location = Column(String, default='MAIN')

    part = relationship('Part', back_populates='inventory')

class PurchaseOrder(Base):
    __tablename__ = 'purchase_orders'
    id = Column(Integer, primary_key=True, index=True)
    po_number = Column(String, unique=True, nullable=False)
    part_id = Column(Integer, ForeignKey('parts.id'), nullable=False)
    supplier_id = Column(Integer, ForeignKey('suppliers.id'), nullable=False)
    quantity = Column(Float, nullable=False)
    quantity_received = Column(Float, default=0.0)
    order_date = Column(Date, nullable=False)
    expected_date = Column(Date, nullable=False)
    status = Column(String, default='open')  # open, received, cancelled, deferred
    unit_cost = Column(Float, default=0.0)
    currency = Column(String, default='USD')  # source currency

    part = relationship('Part')
    supplier = relationship('Supplier', back_populates='purchase_orders')

class SupplierLeadTime(Base):
    __tablename__ = 'supplier_lead_times'
    id = Column(Integer, primary_key=True, index=True)
    supplier_id = Column(Integer, ForeignKey('suppliers.id'), nullable=False)
    part_id = Column(Integer, ForeignKey('parts.id'), nullable=True)
    reported_date = Column(Date, nullable=False)
    lead_time_days = Column(Integer, nullable=False)
    on_time = Column(Boolean, default=True)

    supplier = relationship('Supplier', back_populates='lead_times')
    part = relationship('Part')

class DemandHistory(Base):
    __tablename__ = 'demand_history'
    id = Column(Integer, primary_key=True, index=True)
    part_id = Column(Integer, ForeignKey('parts.id'), nullable=False)
    week_start = Column(Date, nullable=False)
    demand_qty = Column(Float, nullable=False)
    source = Column(String, default='synthetic')  # synthetic/actual

    part = relationship('Part')

class EngineeringChangeRequest(Base):
    __tablename__ = 'engineering_change_requests'
    id = Column(Integer, primary_key=True, index=True)
    ecr_number = Column(String, unique=True, nullable=False)
    title = Column(String, nullable=False)
    description = Column(Text, nullable=True)
    old_part_id = Column(Integer, ForeignKey('parts.id'), nullable=True)
    new_part_id = Column(Integer, ForeignKey('parts.id'), nullable=True)
    effective_date = Column(Date, nullable=True)
    reason = Column(Text, nullable=True)
    status = Column(String, default='draft')  # draft, analyzed, decided, implemented
    requested_by = Column(String, default='Change Control')
    created_at = Column(DateTime, default=datetime.utcnow)
    extracted_data = Column(JSON, nullable=True)

    old_part = relationship('Part', foreign_keys=[old_part_id])
    new_part = relationship('Part', foreign_keys=[new_part_id])
    decisions = relationship('DecisionRecord', back_populates='ecr')

class DepartmentConstraint(Base):
    __tablename__ = 'department_constraints'
    id = Column(Integer, primary_key=True, index=True)
    department = Column(String, nullable=False)  # change_control, material_planning, resource_planning
    name = Column(String, nullable=False)
    constraint_type = Column(String, nullable=False)  # max_inventory, min_service_level, capacity, blackout_date, etc.
    value = Column(String, nullable=False)
    part_id = Column(Integer, ForeignKey('parts.id'), nullable=True)
    notes = Column(Text, nullable=True)

    part = relationship('Part')

class DecisionRecord(Base):
    __tablename__ = 'decision_records'
    id = Column(Integer, primary_key=True, index=True)
    ecr_id = Column(Integer, ForeignKey('engineering_change_requests.id'), nullable=False)
    recommended_scenario = Column(String, nullable=True)
    selected_scenario = Column(String, nullable=True)
    decision = Column(String, nullable=False)  # accepted, rejected, edited
    reason = Column(Text, nullable=True)
    decided_by = Column(String, default='Planner')
    decided_at = Column(DateTime, default=datetime.utcnow)
    scenario_payload = Column(JSON, nullable=True)
    impact_payload = Column(JSON, nullable=True)
    forecast_payload = Column(JSON, nullable=True)
    brief_text = Column(Text, nullable=True)

    ecr = relationship('EngineeringChangeRequest', back_populates='decisions')

class OutcomeRecord(Base):
    __tablename__ = 'outcome_records'
    id = Column(Integer, primary_key=True, index=True)
    decision_id = Column(Integer, ForeignKey('decision_records.id'), nullable=False)
    actual_shortage_qty = Column(Float, nullable=True)
    actual_cost = Column(Float, nullable=True)
    actual_cost_currency = Column(String, default='INR')
    actual_implementation_date = Column(Date, nullable=True)
    prediction_error = Column(JSON, nullable=True)
    notes = Column(Text, nullable=True)
    recorded_at = Column(DateTime, default=datetime.utcnow)

    decision = relationship('DecisionRecord')


class FxRate(Base):
    __tablename__ = 'fx_rates'
    id = Column(Integer, primary_key=True, index=True)
    base_currency = Column(String, nullable=False)   # e.g. USD
    quote_currency = Column(String, nullable=False)  # e.g. INR
    rate = Column(Float, nullable=False)             # 1 base = rate quote
    source = Column(String, nullable=False)          # e.g. "synthetic_demo_rate"
    effective_date = Column(Date, nullable=False)
    is_synthetic = Column(Boolean, default=True)
    notes = Column(Text, nullable=True)
