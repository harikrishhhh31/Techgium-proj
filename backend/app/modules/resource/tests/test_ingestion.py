from datetime import date
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import Session


@pytest.fixture
def store(tmp_path):
    from app.db.session import Base
    from app.models.models import Part
    from app.modules.audit import api as audit
    from app.modules.resource import api

    engine = create_engine(f"sqlite:///{tmp_path / 'test.db'}")
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        db.add_all([Part(id=1, part_number="OLD", name="Old"), Part(id=2, part_number="NEW", name="New")])
        db.commit()
        yield SimpleNamespace(api=api, audit=audit, db=db)
    engine.dispose()


@pytest.mark.parametrize("kind,content,message", [
    ("inventory", "part_number,on_hand\nOLD,10\n", "Expected columns"),
    ("inventory", "part_number,location,on_hand,reserved,safety_stock\nOLD,W,ten,0,0\n", "number"),
    ("inventory", "part_number,location,on_hand,reserved,safety_stock\nGHOST,W,10,0,0\n", "does not exist"),
    ("inventory", "part_number,location,on_hand,reserved,safety_stock\nOLD,W,10,0,0\nOLD,W,11,0,0\n", "Duplicate"),
    ("demand", "part_number,period_start,quantity\nOLD,2027/01/01,10\n", "YYYY-MM-DD"),
    ("inventory", "part_number,location,on_hand,reserved,safety_stock\nOLD,W,10,0\n", "Column count"),
])
def test_csv_validation(store, kind, content, message):
    with pytest.raises(HTTPException) as exc:
        store.api.ingest_csv(kind, content.encode(), "test.csv", "uploader", db=store.db)
    assert exc.value.status_code == 422
    assert message in exc.value.detail["errors"][0]["message"]
    assert exc.value.detail["errors"][0]["row"] >= 1
    assert store.audit.query_audit_log(db=store.db) == []


def test_upload_is_atomic_and_records_receipt(store):
    header = b"part_number,location,on_hand,reserved,safety_stock\n"
    receipt = store.api.ingest_csv("inventory", header + b"OLD,A,10,1,2\n", "good.csv", "uploader", db=store.db)
    with pytest.raises(HTTPException) as exc:
        store.api.ingest_csv("inventory", header + b"OLD,A,20,0,0\nUNKNOWN,B,5,0,0\n",
                             "bad.csv", "uploader", db=store.db)
    assert exc.value.detail["errors"][0]["row"] == 3
    stock = store.api.get_inventory(1, db=store.db)
    assert stock["on_hand"] == 10
    assert stock["locations"][0]["source_name"] == "good.csv"
    assert receipt["row_count"] == 1
    event, = store.audit.query_audit_log(db=store.db)
    assert event["actor"] == "uploader"
    assert event["details"] == receipt


def test_report_stays_draft_until_submitted(store):
    db, api = store.db, store.api
    report = api.save_report(1, 1, {"summary": "Pending", "stock_exposure": "Stock checked"}, "resource", db=db)
    assert report["status"] == "draft"
    assert report["profit"] == "awaiting finance input"
    with pytest.raises(HTTPException) as exc:
        api.submit_report(1, 1, "resource", db=db)
    assert exc.value.status_code == 422
    api.save_report(1, 1, {"lead_time_check": "Checked", "shortage_risk": "Low"}, "resource", db=db)
    assert api.get_report(1, 1, db=db)["status"] == "draft"
    assert api.submit_report(1, 1, "resource", db=db)["status"] == "submitted"


def test_ready_requires_both_inventory_and_demand(store):
    db, api = store.db, store.api
    with pytest.raises(HTTPException) as exc:
        api.mark_ready_for_analysis(7, 1, 1, 2, "resource", db=db)
    assert {issue["field"] for issue in exc.value.detail["errors"]} == {"inventory", "demand"}
    api.ingest_csv("inventory", b"part_number,location,on_hand,reserved,safety_stock\nOLD,W,5,0,0\nNEW,W,8,0,0\n",
                   "inventory.csv", "resource", db=db)
    today = date.today()
    api.ingest_csv("demand", f"part_number,period_start,quantity\nOLD,{today},1\nNEW,{today},2\n".encode(),
                   "demand.csv", "resource", db=db)
    status = api.mark_ready_for_analysis(7, 1, 1, 2, "resource", db=db)
    assert status["ready_for_analysis"]
    assert status["status"] == "draft"


def test_purchase_orders_validate_suppliers_and_keep_schedule_lines(store):
    db, api = store.db, store.api
    header = (
        b"po_number,schedule_line,part_number,supplier_code,order_date,due_date,quantity,received_quantity,status\n"
    )
    first = b"PO-1,1,NEW,SUP,2026-12-01,2027-01-01,10,2,open\n"
    second = b"PO-1,2,NEW,SUP,2026-12-01,2027-02-01,4,0,open\n"
    with pytest.raises(HTTPException) as exc:
        api.ingest_csv("po", header + first, "orders.csv", "resource", db=db)
    assert exc.value.detail["errors"][0]["field"] == "supplier_code"
    api.ingest_csv("supplier", b"supplier_code,name,lead_time_days,on_time_rate\nSUP,Supplier,10,0.8\n",
                   "suppliers.csv", "resource", db=db)
    receipt = api.ingest_csv("po", header + first + second, "orders.csv", "resource", db=db)
    assert receipt["row_count"] == 2
    order, = api.list_open_pos(db=db)
    assert [line["open_quantity"] for line in order["schedule_lines"]] == [8, 4]
    assert api.get_snapshot(db=db)["part_suppliers"]["NEW"] == ["SUP"]
