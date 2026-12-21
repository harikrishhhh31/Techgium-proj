from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session
from typing import List, Optional
from datetime import date, datetime, timezone
from pathlib import Path
from uuid import uuid4
from app.core.config import settings
from app.db.session import get_db
from app.modules.auth.api import require_role
from app.modules.change.models import ECR as ChangeECR, ECRRevision
from app.models.models import (
    Part, BOMItem, Inventory, PurchaseOrder, Supplier, DemandHistory,
    EngineeringChangeRequest, DecisionRecord, OutcomeRecord, DepartmentConstraint
)
from app.schemas.schemas import ECRCreate, ECRUpdate, ECRExtractRequest, DecisionCreate, OutcomeCreate, WhatIfRequest
from app.services.impact_engine import calculate_impact
from app.services.forecasting import forecast_demand, predict_shortage, forecast_lead_time
from app.services.optimization import generate_scenarios
from app.services.conflicts import detect_conflicts
from app.services.ai_integration import extract_change_request, generate_decision_brief

router = APIRouter()
public_router = APIRouter(tags=['system'])

@public_router.get('/health', summary="Check whether the API is running")
def health():
    return {'status': 'ok'}

# Master data
@router.get('/parts', summary="List parts in the part master", tags=['resource-planning'])
def list_parts(db: Session = Depends(get_db)):
    parts = db.query(Part).all()
    return [{'id':p.id,'part_number':p.part_number,'name':p.name,'category':p.category,'unit_cost':p.unit_cost,'supplier_id':p.supplier_id,'lead_time_days_default':p.lead_time_days_default} for p in parts]

@router.get('/bom', summary="List legacy bill of materials items", tags=['resource-planning'])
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

@router.get('/inventory', summary="List legacy inventory balances by part", tags=['resource-planning'])
def list_inventory(db: Session = Depends(get_db)):
    rows = db.query(Inventory).all()
    return [{
        'id': i.id, 'part_id': i.part_id,
        'part_number': i.part.part_number if i.part else None,
        'part_name': i.part.name if i.part else None,
        'on_hand': i.on_hand, 'reserved': i.reserved, 'safety_stock': i.safety_stock,
        'in_transit': i.in_transit, 'available': i.on_hand - i.reserved, 'location': i.location
    } for i in rows]

@router.get('/purchase-orders', summary="List legacy purchase orders", tags=['resource-planning'])
def list_pos(db: Session = Depends(get_db)):
    rows = db.query(PurchaseOrder).order_by(PurchaseOrder.expected_date.desc()).all()
    return [{
        'id': po.id, 'po_number': po.po_number, 'part_id': po.part_id,
        'part_number': po.part.part_number if po.part else None,
        'supplier_id': po.supplier_id,
        'supplier_name': po.supplier.name if po.supplier else None,
        'quantity': po.quantity, 'quantity_received': po.quantity_received,
        'open_qty': po.quantity - po.quantity_received,
        'order_date': po.order_date.isoformat(), 'expected_date': po.expected_date.isoformat(),
        'status': po.status, 'unit_cost': po.unit_cost
    } for po in rows]

@router.get('/suppliers', summary="List suppliers in the master data", tags=['resource-planning'])
def list_suppliers(db: Session = Depends(get_db)):
    rows = db.query(Supplier).all()
    return [{
        'id': s.id, 'name': s.name, 'code': s.code, 'reliability_score': s.reliability_score, 'region': s.region
    } for s in rows]

@router.get('/demand-history', summary="List historical demand by part", tags=['resource-planning'])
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

@router.get('/constraints', summary="List legacy department constraints", tags=['resource-planning'])
def list_constraints(db: Session = Depends(get_db)):
    rows = db.query(DepartmentConstraint).all()
    return [{
        'id': c.id, 'department': c.department, 'name': c.name, 'constraint_type': c.constraint_type,
        'value': c.value, 'part_id': c.part_id, 'notes': c.notes
    } for c in rows]

# ECRs
JUSTIFICATION_MAX_BYTES = 20 * 1024 * 1024

def _justification_root() -> Path:
    return Path(settings.JUSTIFICATION_DIR).resolve()

def _justification_file(ecr: EngineeringChangeRequest) -> Optional[Path]:
    relative = (ecr.extracted_data or {}).get('justification_path')
    if not relative:
        return None
    root = _justification_root()
    path = (root / relative).resolve()
    if root not in path.parents:  # never serve outside the justification folder
        return None
    return path if path.is_file() else None

def _ecr_to_dict(ecr: EngineeringChangeRequest):
    return {
        'id': ecr.id, 'ecr_number': ecr.ecr_number, 'title': ecr.title, 'description': ecr.description,
        'old_part_id': ecr.old_part_id, 'new_part_id': ecr.new_part_id,
        'old_part_number': ecr.old_part.part_number if ecr.old_part else None,
        'new_part_number': ecr.new_part.part_number if ecr.new_part else None,
        'effective_date': ecr.effective_date.isoformat() if ecr.effective_date else None,
        'reason': ecr.reason, 'status': ecr.status, 'requested_by': ecr.requested_by,
        'priority': (ecr.extracted_data or {}).get('priority', 'Medium'),
        'risk_notes': (ecr.extracted_data or {}).get('risk_notes'),
        'justification_path': (ecr.extracted_data or {}).get('justification_path'),
        'justification_name': (ecr.extracted_data or {}).get('justification_name'),
        'created_at': ecr.created_at.isoformat() if ecr.created_at else None,
        'extracted_data': ecr.extracted_data
    }

@router.get('/ecrs', summary="List legacy engineering change requests", tags=['change-management'])
def list_ecrs(db: Session = Depends(get_db)):
    rows = db.query(EngineeringChangeRequest).order_by(EngineeringChangeRequest.created_at.desc()).all()
    return [_ecr_to_dict(r) for r in rows]


@router.get('/ecrs/ecm-queue', summary="List ECM requests with their current workflow and decision", tags=['change-management'],
            dependencies=[Depends(require_role('change_manager'))])
def ecm_queue(db: Session = Depends(get_db)):
    rows = db.query(EngineeringChangeRequest, ChangeECR, ECRRevision).outerjoin(
        ChangeECR, ChangeECR.id == EngineeringChangeRequest.extracted_data['module_ecr_id'].as_integer(),
    ).outerjoin(
        ECRRevision, (ECRRevision.ecr_id == ChangeECR.id) & (ECRRevision.number == ChangeECR.revision),
    ).order_by(EngineeringChangeRequest.created_at.desc())
    return [
        {**_ecr_to_dict(legacy),
         'status': change.status if change is not None else legacy.status,
         'report': {'ecr_id': change.id, 'revision': revision.number,
                    'impact_summary': revision.impact_summary,
                    'planner_decision': revision.planner_decision} if revision is not None else None}
        for legacy, change, revision in rows
    ]

@router.get('/ecrs/{ecr_id}', summary="Read a legacy engineering change request", tags=['change-management'])
def get_ecr(ecr_id: int, db: Session = Depends(get_db)):
    ecr = db.get(EngineeringChangeRequest, ecr_id)
    if not ecr:
        raise HTTPException(status_code=404, detail='ECR not found')
    return _ecr_to_dict(ecr)

@router.delete(
    '/ecrs/{ecr_id}',
    summary="Delete an ECR",
    tags=['change-management'],
    dependencies=[Depends(require_role('change_manager'))],
)
def delete_ecr(ecr_id: int, db: Session = Depends(get_db)):
    ecr = db.get(EngineeringChangeRequest, ecr_id)
    if not ecr:
        raise HTTPException(status_code=404, detail='ECR not found')
    module_id = (ecr.extracted_data or {}).get('module_ecr_id')
    if module_id:
        try:
            from app.modules.change.models import ECR as ModuleECR
            module_ecr = db.get(ModuleECR, module_id)
            if module_ecr:
                db.delete(module_ecr)
        except Exception:
            pass
    db.delete(ecr)
    db.commit()
    return {'deleted': True, 'id': ecr_id}


@router.post(
    '/ecrs/{ecr_id}/submit',
    summary="Submit a legacy draft ECR",
    tags=['change-management'],
    dependencies=[Depends(require_role('change_manager'))],
)
def submit_ecr(ecr_id: int, db: Session = Depends(get_db)):
    ecr = db.get(EngineeringChangeRequest, ecr_id)
    if not ecr:
        raise HTTPException(status_code=404, detail='ECR not found')
    if ecr.status != 'draft':
        return _ecr_to_dict(ecr)

    from app.modules.change import workflow as change_workflow
    actor = {"sub": ecr.requested_by or "change_manager", "roles": ["change_manager"]}
    module_id = (ecr.extracted_data or {}).get('module_ecr_id')
    if module_id:
        change_workflow.update_ecr_status(module_id, change_workflow.Status.SUBMITTED, db=db, actor=actor)
    elif ecr.old_part_id and ecr.new_part_id:
        meta = ecr.extracted_data or {}
        change_payload = {
            "title": ecr.title,
            "reason": ecr.reason or ecr.description or ecr.title,
            "description": ecr.description,
            "change_type": "Part Replacement",
            "old_part_id": ecr.old_part_id,
            "new_part_id": ecr.new_part_id,
            "proposed_effective_date": str(ecr.effective_date or "2026-12-30"),
            "requester": ecr.requested_by or "Change Control",
            "priority": meta.get('priority') or "Medium",
            "risk_notes": meta.get('risk_notes'),
        }
        created = change_workflow.create_ecr(change_payload, db=db, actor=actor)
        change_workflow.update_ecr_status(created["id"], change_workflow.Status.SUBMITTED, db=db, actor=actor)
        ecr.extracted_data = {**(ecr.extracted_data or {}), 'module_ecr_id': created["id"]}

    ecr.status = 'submitted'
    db.commit()
    db.refresh(ecr)
    return _ecr_to_dict(ecr)


@router.put(
    '/ecrs/{ecr_id}',
    summary="Update a draft ECR",
    tags=['change-management'],
    dependencies=[Depends(require_role('change_manager'))],
)
def update_ecr(ecr_id: int, payload: ECRUpdate, db: Session = Depends(get_db)):
    ecr = db.get(EngineeringChangeRequest, ecr_id)
    if not ecr:
        raise HTTPException(status_code=404, detail='ECR not found')
    if ecr.status != 'draft':
        raise HTTPException(status_code=409, detail='Only draft ECRs can be edited')

    old_part = db.query(Part).filter(Part.part_number == payload.old_part_number).first() if payload.old_part_number else None
    new_part = db.query(Part).filter(Part.part_number == payload.new_part_number).first() if payload.new_part_number else None
    if payload.old_part_number and not old_part:
        old_part = Part(part_number=payload.old_part_number, name=payload.old_part_number)
        db.add(old_part)
        db.flush()
    if payload.new_part_number and not new_part:
        new_part = Part(part_number=payload.new_part_number, name=payload.new_part_number)
        db.add(new_part)
        db.flush()

    ecr.title = payload.title
    ecr.description = payload.description
    ecr.old_part_id = old_part.id if old_part else None
    ecr.new_part_id = new_part.id if new_part else None
    ecr.effective_date = payload.effective_date
    ecr.reason = payload.reason
    ecr.requested_by = payload.requested_by
    ecr.extracted_data = {**(ecr.extracted_data or {}), 'priority': payload.priority, 'risk_notes': payload.risk_notes}

    module_id = (ecr.extracted_data or {}).get('module_ecr_id')
    if module_id and old_part and new_part:
        try:
            from app.modules.change import workflow as change_workflow
            actor = {"sub": payload.requested_by or "change_manager", "roles": ["change_manager"]}
            change_payload = {
                "title": payload.title,
                "reason": payload.reason or payload.description or payload.title,
                "description": payload.description,
                "change_type": "Part Replacement",
                "old_part_id": old_part.id,
                "new_part_id": new_part.id,
                "proposed_effective_date": str(payload.effective_date or "2026-12-30"),
                "requester": payload.requested_by or "Change Control",
                "priority": payload.priority,
                "risk_notes": payload.risk_notes,
            }
            change_workflow.edit_ecr(module_id, change_payload, db=db, actor=actor)
        except Exception:
            pass

    db.commit()
    db.refresh(ecr)
    return _ecr_to_dict(ecr)


@router.post(
    '/ecrs/{ecr_id}/justification',
    summary="Attach a justification report (PDF) to an ECR",
    tags=['change-management'],
    dependencies=[Depends(require_role('change_manager'))],
)
async def upload_justification(ecr_id: int, file: UploadFile = File(...), db: Session = Depends(get_db)):
    ecr = db.get(EngineeringChangeRequest, ecr_id)
    if not ecr:
        raise HTTPException(404, 'ECR not found')
    data = await file.read(JUSTIFICATION_MAX_BYTES + 1)
    if len(data) > JUSTIFICATION_MAX_BYTES:
        raise HTTPException(413, 'Attachment must be 20 MB or smaller')
    if not data.startswith(b'%PDF-'):
        raise HTTPException(422, 'Attachment must be a PDF file')
    root = _justification_root()
    directory = root / ecr.ecr_number
    directory.mkdir(parents=True, exist_ok=True)
    # Append-only, server-generated name: no overwrites and no path traversal from the uploaded name.
    target = directory / f"{datetime.now(timezone.utc):%Y%m%dT%H%M%SZ}_{uuid4().hex[:8]}.pdf"
    target.write_bytes(data)
    ecr.extracted_data = {
        **(ecr.extracted_data or {}),
        'justification_path': target.relative_to(root).as_posix(),
        'justification_name': Path(file.filename or 'justification.pdf').name,
    }
    db.commit()
    db.refresh(ecr)
    result = _ecr_to_dict(ecr)
    module_id = (ecr.extracted_data or {}).get('module_ecr_id')
    if module_id:
        try:
            from app.modules.change import workflow as change_workflow
            change_workflow.attach_ecr(module_id, target.relative_to(root).as_posix(), db=db,
                                      actor={"sub": ecr.requested_by or "change_manager", "roles": ["change_manager"]})
        except Exception:
            pass
    return result


@router.get(
    '/ecrs/{ecr_id}/justification',
    summary="Download the justification report attached to an ECR",
    tags=['change-management'],
)
def download_justification(ecr_id: int, db: Session = Depends(get_db)):
    ecr = db.get(EngineeringChangeRequest, ecr_id)
    if not ecr:
        raise HTTPException(404, 'ECR not found')
    path = _justification_file(ecr)
    if not path:
        raise HTTPException(404, 'No attachment uploaded')
    filename = (ecr.extracted_data or {}).get('justification_name') or path.name
    return FileResponse(path, media_type='application/pdf', filename=filename)


@router.post(
    '/ecrs',
    summary="Create a legacy ECR draft",
    tags=['change-management'],
    dependencies=[Depends(require_role('change_manager'))],
)
def create_ecr(payload: ECRCreate, db: Session = Depends(get_db)):
    old_part = db.query(Part).filter(Part.part_number == payload.old_part_number).first() if payload.old_part_number else None
    new_part = db.query(Part).filter(Part.part_number == payload.new_part_number).first() if payload.new_part_number else None
    missing = [number for number, part in ((payload.old_part_number, old_part), (payload.new_part_number, new_part))
               if number and part is None]
    if missing:
        raise HTTPException(422, f"Part numbers missing from Part Master: {', '.join(missing)}. "
                            "Ask Resource Planning to import them before submitting the ECR.")
    # generate number
    count = db.query(EngineeringChangeRequest).count()
    ecr_number = f"ECR-2026-{count+1:03d}"
    while db.query(EngineeringChangeRequest).filter(EngineeringChangeRequest.ecr_number == ecr_number).first():
        count += 1
        ecr_number = f"ECR-2026-{count+1:03d}"
    status = 'draft' if payload.status == 'draft' else 'submitted'
    ecr = EngineeringChangeRequest(
        ecr_number=ecr_number,
        title=payload.title,
        description=payload.description,
        old_part_id=old_part.id if old_part else None,
        new_part_id=new_part.id if new_part else None,
        effective_date=payload.effective_date,
        reason=payload.reason,
        status=status,
        requested_by=payload.requested_by,
        extracted_data={'source': 'manual', 'priority': payload.priority, 'risk_notes': payload.risk_notes}  # JSON: legacy table has no migration path
    )
    db.add(ecr)
    db.commit()
    db.refresh(ecr)
    try:
        from app.modules.change import workflow as change_workflow
        actor = {"sub": payload.requested_by or "change_manager", "roles": ["change_manager"]}
        if old_part and new_part:
            change_payload = {
                "title": payload.title,
                "reason": payload.reason or payload.description or payload.title,
                "description": payload.description,
                "change_type": "Part Replacement",
                "old_part_id": old_part.id,
                "new_part_id": new_part.id,
                "proposed_effective_date": str(payload.effective_date or "2026-12-30"),
                "requester": payload.requested_by or "Change Control",
                "priority": payload.priority,
                "risk_notes": payload.risk_notes,
            }
            created = change_workflow.create_ecr(change_payload, db=db, actor=actor)
            if status == 'submitted':
                change_workflow.update_ecr_status(created["id"], change_workflow.Status.SUBMITTED, db=db, actor=actor)
            ecr.extracted_data = {**(ecr.extracted_data or {}), 'module_ecr_id': created["id"]}
            db.commit()
            db.refresh(ecr)
    except Exception:
        pass
    return _ecr_to_dict(ecr)

@router.post(
    '/ecrs/extract',
    summary="Extract ECR fields from proposed change text",
    tags=['change-management'],
)
async def extract_ecr(payload: ECRExtractRequest, db: Session = Depends(get_db)):
    return await extract_change_request(payload.text, db)

@router.post('/ecrs/{ecr_id}/analyze', summary="Run the legacy ECR analysis", tags=['analysis'])
async def analyze_ecr(ecr_id: int, demand_multiplier: float = 1.0, lead_time_delta_days: int = 0, effective_date: Optional[date] = None, db: Session = Depends(get_db)):
    ecr = db.get(EngineeringChangeRequest, ecr_id)
    if not ecr:
        raise HTTPException(status_code=404, detail='ECR not found')
    try:
        impact = calculate_impact(db, ecr_id, override_effective_date=effective_date)
        forecast = predict_shortage(db, ecr_id, horizon_weeks=26, demand_multiplier=demand_multiplier, lead_time_delta_days=lead_time_delta_days, effective_date_override=effective_date)
        scenarios = generate_scenarios(db, ecr_id, demand_multiplier=demand_multiplier, lead_time_delta_days=lead_time_delta_days, effective_date_override=effective_date)
        conflicts = detect_conflicts(db, ecr_id, effective_date_override=effective_date)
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

@router.get('/ecrs/{ecr_id}/impact', summary="Calculate impact for a legacy ECR", tags=['analysis'])
def get_impact(ecr_id: int, effective_date: Optional[date] = None, db: Session = Depends(get_db)):
    try:
        return calculate_impact(db, ecr_id, override_effective_date=effective_date)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

@router.get('/ecrs/{ecr_id}/forecast', summary="Forecast shortages for a legacy ECR", tags=['analysis'])
def get_forecast(ecr_id: int, horizon_weeks: int = 26, demand_multiplier: float = 1.0, lead_time_delta_days: int = 0, effective_date: Optional[date] = None, db: Session = Depends(get_db)):
    try:
        return predict_shortage(db, ecr_id, horizon_weeks=horizon_weeks, demand_multiplier=demand_multiplier, lead_time_delta_days=lead_time_delta_days, effective_date_override=effective_date)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

@router.get('/ecrs/{ecr_id}/scenarios', summary="Compare scenarios for a legacy ECR", tags=['analysis'])
def get_scenarios(ecr_id: int, demand_multiplier: float = 1.0, lead_time_delta_days: int = 0, effective_date: Optional[date] = None, db: Session = Depends(get_db)):
    try:
        return generate_scenarios(db, ecr_id, demand_multiplier=demand_multiplier, lead_time_delta_days=lead_time_delta_days, effective_date_override=effective_date)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

@router.get('/ecrs/{ecr_id}/conflicts', summary="Detect conflicts for a legacy ECR", tags=['analysis'])
def get_conflicts(ecr_id: int, effective_date: Optional[date] = None, db: Session = Depends(get_db)):
    try:
        return detect_conflicts(db, ecr_id, effective_date_override=effective_date)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

# Decisions
@router.post(
    '/decisions',
    summary="Record a legacy planning decision",
    tags=['planner'],
    dependencies=[Depends(require_role('planner'))],
)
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

@router.get('/decisions', summary="List legacy planning decisions", tags=['planner'])
def list_decisions(db: Session = Depends(get_db)):
    rows = db.query(DecisionRecord).order_by(DecisionRecord.decided_at.desc()).all()
    return [{
        'id': r.id, 'ecr_id': r.ecr_id, 'ecr_number': r.ecr.ecr_number if r.ecr else None,
        'recommended_scenario': r.recommended_scenario, 'selected_scenario': r.selected_scenario,
        'decision': r.decision, 'reason': r.reason, 'decided_by': r.decided_by,
        'decided_at': r.decided_at.isoformat(), 'brief_text': r.brief_text
    } for r in rows]

@router.post('/outcomes', summary="Record an observed outcome for a legacy decision", tags=['planner'])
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

@router.get('/outcomes', summary="List observed outcomes for legacy decisions", tags=['planner'])
def list_outcomes(db: Session = Depends(get_db)):
    rows = db.query(OutcomeRecord).order_by(OutcomeRecord.recorded_at.desc()).all()
    return [{
        'id': r.id, 'decision_id': r.decision_id, 'actual_shortage_qty': r.actual_shortage_qty,
        'actual_cost': r.actual_cost, 'actual_implementation_date': r.actual_implementation_date.isoformat() if r.actual_implementation_date else None,
        'prediction_error': r.prediction_error, 'notes': r.notes, 'recorded_at': r.recorded_at.isoformat()
    } for r in rows]

# Dashboard summary
@router.get(
    '/dashboard/summary',
    summary="Summarize ECR, inventory, and decision metrics",
    tags=['dashboard'],
)
def dashboard_summary(db: Session = Depends(get_db)):
    ecrs = db.query(EngineeringChangeRequest).all()
    decisions = db.query(DecisionRecord).all()
    pos = db.query(PurchaseOrder).filter(PurchaseOrder.status=='open').all()
    inv = db.query(Inventory).all()
    # compute simple aggregates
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
    return {
        'ecr_counts': {
            'total': len(ecrs),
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
        'active_conflicts': conflict_count,
        'generated_at': __import__('datetime').datetime.utcnow().isoformat()
    }

@router.post('/what-if', summary="Run a what-if analysis with adjusted inputs", tags=['analysis'])
async def what_if(payload: WhatIfRequest, db: Session = Depends(get_db)):
    ecr = db.get(EngineeringChangeRequest, payload.ecr_id)
    if not ecr:
        raise HTTPException(status_code=404, detail='ECR not found')
    effective_date = payload.effective_date or ecr.effective_date
    # run analysis with overrides
    return await analyze_ecr(payload.ecr_id, demand_multiplier=payload.demand_multiplier, lead_time_delta_days=payload.lead_time_delta_days, effective_date=effective_date, db=db)

@router.get('/parts/{part_id}/forecast', summary="Forecast demand for a part", tags=['analysis'])
def part_forecast(part_id: int, horizon_weeks: int = 26, demand_multiplier: float = 1.0, db: Session = Depends(get_db)):
    part = db.get(Part, part_id)
    if not part:
        raise HTTPException(status_code=404, detail='Part not found')
    return forecast_demand(db, part_id, horizon_weeks=horizon_weeks, demand_multiplier=demand_multiplier)

@router.get(
    '/suppliers/{supplier_id}/lead-time',
    summary="Estimate a supplier's lead time",
    tags=['resource-planning'],
)
def supplier_lead_time(supplier_id: int, part_id: Optional[int] = None, db: Session = Depends(get_db)):
    sup = db.get(Supplier, supplier_id)
    if not sup:
        raise HTTPException(status_code=404, detail='Supplier not found')
    return forecast_lead_time(db, supplier_id, part_id)
