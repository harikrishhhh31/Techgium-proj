"""Grounded planning assistant answers from stored analysis results."""

from __future__ import annotations

from typing import Any


def _fmt_money(value: Any) -> str:
    if value is None:
        return "unknown"
    return f"{value}"


def _scenario_line(item: dict) -> str:
    status = "eligible" if item.get("eligible") else "not eligible"
    rec = ""
    return (
        f"{item.get('id')} {item.get('label')} ({status}, score {item.get('score')}, "
        f"shortage {item.get('shortage_quantity')}, action cost {_fmt_money(item.get('action_cost'))}, "
        f"obsolete value {_fmt_money((item.get('exposure') or {}).get('old_obsolete_value'))}, "
        f"excess value {_fmt_money((item.get('exposure') or {}).get('new_excess_value'))})"
    )


def _projection_summary(analysis: dict) -> str:
    weeks = analysis.get("projection") or []
    if not weeks:
        return "No forecast projection is stored for this run."
    peak_new = max((w.get("new_shortage", 0) for w in weeks), default=0)
    peak_old = max((w.get("old_shortage", 0) for w in weeks), default=0)
    end = weeks[-1]
    effectivity = next((w for w in weeks if w.get("effectivity")), None)
    parts = [
        f"Forecast horizon is {len(weeks)} week(s) starting {weeks[0].get('starts')}.",
        f"Peak projected new-part shortage is {peak_new} unit(s); peak old-part shortage is {peak_old} unit(s).",
        f"End-of-horizon balances: old {end.get('old_stock')} unit(s), new {end.get('new_stock')} unit(s).",
    ]
    if effectivity:
        parts.append(
            f"Effectivity falls in week {effectivity.get('week')} ({effectivity.get('starts')}), "
            f"with new demand {effectivity.get('new_demand')} and old demand {effectivity.get('old_demand')} in that week."
        )
    return " ".join(parts)


def _conflicts_summary(analysis: dict) -> str:
    conflicts = analysis.get("conflicts") or []
    if not conflicts:
        return "No conflicts were detected by the stored analysis."
    lines = []
    for item in conflicts:
        lines.append(
            f"[{item.get('severity')}] {item.get('rule_id')}: {item.get('message')} "
            f"Suggested action: {item.get('recommendation')}"
        )
    return f"{len(conflicts)} conflict(s) detected. " + " | ".join(lines)


def _scenarios_summary(analysis: dict) -> str:
    scenarios = analysis.get("scenarios") or []
    if not scenarios:
        return "No scenarios are stored for this run."
    recommended = analysis.get("recommended_scenario")
    eligible = [s.get("id") for s in scenarios if s.get("eligible")]
    lines = [_scenario_line(s) for s in scenarios]
    lead = f"Recommended scenario is {recommended}." if recommended else "No scenario is recommended."
    elig = f" Eligible scenario(s): {', '.join(eligible)}." if eligible else " No eligible scenarios."
    return lead + elig + " " + " | ".join(lines)


def _impact_summary(analysis: dict, ecr: dict) -> str:
    fields = (ecr or {}).get("fields") or {}
    exposure = analysis.get("exposure") or {}
    return (
        f"Impact for ECR {ecr.get('ecr_id')} rev {ecr.get('revision')} ({fields.get('title', 'untitled')}): "
        f"old part {fields.get('old_part_id')} -> new part {fields.get('new_part_id')}, "
        f"proposed effectivity {fields.get('proposed_effective_date')}. "
        f"Affected assemblies: {', '.join(analysis.get('affected_assemblies') or []) or 'none'}. "
        f"Projected new-part shortage: {analysis.get('new_shortage_quantity')} unit(s) "
        f"(probability {analysis.get('new_shortage_probability')}). "
        f"Projected old-part shortage: {analysis.get('old_shortage_quantity')} unit(s). "
        f"Obsolete old stock: {exposure.get('old_obsolete_quantity')} unit(s), value {_fmt_money(exposure.get('old_obsolete_value'))}. "
        f"New excess stock: {exposure.get('new_excess_quantity')} unit(s), value {_fmt_money(exposure.get('new_excess_value'))}."
    )


def answer_question(question: str, *, ecr: dict, analysis: dict | None, resource_report: dict | None = None) -> dict:
    q = (question or "").strip()
    ql = q.lower()
    if not q:
        return {"question": q, "answer": "Ask a question about impact, forecast, conflicts, or scenarios.", "citations": [], "grounded": True}

    citations: list[str] = []
    parts: list[str] = []

    if analysis is None:
        return {
            "question": q,
            "answer": "No stored analysis run is available for this ECR revision, so I cannot answer impact/forecast/conflict/scenario questions yet.",
            "citations": ["analysis:missing"],
            "grounded": True,
        }

    wants_impact = any(k in ql for k in ("impact", "affected", "exposure", "obsolete", "shortage", "probability", "risk", "part"))
    wants_forecast = any(k in ql for k in ("forecast", "projection", "week", "horizon", "balance", "demand", "inventory", "stock"))
    wants_conflicts = any(k in ql for k in ("conflict", "blackout", "lead time", "supplier", "contradict"))
    wants_scenarios = any(k in ql for k in ("scenario", "recommend", "option", "s1", "s2", "s3", "s4", "approve", "cost"))

    # If the question is broad/unclear, give a grounded overview.
    if not (wants_impact or wants_forecast or wants_conflicts or wants_scenarios):
        wants_impact = wants_conflicts = wants_scenarios = True

    if wants_impact:
        parts.append(_impact_summary(analysis, ecr))
        citations.extend(["analysis.affected_assemblies", "analysis.exposure", "analysis.new_shortage_quantity", "analysis.new_shortage_probability", "analysis.old_shortage_quantity"])
    if wants_forecast:
        parts.append(_projection_summary(analysis))
        citations.append("analysis.projection")
    if wants_conflicts:
        parts.append(_conflicts_summary(analysis))
        citations.append("analysis.conflicts")
    if wants_scenarios:
        parts.append(_scenarios_summary(analysis))
        citations.extend(["analysis.scenarios", "analysis.recommended_scenario"])

    if resource_report and any(k in ql for k in ("resource", "mitigation", "report", "remark")):
        parts.append(
            f"Resource report ({resource_report.get('status')}, risk {resource_report.get('risk_level') or 'unspecified'}): "
            f"summary: {resource_report.get('summary') or 'none'}. Mitigation: {resource_report.get('mitigation') or 'none'}."
        )
        citations.extend(["resource_report.summary", "resource_report.mitigation", "resource_report.risk_level"])

    # de-dupe citations while preserving order
    seen = set()
    deduped = []
    for c in citations:
        if c not in seen:
            seen.add(c)
            deduped.append(c)

    return {"question": q, "answer": "\n\n".join(parts), "citations": deduped, "grounded": True}
