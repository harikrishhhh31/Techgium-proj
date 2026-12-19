from app.modules.resource.assessment import planned_requirements


def test_only_affected_builds_switch_at_cutover():
    snapshot = {"planned_builds": [
        {"assembly_part": assembly, "build_date": day, "build_quantity": 5}
        for assembly, day in [("A", "2027-01-01"), ("A", "2027-01-02"), ("B", "2027-01-02")]],
        "bom": [{"parent_part": p, "component_part": c, "quantity": q}
                for p, c, q in [("A", "SUB", 2), ("B", "SUB", 1), ("SUB", "OLD", 3)]]}
    fields = {"affected_products": ["A"], "proposed_effective_date": "2027-01-02"}
    parts = [{"part_number": "OLD"}, {"part_number": "NEW"}]
    rows = planned_requirements(snapshot, fields, parts)
    assert [(r["old_required"], r["new_required"]) for r in rows] == [(30, 0), (0, 30), (15, 0)]
    snapshot["bom"].append({"parent_part": "SUB", "component_part": "A", "quantity": 1})
    assert all(row["issue"] for row in planned_requirements(snapshot, fields, parts))
