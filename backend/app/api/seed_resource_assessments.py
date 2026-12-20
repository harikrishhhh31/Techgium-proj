"""Development-only seed for the Resource Assessment workflow."""

import csv
import io
from datetime import date, timedelta

from app.api.resource_assessment import assessment_context
from app.core.config import settings
from app.modules.analysis import api as analysis
from app.modules.change import api as change
from app.modules.resource import api as resource

AUTHOR = {"sub": "change@dev.com", "roles": ["change_manager"]}
ASSESSOR = "res@dev.com"

# title, existing reference part, old stock, new stock, demand, supplier lead, PO days, risk, submitted
SCENARIOS = (
    ("Replace mounting hardware with improved specification", "BLT-M10X40-8P8-ZN", 30, 240, 40, 7, 10, "low", True,
     "Proceed with the proposed effective date after standard incoming inspection."),
    ("Upgrade centrifugal pump mechanical seal material", "SEAL-M25-CARB-NBR", 170, 4, 80, 18, 49, "critical", False,
     "Ask for a partial expedited shipment or postpone effectivity until the seals arrive."),
    ("Upgrade motor bearing clearance specification", "BRG-6205-2RS", 45, 32, 32, 35, 36, "high", True,
     "Expedite the bearing PO where the limit permits and obtain a firm supplier commitment."),
    ("Replace the motor cooling fan assembly", "FAN-MTR-100L-PA66", 480, 160, 30, 14, 12, "high", False,
     "Consume or redirect existing fan inventory and negotiate cancellation or deferral of the old-part PO."),
    ("Upgrade the pump coupling guard", "GUARD-CPG-090-MS", 20, 170, 25, 12, 14, "high", True,
     "Reschedule installation outside the maintenance blackout and confirm validation capacity."),
)


def _csv(db, kind, rows):
    content = io.StringIO(newline="")
    writer = csv.writer(content)
    writer.writerow(resource.templates()[kind])
    writer.writerows(rows)
    resource.ingest_csv(kind, content.getvalue().encode(), f"demo-assessment-{kind}.csv", ASSESSOR, db=db)


def seed_resource_assessments(db):
    if settings.ENV.casefold() != "development":
        return []
    results = []
    start = date.today()
    master = {row["part_number"]: row for row in resource.list_dataset("part-master", db=db)}
    existing = {row["title"]: row for row in change.list_ecrs(db=db, requester_subject=AUTHOR["sub"])}
    for row in change.list_ecrs(db=db, requester_subject="demo-resource-engineering"):
        existing.setdefault(row["title"], row)
    for index, scenario in enumerate(SCENARIOS, 1):
        name, sample, old_qty, new_qty, demand, lead, due, risk, submit, recommendation = scenario
        title = f"[DEMO {index}] {name}"
        current = existing.get(title)
        saved = resource.get_report(current["id"], current["revision"], db=db) if current else None
        if saved and saved.get("analysis_reference"):
            if submit and saved["status"] == "draft":
                context = assessment_context(current["id"], current["revision"], db=db,
                                             run_id=saved["analysis_reference"]["run_id"])
                context["currency"] = "INR"
                resource.submit_report(current["id"], current["revision"], ASSESSOR, db=db, context=context)
            results.append((current["id"], title))
            continue
        prefix = f"ECM-DEMO-{index:02d}"
        old, new, assembly, supplier = (f"{prefix}-{suffix}" for suffix in ("OLD", "NEW", "ASM", "SUP"))
        label = master.get(sample, {}).get("name") or name
        if not current:
            _csv(db, "part-master", [(old, f"{label} — demo baseline"), (new, f"{label} — demo replacement"),
                                     (assembly, f"Demo assembly {index}")])
        parts = {row["part_number"]: row["id"] for row in resource.list_dataset("part-master", db=db)}
        effective = date.fromisoformat(current["proposed_effective_date"]) if current else start + timedelta(days=28)
        reference = effective - timedelta(days=28)
        _csv(db, "bom", [(assembly, old, 1)])
        _csv(db, "planned-builds", [(assembly, effective, demand)])
        _csv(db, "inventory", [(old, "DEMO-COMP", old_qty, 2, 8), (new, "DEMO-COMP", new_qty, 0, 6)])
        _csv(db, "demand", [(old, reference + timedelta(days=7), 12), (new, effective, demand)])
        _csv(db, "supplier", [(supplier, f"Demo manufacturing supplier {index}", lead, 0.76 if index == 3 else 0.96)])
        _csv(db, "price", [(old, 125 * index), (new, 125 * index + (90 if index == 2 else 15))])
        po = [(f"{prefix}-PO", 1, new, supplier, reference, reference + timedelta(days=due), 55, 5, "open"),
              (f"{prefix}-PO", 2, new, supplier, reference, reference + timedelta(days=due + 7), 25, 0, "open")]
        if index == 4:
            po.append((f"{prefix}-OLD-PO", 1, old, supplier, reference, effective, 140, 10, "open"))
        _csv(db, "po", po)
        if index in (3, 5):
            constraint = ({"constraint_type": "max_expedite_days", "value": "5"} if index == 3 else
                          {"constraint_type": "blackout_window", "value": f"{effective}:{effective + timedelta(days=5)}"})
            resource.save_constraint(resource.ConstraintInput(
                name=f"{prefix} planning limit", part_number=new, reason="Development scenario", **constraint,
            ), ASSESSOR, db=db)
        if not current:
            current = change.create_ecr({
                "title": title, "reason": f"Development assessment for {name.lower()}.",
                "change_type": "replacement", "old_part_id": parts[old], "new_part_id": parts[new],
                "proposed_effective_date": effective.isoformat(), "requester": "Demo Manufacturing Engineering",
                "priority": "high" if risk in ("high", "critical") else "medium", "affected_products": [assembly],
            }, db=db, actor=AUTHOR)
        if current["revision"] == 0:
            current = change.update_ecr_status(current["id"], change.Status.SUBMITTED, db=db, actor=AUTHOR)
        eid, revision = current["id"], current["revision"]
        resource.mark_ready_for_analysis(eid, revision, parts[old], parts[new], ASSESSOR, db=db)
        run = analysis.run_impact_analysis(eid, revision, db=db, as_of=reference, actor=ASSESSOR)
        context = assessment_context(eid, revision, db=db, run_id=run["run_id"])
        context["currency"] = "INR"
        report = resource.save_report(eid, revision, {
            "risk_level": risk, "stock_exposure": f"Baseline includes {old_qty} old units on hand; two units are reserved.",
            "shortage_risk": f"The stored analysis projects a peak new-part shortage of {run['new_shortage_quantity']:g} units.",
            "lead_time_check": f"Supplier quotes {lead} calendar days. First schedule is due {reference + timedelta(days=due)}.",
            "summary": recommendation, "recommendations": recommendation,
            "bom_observations": f"Confirm fit and revision on {assembly} before release.",
            "po_observations": "Confirm both schedule lines separately with the buyer.",
            "demand_observations": f"The first replacement requirement is {demand} units at effectivity.",
            "constraint_observations": "Check effectivity against the planning rules in the analysis snapshot.",
            "material_cost_notes": "Compare both unit prices using the INR demonstration dataset.",
            "disposal_requirements": "Segregate old stock until service-spares and return options are reviewed.",
            "cost_questions": "Finance to confirm cancellation and disposal charges.",
        }, ASSESSOR, db=db, context=context)
        if submit:
            resource.submit_report(eid, revision, ASSESSOR, db=db, expected_version=report["version"], context=context)
        results.append((eid, title))
    return results
