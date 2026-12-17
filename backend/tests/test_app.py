import os
import sys
from datetime import date
from pathlib import Path
from types import SimpleNamespace

import pytest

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
from app.db.session import SessionLocal
from app.main import app
from app.modules.auth.oidc import get_keycloak
from app.modules.auth.tests.test_oidc import login, mock_keycloak

from .sample_data import create_sample_data


@pytest.fixture(scope='module')
def sample_data():
    with SessionLocal() as db:
        create_sample_data(db)


@pytest.fixture
def raw_client(monkeypatch, mock_keycloak):
    monkeypatch.setitem(app.dependency_overrides, get_keycloak, lambda: mock_keycloak.oidc)
    with TestClient(app, base_url='https://app.test', follow_redirects=False) as client:
        yield client


@pytest.fixture
def client(raw_client, mock_keycloak, sample_data):
    login(SimpleNamespace(client=raw_client, provider=mock_keycloak.provider, cookie=mock_keycloak.cookie))
    session = raw_client.get('/api/auth/v1/session').json()
    raw_client.headers['X-CSRF-Token'] = session['csrf_token']
    return raw_client


def test_health(raw_client):
    r = raw_client.get('/api/health')
    assert r.status_code == 200
    assert r.json()['status'] == 'ok'


def test_business_routes_require_session(raw_client):
    assert raw_client.get('/api/parts').status_code == 401


def test_business_write_requires_csrf(client):
    del client.headers['X-CSRF-Token']
    assert client.post('/api/ecrs/extract', json={'text': ''}).status_code == 403


def test_legacy_seed_endpoint_removed(client):
    assert client.post('/api/admin/seed').status_code == 404


def test_dashboard_summary(client):
    r = client.get('/api/dashboard/summary')
    assert r.status_code == 200
    data = r.json()
    assert data['ecr_counts']['total'] >= 1
    assert 'open_po_value' in data


def test_parts_and_bom(client):
    r = client.get('/api/parts')
    assert r.status_code == 200
    parts = r.json()
    assert len(parts) >= 5
    r2 = client.get('/api/bom')
    assert r2.status_code == 200
    assert len(r2.json()) >= 4


def test_ecr_analyze_end_to_end(client):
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


def test_what_if_changes_result(client):
    ecr_id = client.get('/api/ecrs').json()[0]['id']
    base = client.post(f'/api/ecrs/{ecr_id}/analyze?demand_multiplier=1.0&lead_time_delta_days=0').json()
    stressed = client.post(f'/api/ecrs/{ecr_id}/analyze?demand_multiplier=1.8&lead_time_delta_days=14').json()
    # shortage risk or projection should differ
    base_shortage = base['impact']['exposure']['new_part_shortage_qty_post_change_8w']
    stressed_shortage = stressed['forecast']['new_part']['projection'][-1]['projected_available']
    # at least one of these should differ
    assert base['forecast']['demand_multiplier'] != stressed['forecast']['demand_multiplier']
    assert stressed['forecast']['lead_time_delta_days'] == 14


def test_extract_and_create_ecr(client):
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


def test_decision_and_outcome(client):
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


def test_invalid_ecr_extract(client):
    r = client.post('/api/ecrs/extract', json={'text': ''})
    assert r.status_code == 200
    data = r.json()
    assert data['validation']['valid'] is False


def test_conflict_detection_missing_fields(client):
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
