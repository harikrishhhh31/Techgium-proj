"""Assemble report evidence from a verified analysis and its stored inputs."""

from datetime import date, datetime

from pydantic import BaseModel, PositiveInt

from .schemas import ReportInput


class AnalysisReference(BaseModel):
    run_id: PositiveInt
    snapshot_id: str
    as_of: date
    created_at: datetime
    horizon_weeks: PositiveInt


class ReportMetadata(BaseModel):
    ecr_id: PositiveInt
    revision: PositiveInt
    currency: str | None


class AssessmentNarrative(BaseModel):
    """Validated report sections stored alongside the legacy flat fields."""

    bom_impact: str | None
    stock_exposure: str | None
    purchase_order_impact: str | None
    demand_assessment: str | None
    shortage_risk: str | None
    supplier_assessment: str | None
    constraint_assessment: str | None
    cost_impact: str | None
    stock_disposal: str | None
    finance_questions: str | None
    summary: str | None
    recommendations: str | None

    @classmethod
    def from_report(cls, value: ReportInput):
        return cls(
            bom_impact=value.bom_observations, stock_exposure=value.stock_exposure,
            purchase_order_impact=value.po_observations, demand_assessment=value.demand_observations,
            shortage_risk=value.shortage_risk, supplier_assessment=value.lead_time_check,
            constraint_assessment=value.constraint_observations, cost_impact=value.material_cost_notes,
            stock_disposal=value.disposal_requirements, finance_questions=value.cost_questions,
            summary=value.summary, recommendations=value.recommendations,
        )


def planned_requirements(snapshot, fields, parts):
    """Attribute existing demand to builds under a one-for-one replacement assumption."""
    if not all(parts):
        return []
    old, new = (part["part_number"] for part in parts)
    scope = set(fields.get("affected_products") or [])
    edges = {}
    for line in snapshot.get("bom", []):
        edges.setdefault(line["parent_part"], []).append(line)
    result = []
    for build in snapshot.get("planned_builds", []):
        assembly = build["assembly_part"]
        pending = [(assembly, build["build_quantity"], frozenset(), False)]
        totals = {old: 0, new: 0}
        cycle = False
        while pending:
            parent, quantity, ancestors, switching = pending.pop()
            if parent in ancestors:
                cycle = True
                break
            switching = switching or (parent in scope and build["build_date"] >= str(fields["proposed_effective_date"]))
            for line in edges.get(parent, []):
                component = line["component_part"]
                required = quantity * line["quantity"]
                if component in totals:
                    totals[new if switching and component == old else component] += required
                else:
                    pending.append((component, required, ancestors | {parent}, switching))
        if cycle or any(totals.values()):
            result.append({**build, "old_required": None if cycle else totals[old],
                           "new_required": None if cycle else totals[new],
                           "issue": "Check cyclic BOM" if cycle else None})
    return result


def build_assessment(record: dict, ecr: dict, run: dict | None, snapshot: dict, currency: str | None) -> dict:
    fields = record["fields"]
    ids = (fields["old_part_id"], fields["new_part_id"])
    parts_by_id = {row["id"]: row for row in snapshot.get("parts", [])}
    parts = [parts_by_id.get(part_id) for part_id in ids]
    numbers = {part["part_number"] for part in parts if part}
    assemblies = set(run["affected_assemblies"]) if run else set()
    bom = [row for row in snapshot.get("bom", [])
           if row["parent_part"] in assemblies or row["component_part"] in numbers]
    bom_parts = {row[field] for row in bom for field in ("parent_part", "component_part")}
    names = {part["part_number"]: part["name"] for part in parts_by_id.values() if part["part_number"] in bom_parts}
    orders = snapshot.get("purchase_orders")
    if orders is None:
        orders = [{**{key: value for key, value in order.items() if key != "schedule_lines"}, **line}
                  for order in snapshot.get("open_pos", []) for line in order["schedule_lines"]]
    relationships = {part: codes for part, codes in snapshot.get("part_suppliers", {}).items() if part in numbers}
    suppliers = {code for codes in relationships.values() for code in codes}
    return {
        "ecr": {**fields, "id": ecr["id"], "revision": record["revision"], "status": ecr["status"]},
        "analysis": run,
        "parts": parts, "bom": bom, "part_names": names,
        "build_requirements": planned_requirements(snapshot, fields, parts),
        "inventory": [row for row in snapshot.get("inventory", []) if row["part_number"] in numbers],
        "orders": [row for row in orders if row["part_number"] in numbers],
        "suppliers": [row for row in snapshot.get("suppliers", []) if row["supplier_code"] in suppliers],
        "part_suppliers": relationships,
        "restrictions": [row for row in snapshot.get("restrictions", []) if row["part_number"] in numbers],
        "constraints": [row for row in snapshot.get("constraints", []) if row["part_id"] is None or row["part_id"] in ids],
        "prices": [row for row in snapshot.get("prices", []) if row["part_number"] in numbers],
        "currency": currency,
        "has_planning_data": bool(snapshot),
    }
