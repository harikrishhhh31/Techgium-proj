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
    issue, = exc.value.detail["errors"]
    assert (issue["row"], issue["field"], issue["value"]) == (2, "supplier_code", "SUP")
    assert issue["code"] == "unknown_supplier"
    assert issue["expected"] == "Existing supplier code"
    assert "import it in Suppliers first" in issue["message"]
    api.ingest_csv("supplier", b"supplier_code,name,lead_time_days,on_time_rate\nSUP,Supplier,10,0.8\n",
                   "suppliers.csv", "resource", db=db)
    receipt = api.ingest_csv("po", header + first + second, "orders.csv", "resource", db=db)
    assert receipt["row_count"] == 2
    order, = api.list_open_pos(db=db)
    assert [line["open_quantity"] for line in order["schedule_lines"]] == [8, 4]
    assert api.get_snapshot(db=db)["part_suppliers"]["NEW"] == ["SUP"]


def test_csv_trims_values_before_preview_and_import(store):
    db, api = store.db, store.api
    api.ingest_csv("supplier", b'supplier_code,name,lead_time_days,on_time_rate\n SUP ,"  Example  Supplier  ", 10 , 0.8 \n',
                   "suppliers.csv", "resource", db=db)
    assert api.list_dataset("supplier", db=db)[0]["name"] == "Example  Supplier"
    content = (
        b"po_number,schedule_line,part_number,supplier_code,order_date,due_date,quantity,received_quantity,status\n"
        b' PO-1 , 1 , NEW , SUP ," 2026-12-01 ", 2027-01-01 , 10 , 2 ,\topen \n'
    )
    preview = api.preview_csv("po", content, "orders.csv", "resource", db=db)
    row, = preview["preview"]
    assert (row["po_number"], row["order_date"], row["status"]) == ("PO-1", "2026-12-01", "open")
    api.ingest_csv("po", content, "orders.csv", "resource", db=db)
    order, = api.list_open_pos(db=db)
    line, = order["schedule_lines"]
    assert order["supplier_code"] == "SUP"
    assert (line["due_date"], line["open_quantity"]) == ("2027-01-01", 8)


@pytest.mark.parametrize(("old", "new"), [("UNKNOWN", "NEW"), ("OLD", "UNKNOWN")])
def test_ecr_submission_does_not_create_missing_parts(store, old, new):
    from app.api.routes import create_ecr
    from app.schemas.schemas import ECRCreate

    with pytest.raises(HTTPException) as exc:
        create_ecr(ECRCreate(title="Replace a part", old_part_number=old, new_part_number=new), db=store.db)
    assert exc.value.status_code == 422
    assert "UNKNOWN" in exc.value.detail
    assert {row["part_number"] for row in store.api.list_dataset("part-master", db=store.db)} == {"OLD", "NEW"}


@pytest.mark.parametrize("mapping", [
    '{"part_number":"material"}',
    '{"part_number":"material","unit_price":"material"}',
    '{"part_number":"unknown","unit_price":"cost"}',
    '{"part_number":"material","unit_price":null}',
    '[]',
    'invalid json',
])
def test_invalid_column_mapping(store, mapping):
    with pytest.raises(HTTPException) as exc:
        store.api.ingest_csv("price", b"material,cost,notes\nOLD,3,ea\n", "price.csv", "resource",
                             db=store.db, mapping=mapping)
    assert exc.value.status_code == 422
    assert exc.value.detail["errors"][0]["row"] == 1
    assert store.api.list_dataset("price", db=store.db) == []


@pytest.mark.parametrize("kind,headers,values,expected", [
    ("inventory", ["location", "part_number", "on_hand", "reserved", "safety_stock"],
     ["warehouse-17", "UNKNOWN", "5", "0", "0"], {"part_number": "part master"}),
    ("inventory", ["location", "part_number", "on_hand", "reserved", "safety_stock"],
     [" ", "UNKNOWN", "-1", "0", "0"], {"location": "character", "part_number": "part master", "on_hand": "greater"}),
    ("inventory", ["location", "part_number", "on_hand", "reserved", "safety_stock"],
     ["warehouse-17", "OLD", "5", "0", "0"], {}),
    ("bom", ["quantity", "component_part", "parent_part"], ["1", "UNKNOWN", "OLD"], {"component_part": "part master"}),
    ("bom", ["quantity", "component_part", "parent_part"], ["1", "OLD", "OLD"], {"component_part": "contain itself"}),
    ("demand", ["quantity", "period_start", "part_number"], ["-2", "bad", "UNKNOWN"],
     {"quantity": "greater", "period_start": "YYYY", "part_number": "part master"}),
    ("price", ["unit_price", "part_number"], ["bad", "UNKNOWN"], {"unit_price": "number", "part_number": "part master"}),
    ("supplier", ["name", "supplier_code", "on_time_rate", "lead_time_days"], ["Warehouse", "UNKNOWN", "2", "3"],
     {"on_time_rate": "less than"}),
    ("po", ["status", "supplier_code", "part_number", "schedule_line", "po_number", "order_date", "due_date",
            "quantity", "received_quantity"],
     ["open", "UNKNOWN", "UNKNOWN", "1", "P1", "2027-01-02", "2027-01-01", "1", "2"],
     {"supplier_code": "Supplier", "part_number": "part master", "due_date": "precede", "received_quantity": "exceed"}),
])
def test_mapped_validation_reports_only_responsible_source_columns(store, kind, headers, values, expected):
    import json

    mapping = {field: f"Export {field}" for field in headers}
    content = (",".join(mapping.values()) + "\n" + ",".join(values) + "\n").encode()
    for validate in (store.api.preview_csv, store.api.ingest_csv):
        if not expected:
            assert validate(kind, content, "export.csv", "resource", db=store.db, mapping=json.dumps(mapping))["row_count"] == 1
            continue
        with pytest.raises(HTTPException) as exc:
            validate(kind, content, "export.csv", "resource", db=store.db, mapping=json.dumps(mapping))
        issues = exc.value.detail["errors"]
        assert len(issues) == len(expected)
        by_source = {issue["field"]: issue for issue in issues}
        for field, message in expected.items():
            issue = by_source[mapping[field]]
            assert message in issue["message"] and issue["row"] == 2
            assert issue["value"] == values[headers.index(field)]


def test_inventory_rejects_swapped_template_columns_before_validating_rows(store):
    import json

    fields = store.api.templates()["inventory"]
    mapping = {field: field for field in fields}
    mapping.update(part_number="location", location="part_number")
    with pytest.raises(HTTPException) as exc:
        store.api.preview_csv("inventory", (",".join(fields) + "\nOLD,W,1,0,0\n").encode(), "stock.csv",
                              "resource", db=store.db, mapping=json.dumps(mapping))
    issue, = exc.value.detail["errors"]
    assert (issue["row"], issue["field"]) == (1, "location")
    assert "cannot be mapped" in issue["message"]


def test_part_master_reimport_preserves_id_attributes_and_references(store):
    from app.models.models import Part

    part = store.db.get(Part, 1)
    part.category = "machined"
    part.is_active = False
    store.db.commit()
    store.api.ingest_csv("bom", b"parent_part,component_part,quantity\nOLD,NEW,2\n", "bom.csv", "rm", db=store.db)
    store.api.ingest_csv("part-master", b"part_number,name\nOLD,Renamed\n", "parts.csv", "rm", db=store.db)
    assert store.api.get_part(1, db=store.db)["name"] == "Renamed"
    assert part.category == "machined" and part.is_active is False
    assert store.api.get_bom(1, db=store.db)[0]["component_part"] == "NEW"
    event = store.audit.query_audit_log(db=store.db)[0]
    assert (event["target"], event["action"], event["actor"]) == ("resource:part-master", "resource.uploaded", "rm")


@pytest.mark.parametrize("rows,column", [
    ("EXTRA,First\nEXTRA,Second\n", "SKU"),
    ("EXTRA,First\nBROKEN, \n", "Description"),
    ("EXTRA,First\n ,Unnamed\n", "SKU"),
])
def test_invalid_part_master_file_is_atomic(store, rows, column):
    with pytest.raises(HTTPException) as exc:
        store.api.ingest_csv("part-master", ("SKU,Description\n" + rows).encode(), "parts.csv", "rm", db=store.db,
                             mapping='{"part_number":"SKU","name":"Description"}')
    issue, = exc.value.detail["errors"]
    assert (issue["field"], issue["row"]) == (column, 3)
    assert {row["part_number"] for row in store.api.list_dataset("part-master", db=store.db)} == {"NEW", "OLD"}
