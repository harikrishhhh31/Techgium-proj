import json
import re
from datetime import date
from typing import Dict, Any, Optional, List
from sqlalchemy.orm import Session
from app.core.config import settings
from app.models.models import Part, EngineeringChangeRequest
import httpx

EXTRACTION_SCHEMA = {
    'type': 'object',
    'properties': {
        'title': {'type': 'string'},
        'old_part_number': {'type': ['string','null']},
        'new_part_number': {'type': ['string','null']},
        'effective_date': {'type': ['string','null'], 'description': 'YYYY-MM-DD'},
        'reason': {'type': ['string','null']},
        'priority': {'type': ['string','null'], 'description': 'Low, Medium, High or Critical'},
        'risk_notes': {'type': ['string','null']},
        'constraints': {'type': 'array', 'items': {'type': 'string'}},
        'updates': {
            'type': 'object',
            'description': 'Only fields the text explicitly asks to change, set or update. These override existing form values.',
            'properties': {
                'title': {'type': ['string','null']},
                'old_part_number': {'type': ['string','null']},
                'new_part_number': {'type': ['string','null']},
                'effective_date': {'type': ['string','null'], 'description': 'YYYY-MM-DD'},
                'reason': {'type': ['string','null']},
                'priority': {'type': ['string','null'], 'description': 'Low, Medium, High or Critical'},
                'risk_notes': {'type': ['string','null']},
                'description': {'type': ['string','null']},
            },
        },
    },
    'required': ['title','old_part_number','new_part_number','effective_date','reason','priority','risk_notes','constraints','updates']
}

PRIORITY_BY_KEY = {'critical': 'Critical', 'high': 'High', 'medium': 'Medium', 'low': 'Low'}

UPDATE_FIELD_ALIASES = {
    'title': 'title',
    'old part': 'old_part_number', 'old part number': 'old_part_number', 'old part no': 'old_part_number',
    'new part': 'new_part_number', 'new part number': 'new_part_number', 'new part no': 'new_part_number',
    'effective date': 'effective_date', 'date': 'effective_date',
    'reason': 'reason',
    'priority': 'priority',
    'description': 'description', 'desc': 'description',
    'risk factor': 'risk_notes', 'risk note': 'risk_notes', 'risk notes': 'risk_notes', 'risk': 'risk_notes',
}

IMPERATIVE = re.compile(
    r'\b(change|set|update|replace|make|adjust|modify|edit|correct|rewrite|put|bump|raise|lower|fill|enter)\b',
    re.IGNORECASE,
)

def _explicitly_requested(text: str, field: str) -> bool:
    """True only when the field is named next to an imperative verb (e.g. "change the risk factor to X")."""
    for alias, target in UPDATE_FIELD_ALIASES.items():
        if target != field:
            continue
        for match in re.finditer(re.escape(alias), text, re.IGNORECASE):
            if IMPERATIVE.search(text[max(0, match.start() - 50):match.end() + 50]):
                return True
    return False

def _find_part_by_number(db: Session, part_number: Optional[str]) -> Optional[Part]:
    if not part_number:
        return None
    return db.query(Part).filter(Part.part_number.ilike(part_number.strip())).first()

def _rule_based_extract(text: str, db: Session) -> Dict[str, Any]:
    # simple deterministic extraction
    text_clean = text.strip()
    # part numbers like CMP-2001B
    part_nums = re.findall(r'\b([A-Z]{2,4}-\d{3,5}[A-Z]?)\b', text_clean.upper())
    # also try to map by known part names/numbers present
    known_parts = db.query(Part).all()
    mentioned = []
    for p in known_parts:
        if p.part_number.upper() in text_clean.upper() or p.name.lower() in text_clean.lower():
            mentioned.append(p.part_number)
    # merge preserving order
    for pn in part_nums:
        if pn not in mentioned:
            mentioned.append(pn)
    old_p = mentioned[0] if len(mentioned) >= 1 else None
    new_p = mentioned[1] if len(mentioned) >= 2 else None
    # date
    date_match = re.search(r'(\d{4}-\d{2}-\d{2})', text_clean)
    eff = date_match.group(1) if date_match else None
    # reason heuristics
    reason = None
    m = re.search(
        r"(?:because\s+of|because|due\s+to|owing\s+to|on\s+account\s+of|as\s+a\s+result\s+of|"
        r"for\s+the\s+reason\s+(?:that|of)|in\s+view\s+of|given\s+that|reason\s*(?:is|was|[:\-])\s*)([^.\n]+)",
        text_clean, re.IGNORECASE,
    )
    if m:
        reason = m.group(1).strip(" :")
    # title
    title = text_clean.split('\n')[0][:120]
    if old_p and new_p:
        title = f'Replace {old_p} with {new_p}'
    # priority and risk notes
    pm = re.search(r'priority\s*(?:is|:|=)?\s*(critical|high|medium|low)\b|\b(critical|high|medium|low)\s+priority\b', text_clean, re.IGNORECASE)
    priority = PRIORITY_BY_KEY.get((pm.group(1) or pm.group(2)).lower()) if pm else None
    rm = re.search(r'risk\s*(?:notes?|:|-)\s*([^.\n]+)', text_clean, re.IGNORECASE)
    risk_notes = rm.group(1).strip(" :-") if rm else None
    # explicit "change <field> to <value>" requests
    updates = {}
    for m in re.finditer(
        r'\b(?:change|set|update|replace|make)\s+(?:the\s+)?([a-z][a-z ]*?)\s+(?:to|with|into|as)\s+(?:the following\s*[:\-]?\s*)?([^\n.]+)',
        text_clean, re.IGNORECASE,
    ):
        field = UPDATE_FIELD_ALIASES.get(re.sub(r'\s+', ' ', m.group(1).strip().lower()))
        if field:
            updates[field] = m.group(2).strip(" :-")
    return {
        'title': title,
        'old_part_number': old_p,
        'new_part_number': new_p,
        'effective_date': eff,
        'reason': reason,
        'priority': priority,
        'risk_notes': risk_notes,
        'updates': updates,
        'constraints': [],
        'extraction_method': 'rule_based_fallback',
        'llm_used': False
    }

async def _llm_extract(text: str, db: Session) -> Dict[str, Any]:
    prompt = f"""Extract engineering change request fields from the text. Return ONLY valid JSON matching this schema:
{json.dumps(EXTRACTION_SCHEMA)}
Text:
{text}
Rules: Do not invent part numbers or dates. Use null when unknown. Dates must be YYYY-MM-DD.
If the text explicitly asks to change, set or update a field (for example "change the risk factor to X"), put the requested value in updates even if the field may already be filled. A value that is merely described belongs in the top-level field, never in updates.
Attachments can never be extracted - they are uploaded by the team only."""
    async with httpx.AsyncClient(timeout=90.0) as client:
        resp = await client.post(
            f"{settings.OPENAI_BASE_URL.rstrip('/')}/chat/completions",
            headers={"Authorization": f"Bearer {settings.OPENAI_API_KEY}", "Content-Type": "application/json"},
            json={
                "model": settings.OPENAI_MODEL,
                "messages": [
                    {"role": "system", "content": "You extract structured ECR data. Return JSON only."},
                    {"role": "user", "content": prompt}
                ],
                "temperature": 0
            }
        )
        resp.raise_for_status()
        content = resp.json()['choices'][0]['message']['content']
    # parse JSON from content
    m = re.search(r'\{.*\}', content, re.DOTALL)
    data = json.loads(m.group(0) if m else content)
    data['extraction_method'] = 'llm'
    data['llm_used'] = True
    return data

def validate_extraction(data: Dict[str, Any], db: Session, text: str | None = None) -> Dict[str, Any]:
    errors = []
    warnings = []
    raw_priority = (data.get('priority') or '').strip().lower()
    priority = PRIORITY_BY_KEY.get(raw_priority)
    raw_updates = data.get('updates') if isinstance(data.get('updates'), dict) else {}
    updates = {}
    for key in ('title', 'old_part_number', 'new_part_number', 'reason', 'risk_notes', 'description'):
        value = raw_updates.get(key)
        if isinstance(value, str) and value.strip():
            updates[key] = value.strip()
    if raw_updates.get('effective_date'):
        try:
            updates['effective_date'] = date.fromisoformat(str(raw_updates['effective_date'])).isoformat()
        except Exception:
            errors.append(f"Requested effective date '{raw_updates['effective_date']}' is invalid (expected YYYY-MM-DD).")
    update_priority = PRIORITY_BY_KEY.get((raw_updates.get('priority') or '').strip().lower())
    if update_priority:
        updates['priority'] = update_priority
    if text:
        # The LLM may fill updates for plain descriptions; keep only explicit change requests.
        updates = {key: value for key, value in updates.items() if _explicitly_requested(text, key)}
    cleaned = {
        'title': (data.get('title') or '').strip() or 'Untitled ECR',
        'old_part_number': data.get('old_part_number'),
        'new_part_number': data.get('new_part_number'),
        'effective_date': data.get('effective_date'),
        'reason': data.get('reason'),
        'priority': priority,
        'risk_notes': (data.get('risk_notes') or '').strip() or None,
        'updates': updates,
        'constraints': data.get('constraints') or [],
        'extraction_method': data.get('extraction_method'),
        'llm_used': data.get('llm_used', False),
        'llm_error': data.get('llm_error'),
    }
    # validate parts exist
    old_part = _find_part_by_number(db, cleaned['old_part_number'])
    new_part = _find_part_by_number(db, cleaned['new_part_number'])
    if cleaned['old_part_number'] and not old_part:
        errors.append(f"Old part '{cleaned['old_part_number']}' not found in master data.")
    if cleaned['new_part_number'] and not new_part:
        errors.append(f"New part '{cleaned['new_part_number']}' not found in master data.")
    # validate date
    eff = None
    if cleaned['effective_date']:
        try:
            eff = date.fromisoformat(str(cleaned['effective_date']))
        except Exception:
            errors.append(f"Effective date '{cleaned['effective_date']}' is invalid (expected YYYY-MM-DD).")
            cleaned['effective_date'] = None
    if old_part and new_part and old_part.id == new_part.id:
        errors.append('Old and new part are the same.')
    cleaned['old_part_id'] = old_part.id if old_part else None
    cleaned['new_part_id'] = new_part.id if new_part else None
    cleaned['validation'] = {'valid': len(errors) == 0, 'errors': errors, 'warnings': warnings}
    return cleaned

async def extract_change_request(text: str, db: Session) -> Dict[str, Any]:
    if not text or not text.strip():
        return {'validation': {'valid': False, 'errors': ['Input text is empty.'], 'warnings': []}}
    try:
        if settings.OPENAI_API_KEY:
            data = await _llm_extract(text, db)
        else:
            data = _rule_based_extract(text, db)
    except Exception as e:
        # fallback to rule based
        data = _rule_based_extract(text, db)
        data['llm_error'] = str(e)
        data['llm_used'] = False
        data['extraction_method'] = 'rule_based_fallback_after_llm_error'
    return validate_extraction(data, db, text=text)

def _collect_numbers(obj, prefix='') -> Dict[str, float]:
    # collect numeric values for consistency checking
    nums = {}
    if isinstance(obj, dict):
        for k,v in obj.items():
            nums.update(_collect_numbers(v, f'{prefix}.{k}' if prefix else k))
    elif isinstance(obj, list):
        for i,v in enumerate(obj):
            nums.update(_collect_numbers(v, f'{prefix}[{i}]'))
    elif isinstance(obj, (int,float)) and not isinstance(obj, bool):
        nums[prefix] = float(obj)
    return nums

def _number_consistency_check(brief_text: str, source_payload: Dict[str, Any]) -> Dict[str, Any]:
    # extract numbers from brief (including decimals and percentages)
    brief_nums = [float(x.rstrip('%')) for x in re.findall(r'(?<![A-Za-z-])[-+]?\d+\.\d+|(?<![A-Za-z-])[-+]?\d+(?![A-Za-z-])', brief_text)]
    source_nums = set()
    for v in _collect_numbers(source_payload).values():
        source_nums.add(round(v,2))
        source_nums.add(round(v,4))
        source_nums.add(round(v,1))
        source_nums.add(float(int(v)))
    # allow small formatting differences; ignore small integers like ranks 1-4
    unverified = []
    for n in brief_nums:
        if n in (1,2,3,4,5,6,7,8,9,10,12,26,52): # common small ints / horizons
            continue
        # check if close to any source number
        ok = any(abs(n - s) <= 0.02 for s in source_nums) or any(abs(n - s*100) <= 0.2 for s in source_nums)
        if not ok:
            unverified.append(n)
    return {
        'checked': True,
        'brief_number_count': len(brief_nums),
        'unverified_numbers': unverified[:20],
        'passed': len(unverified) == 0,
        'note': 'Heuristic numeric consistency check; verifies brief numbers appear in source payloads.'
    }

def _template_brief(context: Dict[str, Any]) -> str:
    ecr = context.get('ecr', {})
    impact = context.get('impact', {})
    forecast = context.get('forecast', {})
    scenarios = context.get('scenarios', {})
    conflicts = context.get('conflicts', {})
    rec = scenarios.get('recommendation')
    ranked = scenarios.get('scenarios', [])
    rec_s = next((s for s in ranked if s['id']==rec), ranked[0] if ranked else None)
    lines = []
    lines.append(f"# Decision Brief - {ecr.get('ecr_number','ECR')}")
    lines.append("")
    lines.append("## Change Request")
    lines.append(f"- Title: {ecr.get('title')}")
    lines.append(f"- Old part: {impact.get('old_part',{}).get('part_number')} ({impact.get('old_part',{}).get('name')})")
    np = impact.get('new_part')
    lines.append(f"- New part: {np.get('part_number') if np else 'N/A'} ({np.get('name') if np else 'N/A'})")
    lines.append(f"- Effective date: {impact.get('effective_date')}")
    lines.append(f"- Reason: {ecr.get('reason')}")
    lines.append("")
    lines.append("## Impact Summary (from deterministic engine)")
    exp = impact.get('exposure',{})
    lines.append(f"- Affected assemblies (where-used): {impact.get('affected_assemblies_count')}")
    lines.append(f"- Old-part available inventory: {impact.get('inventory',{}).get('old_part',{}).get('available')}")
    lines.append(f"- Old-part open PO qty: {sum(p['open_qty'] for p in impact.get('open_purchase_orders',{}).get('old_part',[]))}")
    lines.append(f"- Demand before effectivity (old part): {impact.get('demand',{}).get('demand_before_effectivity')}")
    lines.append(f"- Obsolete exposure qty/value: {exp.get('obsolete_exposure_qty')} / ")
    lines.append(f"- New-part shortage qty (8w post-change): {exp.get('new_part_shortage_qty_post_change_8w')} (risk {exp.get('new_part_shortage_risk_8w')})")
    lines.append("")
    lines.append("## Forecast (from forecasting engine)")
    lines.append(f"- Will cause post-change shortage: {forecast.get('will_cause_shortage_post_change')}")
    lines.append(f"- Predicted shortage week: {forecast.get('predicted_shortage_week')}")
    lines.append(f"- Old-part pre-change shortage week: {forecast.get('old_part_pre_change_shortage_week')}")
    fm = forecast.get('evaluation',{}).get('forecast_metrics',{})
    if fm:
        lines.append("- Forecast metrics (holdout):")
        for k,v in fm.items():
            lines.append(f"  - {k}: MAE={v.get('mae')}, RMSE={v.get('rmse')}, MAPE%={v.get('mape_percent')}")
    else:
        lines.append("- Forecast metrics: not available (insufficient history).")
    lines.append("")
    lines.append("## Conflicts")
    summ = conflicts.get('summary',{})
    lines.append(f"- Total: {summ.get('total',0)} (High {summ.get('high',0)}, Medium {summ.get('medium',0)}, Low {summ.get('low',0)})")
    for c in conflicts.get('conflicts',[])[:5]:
        lines.append(f"  - [{c['severity'].upper()}] {c['type']}: {c['description']}")
    lines.append("")
    lines.append("## Recommended Scenario")
    if rec_s:
        lines.append(f"- Recommendation: {rec_s['id']} - {rec_s['name']} (score {rec_s['score']})")
        lines.append(f"- Proposed effective date: {rec_s.get('proposed_effective_date')}")
        lines.append(f"- Total material cost: ")
        lines.append(f"- Obsolete cost: ")
        lines.append(f"- Expedite cost: ")
        lines.append(f"- Cancel cost: ")
        lines.append(f"- Inventory exposure qty: {rec_s.get('inventory_exposure_qty')}")
        lines.append(f"- Shortage probability: {rec_s.get('shortage_probability')}")
        lines.append(f"- Feasibility score: {rec_s.get('feasibility_score')}")
        lines.append(f"- Actions: {', '.join(rec_s.get('actions',[]))}")
        lines.append(f"- Rationale: {rec_s.get('notes')}")
    else:
        lines.append("- No scenario available.")
    lines.append("")
    lines.append("## Alternatives")
    for s in ranked[1:]:
        lines.append(f"- {s['id']} {s['name']}: cost , shortage prob {s['shortage_probability']}, feasibility {s['feasibility_score']}, score {s['score']}")
    lines.append("")
    lines.append("## Why this recommendation")
    if rec_s:
        lines.append(f"Scenario {rec_s['id']} ranked highest using the deterministic weighted score ({scenarios.get('ranking_method')}). It balances shortage risk, cost, feasibility, and supplier/implementation risk based on calculated impact and forecast outputs.")
    lines.append("")
    lines.append("## Confidence / Limitations")
    lines.append("- Numbers shown are from deterministic impact/optimization engines and the forecasting model outputs.")
    lines.append("- Forecast metrics are holdout estimates on synthetic history; real-world accuracy may differ.")
    lines.append("- This brief was generated using a deterministic template (no LLM key configured) or LLM summarization constrained to source numbers.")
    return "\n".join(lines)

async def generate_decision_brief(context: Dict[str, Any]) -> Dict[str, Any]:
    source_payload = {
        'impact': context.get('impact'),
        'forecast': context.get('forecast'),
        'scenarios': context.get('scenarios'),
        'conflicts': context.get('conflicts'),
        'ecr': context.get('ecr')
    }
    llm_used = False
    brief = None
    llm_error = None
    if settings.OPENAI_API_KEY:
        try:
            # LLM summarizes but must include numbers from payload; we instruct strictly
            prompt = (
                "Write a decision brief for an engineering change. You MUST NOT calculate or invent any numbers. "
                "Use ONLY the numbers provided in the JSON payload. If a number is not in payload, do not mention it. "
                "Include: recommended scenario, alternatives, cost trade-offs, shortage risks, inventory implications, conflicts, forecast confidence, reasons.\n\n"
                f"PAYLOAD:\n{json.dumps(source_payload, default=str)[:12000]}"
            )
            async with httpx.AsyncClient(timeout=90.0) as client:
                resp = await client.post(
                    f"{settings.OPENAI_BASE_URL.rstrip('/')}/chat/completions",
                    headers={"Authorization": f"Bearer {settings.OPENAI_API_KEY}", "Content-Type": "application/json"},
                    json={
                        "model": settings.OPENAI_MODEL,
                        "messages": [
                            {"role": "system", "content": "You are a supply chain decision brief writer. Never invent numbers. Only use numbers from payload."},
                            {"role": "user", "content": prompt}
                        ],
                        "temperature": 0.2
                    }
                )
                resp.raise_for_status()
                brief = resp.json()['choices'][0]['message']['content']
                llm_used = True
        except Exception as e:
            llm_error = str(e)
            brief = _template_brief(context)
    else:
        brief = _template_brief(context)

    consistency = _number_consistency_check(brief, source_payload)
    # If LLM produced unverified numbers, fall back to template
    if llm_used and not consistency['passed']:
        fallback = _template_brief(context)
        return {
            'brief': fallback,
            'llm_used': False,
            'llm_attempted': True,
            'llm_error': 'LLM brief failed number-consistency check; deterministic template used instead.',
            'consistency_check': consistency,
            'fallback_used': True
        }
    return {
        'brief': brief,
        'llm_used': llm_used,
        'llm_error': llm_error,
        'consistency_check': consistency,
        'fallback_used': (not llm_used)
    }
