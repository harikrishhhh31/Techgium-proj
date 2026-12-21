"""Pure BOM, time-phased stock, and deterministic scenario calculations."""

from collections import defaultdict, deque
from datetime import date, timedelta
from random import Random
from statistics import mean

WEIGHTS = {
    "shortage_avoidance": 0.35,
    "cost": 0.25,
    "feasibility": 0.20,
    "supplier_risk": 0.10,
    "implementation_risk": 0.10,
}
ACTIVE_STATUSES = {"submitted", "under_review", "held", "approved", "approved_with_conditions"}


def score_scenario(components: dict[str, float]) -> float:
    return round(sum(components[key] * weight for key, weight in WEIGHTS.items()), 2)


def bom_usage(lines: list[dict], part: str) -> dict[str, float]:
    """Count the target part in each ancestor assembly, including multiple paths."""
    parents = defaultdict(list)
    for row in lines:
        parents[row["component_part"]].append((row["parent_part"], row["quantity"]))
    reachable = {part}
    queue = deque([part])
    while queue:
        for parent, _ in parents[queue.popleft()]:
            if parent not in reachable:
                reachable.add(parent)
                queue.append(parent)
    remaining = dict.fromkeys(reachable, 0)
    for child in reachable:
        for parent, _ in parents[child]:
            remaining[parent] += 1
    queue.append(part)
    usage = defaultdict(float, {part: 1.0})
    visited = 0
    while queue:
        child = queue.popleft()
        visited += 1
        for parent, quantity in parents[child]:
            usage[parent] += usage[child] * quantity
            remaining[parent] -= 1
            if remaining[parent] == 0:
                queue.append(parent)
    if visited != len(reachable):
        raise ValueError(f"Cyclic BOM affecting {part}")
    del usage[part]
    return dict(sorted(usage.items()))


def _demand(rows: list[dict], part: str, usage: dict, as_of: date, horizon: int) -> tuple[dict, list]:
    direct = [row for row in rows if row["part_number"] == part]
    factors = {part: 1} if direct else usage
    buckets = defaultdict(float)
    for row in rows:
        if row["part_number"] in factors:
            due = date.fromisoformat(row["period_start"])
            buckets[due] += row["quantity"] * factors[row["part_number"]]
    recent_cutoff = as_of - timedelta(weeks=12)
    history = defaultdict(float)
    future = {}
    for due, quantity in sorted(buckets.items()):
        if recent_cutoff <= due < as_of:
            history[(as_of - due).days // 7] += quantity
        elif as_of <= due < as_of + timedelta(weeks=horizon):
            future[(due - as_of).days] = quantity
    history_values = [history[key] for key in sorted(history)]
    if history_values:
        forecast = mean(history_values)
        explicit_weeks = {day // 7 for day in future}
        for week in range(horizon):
            if week not in explicit_weeks:
                future[7 * week] = forecast
    return future, history_values


def _stock(snapshot: dict, part: str) -> tuple[float, float]:
    rows = [row for row in snapshot["inventory"] if row["part_number"] == part]
    return sum(row["on_hand"] - row["reserved"] for row in rows), sum(row["safety_stock"] for row in rows)


def _receipts(snapshot: dict, part: str, as_of: date) -> list[tuple[int, float]]:
    return [
        (max(0, (date.fromisoformat(line["due_date"]) - as_of).days), line["open_quantity"])
        for order in snapshot["open_pos"] if order["part_number"] == part
        for line in order["schedule_lines"]
    ]


def _part_plan(snapshot: dict, part: str, as_of: date, horizon: int):
    usage = bom_usage(snapshot["bom"], part)
    demand, history = _demand(snapshot["demand"], part, usage, as_of, horizon)
    stock, safety = _stock(snapshot, part)
    return usage, demand, history, stock, safety, _receipts(snapshot, part, as_of)


def _net(
    stock: tuple[float, float], demand: tuple[dict, dict], receipts: tuple[list, list],
    effectivity: int, horizon: int, *, use_old: bool = False, factor: float = 1, keep_weeks: bool = True,
) -> dict:
    old, new = stock
    old_receipts, new_receipts = defaultdict(float), defaultdict(float)
    for bucket, lines in ((old_receipts, receipts[0]), (new_receipts, receipts[1])):
        for day, quantity in lines:
            bucket[day] += quantity
    peak_old = peak_new = 0.0
    weeks = []
    weekly = dict.fromkeys(("old_po_receipts", "new_po_receipts", "old_demand", "new_demand"), 0.0)
    opening = (old, new)
    minimum = [float("inf"), float("inf")]
    cutover = None
    for day in range(horizon * 7):
        new_opening = new
        old += old_receipts[day]
        new += new_receipts[day]
        old_demand = demand[0].get(day, 0) * factor
        new_demand = demand[1].get(day, 0) * factor
        if day < effectivity:
            old -= old_demand
        else:
            new_demand += old_demand
            old_demand = 0
        new -= new_demand
        if use_old and day >= effectivity and new < 0 < old:
            transferred = min(old, -new)
            old -= transferred
            new += transferred
        peak_old = max(peak_old, -old)
        peak_new = max(peak_new, -new)
        if keep_weeks:
            if day == effectivity:
                cutover = {
                    "old_closing": round(old, 6), "new_opening": round(new_opening, 6),
                    "new_po_receipts": round(new_receipts[day], 6), "new_demand": round(new_demand, 6),
                    "new_closing": round(new, 6), "new_shortage": round(max(0, -new), 6),
                }
            minimum = [min(minimum[0], old), min(minimum[1], new)]
            weekly["old_po_receipts"] += old_receipts[day]
            weekly["new_po_receipts"] += new_receipts[day]
            weekly["old_demand"] += old_demand
            weekly["new_demand"] += new_demand
            if day % 7 == 6:
                weeks.append({
                    **{key: round(value, 6) for key, value in weekly.items()},
                    "old_stock": round(old, 6), "new_stock": round(new, 6),
                    "old_opening": round(opening[0], 6), "new_opening": round(opening[1], 6),
                    "old_shortage": round(max(0, -minimum[0]), 6), "new_shortage": round(max(0, -minimum[1]), 6),
                    "old_min_stock": round(minimum[0], 6), "new_min_stock": round(minimum[1], 6),
                })
                opening = (old, new)
                minimum = [float("inf"), float("inf")]
                weekly = dict.fromkeys(weekly, 0.0)
    return {
        "old_balance": round(old, 6), "new_balance": round(new, 6),
        "old_shortage": round(peak_old, 6), "new_shortage": round(peak_new, 6), "weeks": weeks, "cutover": cutover,
    }


def _effective_date_check(cutover: dict | None, receipts: list, as_of: date, effectivity: int) -> dict | None:
    if cutover is None:
        return None
    next_day = min((day for day, quantity in receipts if day > effectivity and quantity > 0), default=None)
    next_po = None if next_day is None else {
        "due_date": (as_of + timedelta(days=next_day)).isoformat(),
        "open_quantity": round(sum(quantity for day, quantity in receipts if day == next_day), 6),
    }
    return {**cutover, "date": (as_of + timedelta(days=effectivity)).isoformat(), "next_po": next_po}


def effective_date_from_snapshot(snapshot: dict, as_of: date, horizon: int) -> dict | None:
    """Derive the cutover check for a run saved before it was included in the result."""
    ecr, resource = snapshot["ecr"], snapshot["resource"]
    effectivity = (date.fromisoformat(ecr["proposed_effective_date"]) - as_of).days
    if not 0 <= effectivity < 7 * horizon:
        return None
    parts = {row["id"]: row["part_number"] for row in resource["parts"]}
    _, old_demand, _, old_stock, _, old_receipts = _part_plan(resource, parts[ecr["old_part_id"]], as_of, horizon)
    _, new_demand, _, new_stock, _, new_receipts = _part_plan(resource, parts[ecr["new_part_id"]], as_of, horizon)
    net = _net((old_stock, new_stock), (old_demand, new_demand), (old_receipts, new_receipts), effectivity, horizon)
    return _effective_date_check(net["cutover"], new_receipts, as_of, effectivity)


def _exposure(net: dict, effectivity: int, horizon: int, safety: float, prices: tuple) -> dict:
    obsolete = round(max(0, net["old_balance"]), 6) if effectivity < horizon * 7 else 0
    excess = round(max(0, net["new_balance"] - safety), 6)
    return {
        "old_obsolete_quantity": obsolete, "new_excess_quantity": excess,
        "old_obsolete_value": _value(obsolete, prices[0]), "new_excess_value": _value(excess, prices[1]),
    }


def _value(quantity: float, unit_price: float | None) -> float | None:
    if not quantity:
        return 0
    return round(quantity * unit_price, 2) if unit_price is not None else None


def _total_value(exposure: dict) -> float | None:
    old, new = exposure["old_obsolete_value"], exposure["new_excess_value"]
    return old + new if old is not None and new is not None else None


def _applicable(snapshot: dict, part_ids: set[int], kind: str, effective: date) -> list[dict]:
    proposed = effective.isoformat()
    return [row for row in snapshot["constraints"] if row["constraint_type"] == kind
            and (row.get("part_id") is None or row["part_id"] in part_ids)
            and (row.get("effective_from") or proposed) <= proposed <= (row.get("effective_until") or proposed)]


def _limit(snapshot: dict, part_ids: set[int], kind: str, effective: date) -> int | None:
    values = [int(row["value"]) for row in _applicable(snapshot, part_ids, kind, effective)]
    if any(value < 0 for value in values):
        raise ValueError(f"Invalid {kind} constraint")
    return min(values) if values else None


def find_conflicts(
    ecr: dict, snapshot: dict, active_changes: list[dict], baseline: dict, as_of: date,
) -> list[dict]:
    effective = date.fromisoformat(ecr["proposed_effective_date"])
    part_ids = {ecr["old_part_id"], ecr["new_part_id"]}
    conflicts = []

    def add(rule_id: str, severity: str, message: str, recommendation: str) -> None:
        conflicts.append({"rule_id": rule_id, "severity": severity, "message": message, "recommendation": recommendation})

    for row in _applicable(snapshot, part_ids, "blackout_window", effective):
        start, end = map(date.fromisoformat, row["value"].split(":"))
        if start <= effective <= end:
            add("DATE_BLACKOUT", "high", f"Effective date falls in {row['name']}.",
                "Choose an effective date outside the blackout window.")
    for other in active_changes:
        if (other["id"] != ecr["id"] and other["status"] in ACTIVE_STATUSES
                and other.get("old_part_id") == ecr["old_part_id"]
                and date.fromisoformat(other["proposed_effective_date"]) >= as_of):
            add("CONTRADICTORY_CHANGE", "high", f"Active ECR {other['id']} targets the same old part.",
                "Coordinate the changes and confirm which replacement applies.")
    if baseline["new_shortage"] > 0:
        add("NEW_PART_SHORTAGE", "high", "Projected demand exceeds new-part supply.",
            "Compare expedite and alternate-supplier scenarios.")
    replacement = next(part for part in snapshot["parts"] if part["id"] == ecr["new_part_id"])
    relevant = {replacement["supplier_code"]}
    relevant.update(order["supplier_code"] for order in snapshot["open_pos"]
                    if order["part_number"] == replacement["part_number"])
    suppliers = [row for row in snapshot["suppliers"] if row["supplier_code"] in relevant]
    leads = [row["lead_time_days"] for row in suppliers] or [replacement["lead_time_days"]]
    if any(lead is not None and lead > (effective - as_of).days for lead in leads):
        add("LEAD_TIME_EXCEEDS_EFFECTIVITY", "high", "Supplier lead time exceeds time to effectivity.",
            "Delay effectivity or confirm a faster supply option.")
    for row in suppliers:
        if row["on_time_rate"] < 0.8:
            add("SUPPLIER_ON_TIME_BELOW_80", "medium", f"Supplier {row['supplier_code']} is below 80% on time.",
                "Confirm delivery dates and qualify a backup supplier.")
    return conflicts


def _probability(stock, demand, receipts, effectivity, horizon, history, seed) -> float:
    population = [quantity / mean(series) for series in history if series and mean(series) > 0 for quantity in series]
    random = Random(seed)
    shortages = 0
    for _ in range(64):
        result = _net(stock, demand, receipts, effectivity, horizon, keep_weeks=False,
                      factor=random.choice(population) if population else 1)
        shortages += result["new_shortage"] > 0
    return round(shortages / 64, 4)


def calculate(ecr: dict, snapshot: dict, active_changes: list[dict], as_of: date, horizon: int, seed: int) -> dict:
    part_master = {item["id"]: item for item in snapshot["parts"]}
    try:
        old, new = (part_master[ecr[field]] for field in ("old_part_id", "new_part_id"))
    except KeyError as exc:
        raise ValueError("The snapshot must contain both replacement parts") from exc
    old_number, new_number = old["part_number"], new["part_number"]
    old_usage, old_demand, old_history, old_start, _, old_pos = _part_plan(snapshot, old_number, as_of, horizon)
    new_usage, new_demand, new_history, new_start, safety, new_pos = _part_plan(snapshot, new_number, as_of, horizon)
    demand = (old_demand, new_demand)
    stock = (old_start, new_start)
    receipts = (old_pos, new_pos)
    prices = {row["part_number"]: row["unit_price"] for row in snapshot["prices"]}
    unit_prices = (prices.get(old_number), prices.get(new_number))
    effective = date.fromisoformat(ecr["proposed_effective_date"])
    effectivity = (effective - as_of).days
    base = _net(stock, demand, receipts, effectivity, horizon)
    base_exposure = _exposure(base, effectivity, horizon, safety, unit_prices)
    base_cost = _total_value(base_exposure)

    conflicts = find_conflicts(ecr, snapshot, active_changes, base, as_of)
    suppliers = {row["supplier_code"]: row for row in snapshot["suppliers"]}
    current_codes = {order["supplier_code"] for order in snapshot["open_pos"]
                     if order["part_number"] == new_number}
    if new["supplier_code"]:
        current_codes.add(new["supplier_code"])
    primary = suppliers.get(new["supplier_code"]) if new["supplier_code"] else None
    if primary is None and len(current_codes) == 1:
        primary = suppliers.get(next(iter(current_codes)))
    reliability = primary["on_time_rate"] * 100 if primary else 50
    allowed = _limit(snapshot, {new["id"]}, "max_expedite_days", effective) or 0
    expedited = [(max(0, day - allowed) if day > effectivity else day, quantity) for day, quantity in new_pos]
    retained_orders = [(day, quantity) for day, quantity in old_pos if day < effectivity]
    excluded = {row["supplier_code"] for row in snapshot["restrictions"] if row["part_number"] == new_number}
    known_suppliers = set(snapshot.get("part_suppliers", {}).get(new_number, ()))
    alternatives = sorted(
        (row for code, row in suppliers.items() if code in known_suppliers
         and code not in current_codes and code not in excluded
         and row["lead_time_days"] < horizon * 7),
        key=lambda row: (row["lead_time_days"], -row["on_time_rate"], row["supplier_code"]),
    )
    alternate = alternatives[0] if alternatives else None
    capacity = _limit(snapshot, {new["id"]}, "weekly_capacity", effective)
    alternate_quantity = min(base["new_shortage"], capacity) if capacity is not None else base["new_shortage"]
    alternate_order = [(alternate["lead_time_days"], alternate_quantity)] if alternate and alternate_quantity else []
    old_has_stock = old_start > 0 or any(quantity > 0 for _, quantity in old_pos)
    old_has_usage = bool(old_demand) or bool(old_usage)
    has_new_shortage = base["new_shortage"] > 0
    can_defer_old_pos = retained_orders != old_pos
    can_expedite_new_pos = expedited != new_pos
    can_use_alternate = bool(alternate_order)

    alternatives_to_test = (
        ("S1", "Consume old stock", receipts, True,
         old_has_stock and old_has_usage and effectivity < horizon * 7,
         85 if old_has_stock else 0, reliability, 85, None, 0),
        ("S2", "Defer or cancel old-part POs", (retained_orders, new_pos), False,
         can_defer_old_pos and old_has_usage,
         80 if can_defer_old_pos else 0, reliability, 75, None, None),
        ("S3", "Expedite new-part POs", (old_pos, expedited), False,
         can_expedite_new_pos and has_new_shortage,
         70 if can_expedite_new_pos else 0, reliability, 65, None, None),
        ("S4", "Use an alternate supplier", (old_pos, new_pos + alternate_order), False,
         can_use_alternate and has_new_shortage,
         (70 if alternate_order and alternate["lead_time_days"] <= effectivity else 35 if alternate_order else 0),
         alternate["on_time_rate"] * 100 if alternate_order else 0, 55,
         alternate["supplier_code"] if alternate_order else None,
         _value(alternate_quantity, unit_prices[1]) if alternate_order else None),
    )
    scenarios = []
    for (code, label, planned_receipts, consume, eligible, feasible, supplier, risk,
         alternate_code, action_cost) in alternatives_to_test:
        result = _net(stock, demand, planned_receipts, effectivity, horizon, use_old=consume, keep_weeks=False)
        exposure = _exposure(result, effectivity, horizon, safety, unit_prices)
        cost = _total_value(exposure)
        if cost is not None and action_cost is not None:
            cost += action_cost
        baseline_shortage = base["old_shortage"] + base["new_shortage"]
        shortage = result["old_shortage"] + result["new_shortage"]
        components = {
            "shortage_avoidance": 100 * max(0, 1 - shortage / max(1e-9, baseline_shortage, shortage)),
            "cost": 50 if cost is None or base_cost is None else 100 * max(0, 1 - cost / max(1, base_cost, cost)),
            "feasibility": feasible,
            "supplier_risk": supplier,
            "implementation_risk": risk,
        }
        scenarios.append({
            "id": code, "label": label, "eligible": eligible, "score": score_scenario(components),
            "components": {key: round(value, 4) for key, value in components.items()},
            "alternate_supplier_code": alternate_code, "shortage_quantity": shortage, "exposure": exposure,
            "action_cost": action_cost,
        })
    for week, row in enumerate(base["weeks"]):
        row.update(
            week=week + 1, starts=(as_of + timedelta(weeks=week)).isoformat(),
            effectivity=week * 7 <= effectivity < (week + 1) * 7,
        )
    eligible = [scenario for scenario in scenarios if scenario["eligible"]]
    return {
        "old_part": old_number, "new_part": new_number,
        "affected_assemblies": sorted(set(old_usage) | set(new_usage)),
        "proposed_effective_date": effective.isoformat(),
        "effective_date_check": _effective_date_check(base["cutover"], new_pos, as_of, effectivity),
        "projection": base["weeks"], "exposure": base_exposure,
        "old_shortage_quantity": base["old_shortage"], "new_shortage_quantity": base["new_shortage"],
        "new_shortage_probability": _probability(stock, demand, receipts, effectivity, horizon,
                                                 (old_history, new_history), seed),
        "recommended_scenario": max(eligible, key=lambda item: item["score"])["id"] if eligible else None,
        "scenarios": scenarios, "conflicts": conflicts,
    }
