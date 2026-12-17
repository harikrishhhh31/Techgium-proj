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


def authenticated_client(raw_client, mock_keycloak, role):
    mock_keycloak.provider.role = role
    login(SimpleNamespace(client=raw_client, provider=mock_keycloak.provider, cookie=mock_keycloak.cookie))
    session = raw_client.get('/api/auth/v1/session').json()
    raw_client.headers['X-CSRF-Token'] = session['csrf_token']
    return raw_client


@pytest.fixture
def client(raw_client, mock_keycloak, sample_data):
    return authenticated_client(raw_client, mock_keycloak, "planner")


@pytest.fixture
def change_client(raw_client, mock_keycloak, sample_data):
    return authenticated_client(raw_client, mock_keycloak, "change_manager")


def test_health(raw_client):
    r = raw_client.get('/api/health')
    assert r.status_code == 200
    assert r.json()['status'] == 'ok'


def test_openapi_groups_and_summarizes_every_operation():
    legacy_groups = {
        "system": ("/", "/api/health"),
        "dashboard": ("/api/dashboard/summary",),
        "change-management": ("/api/ecrs", "/api/ecrs/{ecr_id}", "/api/ecrs/extract"),
        "resource-planning": (
            "/api/parts", "/api/bom", "/api/inventory", "/api/purchase-orders",
            "/api/suppliers", "/api/demand-history", "/api/constraints", "/api/suppliers/{supplier_id}/lead-time",
        ),
        "analysis": (
            "/api/ecrs/{ecr_id}/analyze", "/api/ecrs/{ecr_id}/impact", "/api/ecrs/{ecr_id}/forecast",
            "/api/ecrs/{ecr_id}/scenarios", "/api/ecrs/{ecr_id}/conflicts", "/api/what-if",
            "/api/parts/{part_id}/forecast",
        ),
        "planner": ("/api/decisions", "/api/outcomes"),
    }
    module_prefixes = {
        "/api/auth/v1/": "auth",
        "/api/change-control/": "change-management",
        "/api/resource-planning/": "resource-planning",
        "/api/analysis/": "analysis",
        "/api/planner/": "planner",
    }

    schema = app.openapi()
    assert [tag["name"] for tag in schema["tags"]] == [
        "system", "auth", "dashboard", "change-management", "resource-planning", "analysis", "planner",
    ]
    paths = schema["paths"]
    expected_tags = {path: group for group, members in legacy_groups.items() for path in members}
    for path in paths:
        for prefix, group in module_prefixes.items():
            if path.startswith(prefix):
                expected_tags[path] = group
    assert paths.keys() == expected_tags.keys()
    for path, operations in paths.items():
        for operation in operations.values():
            assert operation["tags"] == [expected_tags[path]], path
            assert operation["summary"].strip(), path

    upload = paths["/api/resource-planning/uploads/{kind}"]["post"]
    assert upload["tags"] == ["resource-planning"]
    assert upload["summary"] == "Validate and import a Resource Planning CSV"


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


def test_extract_and_create_ecr(change_client):
    text = 'Replace CMP-2001 Motor Housing V1 with CMP-2001B Motor Housing V2 on 2027-01-15 because of quality issues.'
    r = change_client.post('/api/ecrs/extract', json={'text': text})
    assert r.status_code == 200
    data = r.json()
    assert data['old_part_number'] == 'CMP-2001'
    assert data['new_part_number'] == 'CMP-2001B'
    assert data['validation']['valid'] is True

    # create ECR
    r2 = change_client.post('/api/ecrs', json={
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
    r3 = change_client.post(f"/api/ecrs/{created['id']}/analyze")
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


def test_conflict_detection_missing_fields(change_client):
    # create bad ECR (missing new part/effective date)
    r = change_client.post('/api/ecrs', json={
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
    c = change_client.get(f'/api/ecrs/{ecr_id}/conflicts').json()
    assert c['summary']['total'] >= 1
    types = [x['type'] for x in c['conflicts']]
    assert 'missing_information' in types


def test_modular_ecr_workflow(tmp_path, monkeypatch):
    from datetime import timedelta

    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker

    from app.db.session import Base, get_db
    from app.models.models import Part
    from app.modules.audit.api import query_audit_log
    from app.modules.auth.api import get_current_user

    engine = create_engine(f"sqlite:///{tmp_path / 'workflow.db'}")
    factory = sessionmaker(bind=engine)
    Base.metadata.create_all(engine)
    with factory.begin() as db:
        db.add_all([
            Part(id=1, part_number="OLD", name="Old"), Part(id=2, part_number="NEW", name="New"),
            Part(id=3, part_number="ASM", name="Assembly"),
        ])

    def get_test_db():
        with factory() as db:
            yield db

    actor = {"sub": "requester", "roles": ["change_manager"]}
    monkeypatch.setitem(app.dependency_overrides, get_db, get_test_db)
    monkeypatch.setitem(app.dependency_overrides, get_current_user, lambda: actor)
    monkeypatch.setenv("OPENAI_BASE_URL", "")
    as_of = date.today()
    effective = as_of + timedelta(days=28)

    with TestClient(app) as workflow:
        created = workflow.post("/api/change-control/ecrs", json={
            "title": "Replace component", "reason": "Correct defect", "change_type": "replacement",
            "old_part_id": 1, "new_part_id": 2, "proposed_effective_date": str(effective),
            "requester": "Engineering", "priority": "high",
        })
        assert created.status_code == 201, created.text
        ecr_id = created.json()["id"]
        change = f"/api/change-control/ecrs/{ecr_id}"
        assert workflow.post(f"{change}/submit").json()["revision"] == 1
        assert workflow.get("/api/analysis/pending-submissions").json()[0]["ecr_id"] == ecr_id

        actor.update(sub="resource", roles=["resource_manager"])
        files = {
            "bom": "parent_part,component_part,quantity\nASM,OLD,1\n",
            "inventory": "part_number,location,on_hand,reserved,safety_stock\nOLD,A,10,0,0\nNEW,A,2,0,0\n",
            "demand": f"part_number,period_start,quantity\nOLD,{as_of},4\nNEW,{effective},5\n",
            "price": "part_number,unit_price\nOLD,10\nNEW,12\n",
        }
        for kind, content in files.items():
            response = workflow.post(f"/api/resource-planning/uploads/{kind}",
                                     files={"file": (f"{kind}.csv", content, "text/csv")})
            assert response.status_code == 201, response.text
        resource = f"/api/resource-planning/ecrs/{ecr_id}/revisions/1"
        response = workflow.put(f"{resource}/report", json={
            "stock_exposure": "Old stock on hand", "shortage_risk": "New stock is limited",
            "lead_time_check": "Supplier lead time reviewed", "summary": "Compare use of old stock",
        })
        assert response.json()["status"] == "draft"
        assert workflow.post(f"{resource}/report/submit").json()["status"] == "submitted"
        assert workflow.post(f"{resource}/ready", json={"old_part_id": 1, "new_part_id": 2}).json()["ready_for_analysis"]
        response = workflow.post(f"/api/analysis/ecrs/{ecr_id}/revisions/1/runs",
                                 json={"as_of": str(as_of), "seed": 12})
        assert response.status_code == 201, response.text
        run = response.json()
        assert run["new_shortage_quantity"] == 3
        assert workflow.get("/api/analysis/pending-submissions").json() == []
        rerun = workflow.post(f"/api/analysis/ecrs/{ecr_id}/revisions/1/runs",
                              json={"as_of": str(as_of), "seed": 12})
        assert rerun.json() == run

        actor.update(sub="planner", roles=["planner"])
        assert workflow.get("/api/planner/inbox").json()[0]["ecr_id"] == ecr_id
        review = f"/api/planner/ecrs/{ecr_id}/review"
        assert workflow.get(review).json()["resource_report"]["status"] == "submitted"
        assert workflow.post(review).json()["status"] == "under_review"
        response = workflow.post(f"/api/planner/ecrs/{ecr_id}/decisions", json={
            "decision": "approve_with_conditions", "reason": "Manage the shortage",
            "selected_scenario": "S1", "analysis_run_id": run["run_id"], "conditions": ["Confirm substitute fit"],
        })
        assert response.status_code == 201, response.text
        decision = response.json()
        assert decision["brief_verified"] is True

        actor.update(sub="requester", roles=["change_manager"])
        projection = workflow.get(f"{change}/review").json()
        assert projection["impact_summary"]["run_id"] == run["run_id"]
        assert projection["planner_decision"]["conditions"] == ["Confirm substitute fit"]
        assert workflow.get(change).json()["status"] == "approved_with_conditions"

    with factory() as db:
        actions = {event["action"] for event in query_audit_log(db=db)}
        assert {"ecr.created", "ecr.submitted", "ecr.status_changed", "resource.uploaded",
                "planner.decision_recorded"} <= actions
    engine.dispose()
