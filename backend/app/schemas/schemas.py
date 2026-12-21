from pydantic import BaseModel, Field
from typing import Optional, List, Any
from datetime import date, datetime

class PartBase(BaseModel):
    part_number: str
    name: str
    category: Optional[str] = None
    unit_cost: float = 0.0
    supplier_id: Optional[int] = None
    lead_time_days_default: int = 14
    is_active: bool = True

class PartOut(PartBase):
    id: int
    class Config:
        from_attributes = True

class BOMItemOut(BaseModel):
    id: int
    parent_part_id: int
    component_part_id: int
    quantity: float
    level: int
    component_part: Optional[PartOut] = None
    parent_part: Optional[PartOut] = None
    class Config:
        from_attributes = True

class InventoryOut(BaseModel):
    id: int
    part_id: int
    on_hand: float
    reserved: float
    safety_stock: float
    in_transit: float
    location: str
    part: Optional[PartOut] = None
    class Config:
        from_attributes = True

class POOut(BaseModel):
    id: int
    po_number: str
    part_id: int
    supplier_id: int
    quantity: float
    quantity_received: float
    order_date: date
    expected_date: date
    status: str
    unit_cost: float
    part: Optional[PartOut] = None
    class Config:
        from_attributes = True

class SupplierOut(BaseModel):
    id: int
    name: str
    code: str
    reliability_score: float
    region: Optional[str] = None
    class Config:
        from_attributes = True

class ECRCreate(BaseModel):
    title: str
    description: Optional[str] = None
    old_part_number: Optional[str] = None
    new_part_number: Optional[str] = None
    effective_date: Optional[date] = None
    reason: Optional[str] = None
    priority: str = 'Medium'
    risk_notes: Optional[str] = None
    requested_by: str = 'Change Control'
    status: str = 'draft'

class ECRUpdate(BaseModel):
    title: str
    description: Optional[str] = None
    old_part_number: Optional[str] = None
    new_part_number: Optional[str] = None
    effective_date: Optional[date] = None
    reason: Optional[str] = None
    priority: str = 'Medium'
    risk_notes: Optional[str] = None
    requested_by: str = 'Change Control'

class ECRExtractRequest(BaseModel):
    text: str

class ECROut(BaseModel):
    id: int
    ecr_number: str
    title: str
    description: Optional[str]
    old_part_id: Optional[int]
    new_part_id: Optional[int]
    effective_date: Optional[date]
    reason: Optional[str]
    status: str
    requested_by: str
    created_at: datetime
    extracted_data: Optional[Any] = None
    old_part: Optional[PartOut] = None
    new_part: Optional[PartOut] = None
    class Config:
        from_attributes = True

class DecisionCreate(BaseModel):
    ecr_id: int
    selected_scenario: str
    decision: str  # accepted/rejected/edited
    reason: Optional[str] = None
    decided_by: str = 'Planner'

class DecisionOut(BaseModel):
    id: int
    ecr_id: int
    recommended_scenario: Optional[str]
    selected_scenario: Optional[str]
    decision: str
    reason: Optional[str]
    decided_by: str
    decided_at: datetime
    brief_text: Optional[str]
    scenario_payload: Optional[Any] = None
    class Config:
        from_attributes = True

class OutcomeCreate(BaseModel):
    decision_id: int
    actual_shortage_qty: Optional[float] = None
    actual_cost: Optional[float] = None
    actual_implementation_date: Optional[date] = None
    notes: Optional[str] = None

class WhatIfRequest(BaseModel):
    ecr_id: int
    lead_time_delta_days: int = 0
    demand_multiplier: float = 1.0
    effective_date: Optional[date] = None
