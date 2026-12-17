from copy import deepcopy
from datetime import date

import pytest

from app.modules.analysis.engine import calculate, find_conflicts, score_scenario

AS_OF = date(2026, 3, 2)
ECR = {"id": 1, "old_part_id": 1, "new_part_id": 2, "proposed_effective_date": "2026-03-09"}


@pytest.fixture
def snapshot():
    return {
        "parts": [
            {"id": 1, "part_number": "OLD", "supplier_code": "SUP", "lead_time_days": 2},
            {"id": 2, "part_number": "NEW", "supplier_code": "SUP", "lead_time_days": 2},
        ],
        "bom": [
            {"parent_part": "TOP", "component_part": "ASM", "quantity": 3},
            {"parent_part": "ASM", "component_part": "OLD", "quantity": 2},
        ],
        "inventory": [
            {"part_number": "OLD", "on_hand": 11, "reserved": 1, "safety_stock": 0},
            {"part_number": "NEW", "on_hand": 2, "reserved": 0, "safety_stock": 0},
        ],
        "open_pos": [
            {"part_number": "NEW", "supplier_code": "SUP",
             "schedule_lines": [{"due_date": "2026-03-09", "open_quantity": 1}]},
        ],
        "demand": [
            {"part_number": "OLD", "period_start": "2026-03-02", "quantity": 4},
            {"part_number": "OLD", "period_start": "2026-03-09", "quantity": 2},
            {"part_number": "NEW", "period_start": "2026-03-09", "quantity": 2},
        ],
        "suppliers": [{"supplier_code": "SUP", "lead_time_days": 7, "on_time_rate": 0.8}],
        "restrictions": [],
        "prices": [{"part_number": "OLD", "unit_price": 5}, {"part_number": "NEW", "unit_price": 9}],
        "constraints": [],
    }


def test_netting_exposure_and_effectivity(snapshot):
    result = calculate(ECR, snapshot, [], AS_OF, 26, 17)
    assert result["affected_assemblies"] == ["ASM", "TOP"]
    first, second, *_ = result["projection"]
    assert (first["old_stock"], first["new_stock"], first["effectivity"]) == (6, 2, False)
    assert (second["old_stock"], second["new_stock"], second["effectivity"]) == (6, -1, True)
    assert (second["old_demand"], second["new_demand"], second["new_po_receipts"]) == (0, 4, 1)
    assert result["exposure"] == {
        "old_obsolete_quantity": 6, "old_obsolete_value": 30,
        "new_excess_quantity": 0, "new_excess_value": 0,
    }
    assert result["new_shortage_quantity"] == 1
    assert result["new_shortage_probability"] == 1
    assert result["scenarios"][0]["shortage_quantity"] == 0


@pytest.mark.parametrize("rule", [
    "DATE_BLACKOUT", "CONTRADICTORY_CHANGE", "NEW_PART_SHORTAGE",
    "LEAD_TIME_EXCEEDS_EFFECTIVITY", "SUPPLIER_ON_TIME_BELOW_80",
])
def test_each_conflict_fires_only_when_applicable(snapshot, rule):
    no_shortage = {"new_shortage": 0}
    active = []
    assert find_conflicts(ECR, snapshot, active, no_shortage, AS_OF) == []
    if rule == "DATE_BLACKOUT":
        snapshot["constraints"].append({
            "name": "Maintenance", "constraint_type": "blackout_window", "part_id": None,
            "value": "2026-03-09:2026-03-10",
        })
    elif rule == "CONTRADICTORY_CHANGE":
        active.append({**ECR, "id": 2, "status": "submitted"})
    elif rule == "NEW_PART_SHORTAGE":
        no_shortage["new_shortage"] = 1
    elif rule == "LEAD_TIME_EXCEEDS_EFFECTIVITY":
        snapshot["suppliers"][0]["lead_time_days"] = 8
    else:
        snapshot["suppliers"][0]["on_time_rate"] = 0.79
    conflict, = find_conflicts(ECR, snapshot, active, no_shortage, AS_OF)
    assert conflict["rule_id"] == rule
    assert conflict["severity"]
    assert conflict["recommendation"]


def test_weights():
    assert score_scenario({
        "shortage_avoidance": 100, "cost": 80, "feasibility": 60,
        "supplier_risk": 40, "implementation_risk": 20,
    }) == 73.0


def test_repeatable_with_varying_historical_demand(snapshot):
    snapshot["demand"] += [
        {"part_number": "NEW", "period_start": "2026-02-09", "quantity": 2},
        {"part_number": "NEW", "period_start": "2026-02-16", "quantity": 6},
    ]
    clone = deepcopy(snapshot)
    assert calculate(ECR, snapshot, [], AS_OF, 26, 1234) == calculate(ECR, clone, [], AS_OF, 26, 1234)
    assert snapshot == clone
