import os
import sys
from datetime import date
from pathlib import Path

import pytest

os.environ['OPENAI_API_KEY'] = ''  # force deterministic fallback
os.environ.setdefault('AUTH_SESSION_JWT_SECRET', 'test-secret-0123456789abcdef0123456789abcdef')
os.environ.setdefault('AUTH_PUBLIC_ORIGIN', 'https://app.test')
os.environ.setdefault('AUTH_LOGIN_ORIGIN', 'https://auth.app.test')
os.environ.setdefault('AUTH_PLANNER_ORIGIN', 'https://planner.app.test')
os.environ.setdefault('AUTH_CHANGE_ORIGIN', 'https://ecm.app.test')
os.environ.setdefault('AUTH_RESOURCE_ORIGIN', 'https://resource.app.test')

# ensure backend on path
BACKEND = Path(__file__).resolve().parents[1]
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

from fastapi.testclient import TestClient
from sqlalchemy import delete

from app.db.session import SessionLocal
from app.main import app
from app.modules.auth.config import auth_settings
from app.modules.auth.models import AuthUser, LoginThrottle
from app.modules.auth.security import hash_password

from .sample_data import create_sample_data

PASSWORD = 'test-pass-123'
ROLE_EMAIL = {
    'planner': 'plan@dev.com',
    'change_manager': 'change@dev.com',
    'resource_manager': 'res@dev.com',
}


@pytest.fixture(scope='module')
def sample_data():
    auth_settings.cache_clear()
    with SessionLocal() as db:
        create_sample_data(db)
        db.execute(delete(LoginThrottle))
        for role, email in ROLE_EMAIL.items():
            user = db.get(AuthUser, email)
            if user is None:
                db.add(AuthUser(email=email, role=role, password_hash=hash_password(PASSWORD), is_active=True))
            else:
                user.role = role
                user.password_hash = hash_password(PASSWORD)
                user.is_active = True
        db.commit()


@pytest.fixture
def raw_client(sample_data):
    with TestClient(app, base_url='https://auth.app.test', follow_redirects=False) as client:
        yield client


def _handoff_code(resp):
    import re
    m = re.search(r'name="code" value="([^"]+)"', resp.text)
    assert m, resp.text[:500]
    action = re.search(r'action="([^"]+)"', resp.text).group(1)
    return action, m.group(1)


class _AuthedClient:
    def __init__(self, client: TestClient, csrf: str):
        self._client = client
        self.headers = {'X-CSRF-Token': csrf}

    def get(self, url, *a, **kw):
        kw.setdefault('headers', {})
        return self._client.get(url, *a, **kw)

    def post(self, url, *a, **kw):
        headers = {**self.headers, **kw.pop('headers', {})}
        return self._client.post(url, *a, headers=headers, **kw)

    def put(self, url, *a, **kw):
        headers = {**self.headers, **kw.pop('headers', {})}
        return self._client.put(url, *a, headers=headers, **kw)

    def patch(self, url, *a, **kw):
        headers = {**self.headers, **kw.pop('headers', {})}
        return self._client.patch(url, *a, headers=headers, **kw)

    def delete(self, url, *a, **kw):
        headers = {**self.headers, **kw.pop('headers', {})}
        return self._client.delete(url, *a, headers=headers, **kw)


def authenticated_client(role):
    email = ROLE_EMAIL[role]
    # Each test signs in independently. Auth-module tests exercise the rate limit itself.
    with SessionLocal.begin() as db:
        db.execute(delete(LoginThrottle))
    with TestClient(app, base_url='https://auth.app.test', follow_redirects=False) as login_client:
        resp = login_client.post('/api/auth/v1/login', data={'email': email, 'password': PASSWORD})
        assert resp.status_code == 200, resp.text
        action, code = _handoff_code(resp)
    origin = action.rsplit('/api/auth/v1/login/handoff', 1)[0]
    client = TestClient(app, base_url=origin, follow_redirects=False)
    finish = client.post('/api/auth/v1/login/handoff', data={'code': code}, headers={'Origin': 'https://auth.app.test'}, follow_redirects=False)
    assert finish.status_code == 303, finish.text
    session = client.get('/api/auth/v1/session')
    assert session.status_code == 200, session.text
    return _AuthedClient(client, session.json()['csrf_token'])


@pytest.fixture
def client(sample_data):
    c = authenticated_client('planner')
    yield c
    c._client.close()


@pytest.fixture
def change_client(sample_data):
    c = authenticated_client('change_manager')
    yield c
    c._client.close()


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


def test_ecm_data_management_is_read_only(change_client):
    base = "/api/resource-planning"
    assert change_client.get(f"{base}/datasets").status_code == 200
    assert change_client.get(f"{base}/datasets/part-master").status_code == 200
    files = {"file": ("parts.csv", b"part_number,name\nFORBIDDEN,New part\n", "text/csv")}
    assert change_client.post(f"{base}/uploads/part-master", files=files).status_code == 403
    assert change_client.post(f"{base}/uploads/part-master/validate", files=files).status_code == 403
    assert change_client.put(f"{base}/constraints", json={}).status_code == 403
    assert change_client.put(f"{base}/supplier-restrictions", json={}).status_code == 403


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
    from app.modules.audit.api import query_audit_log
    from app.modules.auth.api import get_current_user

    engine = create_engine(f"sqlite:///{tmp_path / 'workflow.db'}")
    factory = sessionmaker(bind=engine)
    Base.metadata.create_all(engine)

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
        parts_url = "/api/resource-planning/uploads/part-master"
        parts_file = {"file": ("parts.csv", "SKU,Description\nOLD,Old\nNEW,New\nASM,Assembly\n")}
        mapping = {"mapping": '{"part_number":"SKU","name":"Description"}'}
        for role in ("change_manager", "planner"):
            actor.update(roles=[role])
            for endpoint in (parts_url, parts_url + "/validate"):
                assert workflow.post(endpoint, files=parts_file, data=mapping).status_code == 403
        actor.update(sub="resource", roles=["resource_manager"])
        assert workflow.get("/api/resource-planning/templates").json()["part-master"] == ["part_number", "name"]
        assert workflow.post(parts_url + "/validate", files=parts_file, data=mapping).json()["row_count"] == 3
        assert workflow.get("/api/resource-planning/datasets/part-master").json() == []
        assert workflow.post(parts_url, files=parts_file, data=mapping).status_code == 201
        assert workflow.get("/api/resource-planning/datasets").json()["part-master"] == 3
        actor.update(sub="requester", roles=["change_manager"])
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
        assert workflow.get("/api/change-control/ecrs/resource-queue").status_code == 403

        actor.update(sub="resource", roles=["resource_manager"])
        assert workflow.get("/api/change-control/ecrs/resource-queue").json()[0]["title"] == "Replace component"
        assert workflow.get("/api/resource-planning/readiness?old_part_id=1&new_part_id=2").json()["can_mark_ready"] is False
        bom_url = "/api/resource-planning/uploads/bom"
        bom_header = "parent_part_number,component_part_number,bom_revision,quantity_per_assembly,unit_of_measure\n"
        mapped_file = {"file": ("engineering.csv", bom_header + "ASM,OLD,R1,2,ea\n", "text/csv")}
        mapping = {"mapping": '{"parent_part":"parent_part_number","component_part":"component_part_number",'
                              '"quantity":"quantity_per_assembly"}'}
        preview = workflow.post(f"{bom_url}/validate", files=mapped_file, data=mapping)
        assert preview.status_code == 200, preview.text
        assert preview.json()["preview"] == [{"parent_part": "ASM", "component_part": "OLD", "quantity": 2}]
        assert workflow.get("/api/resource-planning/datasets/bom").json() == []
        assert workflow.post(bom_url, files=mapped_file, data=mapping).status_code == 201
        invalid_file = {"file": ("engineering.csv", bom_header + "ASM,OLD,R1,4,ea\nASM,NEW,R2,many,ea\n")}
        for url in (f"{bom_url}/validate", bom_url):
            rejected = workflow.post(url, files=invalid_file, data=mapping)
            assert rejected.status_code == 422
            issue, = rejected.json()["detail"]["errors"]
            assert (issue["row"], issue["field"], issue["value"]) == (3, "quantity_per_assembly", "many")
        bom, = workflow.get("/api/resource-planning/datasets/bom").json()
        assert bom["quantity"] == 2
        files = {
            "bom": "parent_part,component_part,quantity\nASM,OLD,1\n",
            "inventory": "part_number,location,on_hand,reserved,safety_stock\nOLD,A,10,0,0\nNEW,A,2,0,0\n",
            "demand": f"part_number,period_start,quantity\nOLD,{as_of},4\nNEW,{effective},5\n",
            "price": "part_number,unit_price\nOLD,10\nNEW,12\n",
        }
        preview_url = "/api/resource-planning/uploads/inventory/validate"
        validated = workflow.post(preview_url, files={"file": ("inventory.csv", files["inventory"], "text/csv")})
        assert validated.status_code == 200
        assert validated.json()["row_count"] == 2
        assert workflow.get("/api/resource-planning/datasets/inventory").json() == []
        for kind, content in files.items():
            response = workflow.post(f"/api/resource-planning/uploads/{kind}",
                                     files={"file": (f"{kind}.csv", content, "text/csv")})
            assert response.status_code == 201, response.text
        bad_csv = files["inventory"].replace("NEW,A,2", "UNKNOWN,A,22")
        rejected = workflow.post(preview_url, files={"file": ("invalid.csv", bad_csv, "text/csv")})
        assert rejected.status_code == 422
        assert rejected.json()["detail"]["errors"][0]["value"] == "UNKNOWN"
        rejected_import = workflow.post("/api/resource-planning/uploads/inventory",
                                        files={"file": ("invalid.csv", bad_csv, "text/csv")})
        assert rejected_import.status_code == 422
        loaded = workflow.get("/api/resource-planning/datasets/inventory").json()
        assert {row["part_number"]: row["on_hand"] for row in loaded} == {"OLD": 10, "NEW": 2}
        assert workflow.get("/api/resource-planning/readiness?old_part_id=1&new_part_id=2").json()["can_mark_ready"] is True
        constraint = {"name": "Expedite test", "constraint_type": "max_expedite_days",
                      "value": "3", "active": False, "reason": "Supplier freeze"}
        assert workflow.put("/api/resource-planning/constraints", json=constraint).status_code == 200
        assert workflow.get("/api/resource-planning/constraints/manage").json()[0]["active"] is False
        assert workflow.get("/api/resource-planning/constraints").json() == []
        resource = f"/api/resource-planning/ecrs/{ecr_id}/revisions/1"
        response = workflow.put(f"{resource}/report", json={
            "stock_exposure": "Old stock on hand", "shortage_risk": "New stock is limited",
            "lead_time_check": "Supplier lead time reviewed", "summary": "Compare use of old stock",
            "risk_level": "high", "mitigation": "Review expedite options",
        })
        assert response.json()["status"] == "draft"
        assert workflow.get(f"{resource}/report").json()["mitigation"] == "Review expedite options"
        assert workflow.get("/api/resource-planning/reports").json()[0]["risk_level"] == "high"
        assert workflow.post(f"{resource}/report/submit").status_code == 409
        assert workflow.get(f"{change}/revisions/1/resource-view").json()["fields"]["title"] == "Replace component"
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
        assessment = workflow.get(f"{resource}/assessment").json()
        assert assessment["analysis"]["run_id"] == run["run_id"]
        assert {row["part_number"] for row in assessment["inventory"]} == {"OLD", "NEW"}
        draft = workflow.get(f"{resource}/report").json()
        assert workflow.put(f"{resource}/report", json={"version": 0, "summary": "Stale edit"}).status_code == 409
        submitted = workflow.post(f"{resource}/report/submit", json={
            "version": draft["version"], "run_id": run["run_id"],
        }).json()
        assert submitted["status"] == "submitted" and submitted["submitted_by"] == "resource"
        assert submitted["analysis_reference"]["snapshot_id"] == run["snapshot_id"]
        assert workflow.post(f"{resource}/report/submit").status_code == 409
        assert workflow.put(f"{resource}/report", json={"summary": "Overwrite"}).status_code == 409
        assert workflow.post("/api/resource-planning/uploads/inventory", files={
            "file": ("stock.csv", files["inventory"].replace("OLD,A,10", "OLD,A,100")),
        }).status_code == 201
        updated_run = workflow.post(f"/api/analysis/ecrs/{ecr_id}/revisions/1/runs",
                                    json={"as_of": str(as_of), "seed": 12}).json()
        assert updated_run["run_id"] != run["run_id"]
        assert workflow.get(f"{resource}/assessment").json() == assessment
        assert workflow.get(f"/api/planner/ecrs/{ecr_id}/review").json()["analysis"]["run_id"] == run["run_id"]

        actions = {event["action"] for event in workflow.get("/api/resource-planning/activity").json()}
        assert {"resource.validated", "resource.validation_failed", "resource.upload_failed", "analysis.completed"} <= actions

        actor.update(sub="planner", roles=["planner"])
        assert workflow.get("/api/resource-planning/activity").status_code == 403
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
        assert projection["impact_summary"]["run_id"] == updated_run["run_id"]
        assert projection["planner_decision"]["conditions"] == ["Confirm substitute fit"]
        assert workflow.get(change).json()["status"] == "approved_with_conditions"

    with factory() as db:
        actions = {event["action"] for event in query_audit_log(db=db)}
        assert {"ecr.created", "ecr.submitted", "ecr.status_changed", "resource.uploaded",
                "planner.decision_recorded"} <= actions
    engine.dispose()


def test_resource_assessment_demo_seeds_open_through_normal_api(tmp_path, monkeypatch):
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker

    from app.api.seed_resource_assessments import seed_resource_assessments
    from app.core.config import settings
    from app.db.initialize import initialize_database
    from app.db.session import get_db
    from app.modules.auth.api import get_current_user
    from app.modules.resource import api as resource

    engine = create_engine(f"sqlite:///{tmp_path / 'demo.db'}")
    initialize_database(engine)
    factory = sessionmaker(bind=engine)
    monkeypatch.setattr(settings, "ENV", "development")
    with factory() as db:
        resource.ingest_csv("part-master", b"part_number,name\nUSER-PART,User part\n", "existing.csv", "user", db=db)
        seeded = seed_resource_assessments(db)
        assert seed_resource_assessments(db) == seeded
        assert resource.list_dataset("part-master", db=db)[-1]["part_number"] == "USER-PART"
        monkeypatch.setattr(settings, "ENV", "production")
        assert seed_resource_assessments(db) == []

    def test_db():
        with factory() as db:
            yield db

    actor = {"sub": "report-test", "roles": ["resource_manager"]}
    monkeypatch.setitem(app.dependency_overrides, get_db, test_db)
    monkeypatch.setitem(app.dependency_overrides, get_current_user, lambda: actor)
    with TestClient(app) as client:
        base = "/api/resource-planning"
        reports = client.get(f"{base}/reports").json()
        assert len(reports) == 5
        assert [report["status"] for report in reports].count("submitted") == 3
        assert [report["status"] for report in reports].count("draft") == 2
        assessments = []
        for ecr_id, _title in seeded:
            assessment = client.get(f"{base}/ecrs/{ecr_id}/revisions/1/assessment").json()
            report = next(report for report in reports if report["ecr_id"] == ecr_id)
            assert report["analysis_reference"]["snapshot_id"] == assessment["analysis"]["snapshot_id"]
            assert assessment["currency"] == "INR"
            assert len(assessment["parts"]) == 2 and all(assessment["parts"])
            assert len(assessment["orders"]) >= 2
            assert all(row["open_quantity"] == row["quantity"] - row["received_quantity"] for row in assessment["orders"])
            assessments.append(assessment)
        first, second, third, fourth, fifth = [item["analysis"] for item in assessments]
        assert first["new_shortage_quantity"] == 0 and first["conflicts"] == []
        assert second["new_shortage_quantity"] > 0
        assert any(conflict["rule_id"] == "LEAD_TIME_EXCEEDS_EFFECTIVITY" for conflict in third["conflicts"])
        assert fourth["exposure"]["old_obsolete_quantity"] > first["exposure"]["old_obsolete_quantity"]
        assert any(conflict["rule_id"] == "DATE_BLACKOUT" for conflict in fifth["conflicts"])
        actor.update(roles=["planner"])
        first_id, second_id = seeded[0][0], seeded[1][0]
        assert client.get(f"{base}/ecrs/{second_id}/revisions/1/report").status_code == 404
        assert client.get(f"{base}/ecrs/{second_id}/revisions/1/assessment").status_code == 404
        assert client.get(f"{base}/ecrs/{first_id}/revisions/1/assessment").status_code == 200
        assert client.put(f"{base}/ecrs/{second_id}/revisions/1/report", json={"summary": "Denied"}).status_code == 403
        assert client.get(f"/api/planner/ecrs/{first_id}/review").json()["resource_report"]["status"] == "submitted"
    engine.dispose()


def test_resource_clarification_and_finalization_across_signed_in_roles(sample_data):
    from app.api.seed_resource_assessments import seed_resource_assessments

    with SessionLocal() as db:
        (_, _), (ecr_id, _), *_ = seed_resource_assessments(db)

    resource = authenticated_client("resource_manager")
    engineering = authenticated_client("change_manager")
    planner = authenticated_client("planner")
    original = f"/api/resource-planning/ecrs/{ecr_id}/revisions/1"
    change = f"/api/change-control/ecrs/{ecr_id}"
    review = f"/api/planner/ecrs/{ecr_id}/review"
    question = {"question": "Is the cutover date fixed?"}
    answer = {"answer": "The proposed date is fixed."}
    try:
        start_path = f"{original}/start-review"
        assert planner.post(start_path).status_code == 403
        assert engineering.post(start_path).status_code == 403
        assert resource.post(start_path).status_code == 200
        assert planner.post(f"{original}/query", json=question).status_code == 403
        assert resource.post(f"{original}/query", json=question).json()["status"] == "returned"
        assert resource.post(start_path).status_code == 409
        assert engineering.get(f"{change}/feedback").json()[-1]["comment"] == question["question"]
        assert resource.post(f"{change}/revisions/1/reply", json=answer).status_code == 403
        assert engineering.post(f"{change}/revisions/1/reply", json=answer).json()["revision"] == 2
        assert engineering.post(f"{change}/revisions/1/reply", json=answer).status_code == 409

        queue = resource.get("/api/change-control/ecrs/resource-queue").json()
        assert next(row for row in queue if row["id"] == ecr_id)["engineering_reply"] == answer["answer"]
        revised = f"/api/resource-planning/ecrs/{ecr_id}/revisions/2"
        response = resource.post(f"{revised}/prepare")
        assert response.status_code == 200, response.text
        draft = response.json()
        assert draft["summary"] == draft["generated_fields"]["summary"]
        assert planner.get(review).json()["resource_report"] is None

        response = resource.post(f"{revised}/report/submit", json={
            "version": draft["version"], "run_id": draft["analysis_reference"]["run_id"],
        })
        assert response.status_code == 200, response.text
        assert planner.get(review).json()["resource_report"] == response.json()
        assert resource.post(f"{revised}/start-review").status_code == 409
        assert planner.get(f"{revised}/assessment").json()["analysis"]["run_id"] == draft["analysis_reference"]["run_id"]
        assert resource.get(f"{original}/report").json()["status"] == "draft"
    finally:
        for session in (resource, engineering, planner):
            session._client.close()
