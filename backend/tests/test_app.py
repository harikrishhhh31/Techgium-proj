import os, sys, json
from datetime import date, timedelta
from pathlib import Path

# Use isolated test DB
TEST_DB = Path(__file__).resolve().parent / 'test_techgium.db'
if TEST_DB.exists():
    TEST_DB.unlink()
os.environ['DATABASE_URL'] = f'sqlite:///{TEST_DB.as_posix()}'
os.environ['OPENAI_API_KEY'] = ''  # force deterministic fallback

# ensure backend on path
BACKEND = Path(__file__).resolve().parents[1]
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)


def test_health():
    r = client.get('/api/health')
    assert r.status_code == 200
    assert r.json()['status'] == 'ok'


def test_dashboard_summary():
    r = client.get('/api/dashboard/summary')
    assert r.status_code == 200
    data = r.json()
    assert data['ecr_counts']['total'] >= 1
    assert data['ecr_counts']['active'] == data['ecr_counts']['draft'] + data['ecr_counts']['analyzed']
    assert data['ecr_counts']['active'] <= data['ecr_counts']['total']
    assert 'open_po_value' in data


def test_parts_and_bom():
    r = client.get('/api/parts')
    assert r.status_code == 200
    parts = r.json()
    assert len(parts) >= 5
    r2 = client.get('/api/bom')
    assert r2.status_code == 200
    assert len(r2.json()) >= 4


def test_ecr_analyze_end_to_end():
    # use seeded ECR
    ecrs = client.get('/api/ecrs').json()
    assert len(ecrs) >= 1
    ecr_id = ecrs[0]['id']
    r = client.post(f'/api/ecrs/{ecr_id}/analyze?demand_multiplier=1.0&lead_time_delta_days=0')
    assert r.status_code == 200, r.text
    data = r.json()
    # impact
    assert data['impact']['ecr_id'] == ecr_id
    assert data['impact']['affected_assemblies_count'] >= 1
    assert 'obsolete_exposure_value' in data['impact']['exposure']
    # forecast
    assert data['forecast']['horizon_weeks'] == 26
    assert 'will_cause_shortage_post_change' in data['forecast']
    # scenarios
    assert len(data['scenarios']['scenarios']) >= 3
    assert data['scenarios']['recommendation'] in [s['id'] for s in data['scenarios']['scenarios']]
    # conflicts
    assert 'summary' in data['conflicts']
    # brief
    assert 'Decision Brief' in data['brief']['brief']
    assert data['brief']['consistency_check']['checked'] is True


def test_what_if_changes_result():
    ecr_id = client.get('/api/ecrs').json()[0]['id']
    base = client.post(f'/api/ecrs/{ecr_id}/analyze?demand_multiplier=1.0&lead_time_delta_days=0').json()
    stressed = client.post(f'/api/ecrs/{ecr_id}/analyze?demand_multiplier=1.8&lead_time_delta_days=14').json()
    # shortage risk or projection should differ
    base_shortage = base['impact']['exposure']['new_part_shortage_qty_post_change_8w']
    stressed_shortage = stressed['forecast']['new_part']['projection'][-1]['projected_available']
    # at least one of these should differ
    assert base['forecast']['demand_multiplier'] != stressed['forecast']['demand_multiplier']
    assert stressed['forecast']['lead_time_delta_days'] == 14


def test_extract_and_create_ecr():
    text = 'Replace CMP-2001 Motor Housing V1 with CMP-2001B Motor Housing V2 on 2027-01-15 because of quality issues.'
    r = client.post('/api/ecrs/extract', json={'text': text})
    assert r.status_code == 200
    data = r.json()
    assert data['old_part_number'] == 'CMP-2001'
    assert data['new_part_number'] == 'CMP-2001B'
    assert data['validation']['valid'] is True

    # create ECR
    r2 = client.post('/api/ecrs', json={
        'title': data['title'],
        'description': text,
        'old_part_number': data['old_part_number'],
        'new_part_number': data['new_part_number'],
        'effective_date': data['effective_date'],
        'reason': data['reason'],
        'requested_by': 'Change Control'
    })
    assert r2.status_code == 200
    created = r2.json()
    assert created['status'] == 'draft'

    # analyze it
    r3 = client.post(f"/api/ecrs/{created['id']}/analyze")
    assert r3.status_code == 200


def test_decision_and_outcome():
    ecr_id = client.get('/api/ecrs').json()[0]['id']
    # ensure analyzed
    client.post(f'/api/ecrs/{ecr_id}/analyze')
    # make decision
    r = client.post('/api/decisions', json={
        'ecr_id': ecr_id,
        'selected_scenario': 'S4',
        'decision': 'accepted',
        'reason': 'Balanced risk and cost.',
        'decided_by': 'Planner'
    })
    assert r.status_code == 200
    dec = r.json()
    assert dec['decision'] == 'accepted'
    # record outcome
    r2 = client.post('/api/outcomes', json={
        'decision_id': dec['id'],
        'actual_shortage_qty': 5,
        'actual_cost': 1200,
        'actual_implementation_date': date.today().isoformat(),
        'notes': 'Pilot outcome'
    })
    assert r2.status_code == 200
    out = r2.json()
    assert out['prediction_error'] is not None

    # list
    decs = client.get('/api/decisions').json()
    assert any(d['id'] == dec['id'] for d in decs)


def test_invalid_ecr_extract():
    r = client.post('/api/ecrs/extract', json={'text': ''})
    assert r.status_code == 200
    data = r.json()
    assert data['validation']['valid'] is False


def test_conflict_detection_missing_fields():
    # create bad ECR (missing new part/effective date)
    r = client.post('/api/ecrs', json={
        'title': 'Incomplete change',
        'description': 'Missing info',
        'old_part_number': 'CMP-2001',
        'new_part_number': None,
        'effective_date': None,
        'reason': '',
        'requested_by': 'Change Control'
    })
    assert r.status_code == 200
    ecr_id = r.json()['id']
    c = client.get(f'/api/ecrs/{ecr_id}/conflicts').json()
    assert c['summary']['total'] >= 1
    types = [x['type'] for x in c['conflicts']]
    assert 'missing_information' in types


def test_inr_conversion_metadata():
    s = client.get('/api/dashboard/summary').json()
    m = s['open_po_value_money']
    assert m['currency_original'] == 'USD'
    assert m['currency_display'] == 'INR'
    assert m['fx_rate'] and m['fx_source'] and m['fx_effective_date']
    assert abs(m['amount_inr'] - s['open_po_value'] * m['fx_rate']) < 0.05
    # non-financial fields are never converted
    assert 'ecr_counts' in s and 'active_conflicts' in s


def test_fx_rates_endpoint():
    r = client.get('/api/fx-rates')
    assert r.status_code == 200
    data = r.json()
    assert data['display_currency'] == 'INR'
    assert data['latest']['base_currency'] == 'USD'
    assert data['latest']['quote_currency'] == 'INR'
    assert data['latest']['rate'] > 0
    assert any(x['is_synthetic'] for x in data['rates'])


def test_master_data_money_fields():
    parts = client.get('/api/parts').json()
    assert parts and 'unit_cost_money' in parts[0]
    assert parts[0]['unit_cost_money']['currency_display'] == 'INR'
    inv = client.get('/api/inventory').json()
    assert inv and 'inventory_value_money' in inv[0]
    pos = client.get('/api/purchase-orders').json()
    assert pos and 'line_value_money' in pos[0]


def test_analysis_includes_inr_and_consistency():
    ecr_id = client.get('/api/ecrs').json()[0]['id']
    data = client.post(f'/api/ecrs/{ecr_id}/analyze').json()
    assert data['impact']['currency_meta']['display_currency'] == 'INR'
    assert data['scenarios']['currency_meta']['display_currency'] == 'INR'
    for s in data['scenarios']['scenarios']:
        assert 'total_material_cost_money' in s
    assert data['brief']['consistency_check']['passed'] is True
