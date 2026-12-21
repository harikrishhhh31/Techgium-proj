import { useEffect, useState } from "react"
import type { ReactNode } from "react"
import { plannerApi } from "./api"
import type { PlannerDecision, Precedent, ReviewPayload } from "./types"
import { fmtDate, fmtDateTime, label } from "./types"
import { SeverityBadge, StatusBadge } from "./Inbox"
import { API_BASE } from "../../api/client"
import { reportFields, reportNotes } from "../../api/resource"
import { Badge, DetailGrid } from "../resource/ui"

const reportEntries = Object.entries({ ...reportFields, ...reportNotes })

export default function ChangeReview({ ecrId, onBack }: { ecrId: number; onBack: () => void }) {
  const [data, setData] = useState<ReviewPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [includeIneligible, setIncludeIneligible] = useState(false)
  // decision form
  const [decision, setDecision] = useState("approve")
  const [reason, setReason] = useState("")
  const [selectedScenario, setSelectedScenario] = useState("")
  const [conditions, setConditions] = useState<string[]>([""])

  const load = () => {
    const c = new AbortController()
    setLoading(true); setError(null)
    plannerApi.review(ecrId, c.signal).then(r => {
      setData(r)
      const rec = r.analysis?.recommended_scenario
      if (rec) setSelectedScenario(rec)
    }, e => { if (!c.signal.aborted) setError(e.message) }).finally(() => { if (!c.signal.aborted) setLoading(false) })
    return () => c.abort()
  }
  useEffect(() => { setIncludeIneligible(false); return load() }, [ecrId])

  const submit = async () => {
    setBusy(true); setError(null); setMsg(null)
    try {
      const body: any = { decision, reason }
      if (decision === "approve" || decision === "approve_with_conditions") body.selected_scenario = selectedScenario || null
      if (decision === "approve_with_conditions") body.conditions = conditions.map(c => c.trim()).filter(Boolean)
      if (data?.analysis?.run_id) body.analysis_run_id = data.analysis.run_id
      await plannerApi.decide(ecrId, body)
      setMsg("Decision recorded.")
      setReason(""); setConditions([""])
      load()
    } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }

  const startReview = async () => {
    setBusy(true); setError(null); setMsg(null)
    try { await plannerApi.startReview(ecrId); setMsg("ECR moved to under review."); load() }
    catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }

  if (loading) return <div className="text-sm text-slate-500">Loading review…</div>
  if (error && !data) return <div className="space-y-3"><div role="alert" className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div><button className="text-sm text-brand-700 underline" onClick={onBack}>Back to inbox</button></div>
  if (!data) return null

  const ecr = data.ecr
  const fields = ecr.fields
  const report = data.resource_report
  const analysis = data.analysis
  const scenarios = analysis?.scenarios ?? []
  const visibleScenarios = includeIneligible ? scenarios : scenarios.filter((scenario: any) => scenario.eligible)
  const supplierEvidence = data.supplier_evidence
  const supplierStats = (supplier: { supplier_code: string; lead_time_days: number; on_time_rate: number }) =>
    `${supplier.supplier_code}: ${supplier.lead_time_days} day lead time, ${(supplier.on_time_rate * 100).toFixed(0)}% on time`
  const scenarioAction: Record<string, string> = {
    S1: "Apply remaining old-part stock to new-part demand after cutover.",
    S2: "Remove old-part PO receipts due on or after cutover from the plan.",
    S3: "Bring forward open new-part PO receipts by the allowed expedite days.",
    S4: "Model an additional new-part order from a different linked, unrestricted supplier.",
  }
  const scenarioLimit: Record<string, string> = {
    S1: "Engineering approval for using the old part after cutover and any rework cost are not modeled.",
    S2: "PO cancellation or deferral is not confirmed. Fees and refunds are not modeled.",
    S3: "Earlier delivery is not supplier-confirmed. Expedite fees are not modeled.",
    S4: "Supplier-specific quotes, available capacity, and delivery commitments are not recorded. Action cost uses the part price; lead time and on-time rate do not confirm delivery.",
  }
  const conflicts = analysis?.conflicts ?? []
  const needsScenario = decision === "approve" || decision === "approve_with_conditions"
  const canDecide = reason.trim().length > 0 && (!needsScenario || scenarios.some((scenario: any) => scenario.id === selectedScenario && scenario.eligible)) && (decision !== "approve_with_conditions" || conditions.some(c => c.trim()))

  return <div className="space-y-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <button className="text-sm text-brand-700 underline mb-1" onClick={onBack}>← Back to inbox</button>
        <h2 className="text-xl font-semibold">Change Review — ECR-{ecr.ecr_id}</h2>
        <p className="text-sm text-slate-500">{fields.title}</p>
      </div>
      <div className="flex items-center gap-2">
        <StatusBadge value={ecr.status} />
        {ecr.status === "submitted" && <button className="rounded border px-3 py-2 text-sm hover:bg-slate-50 disabled:opacity-50" disabled={busy} onClick={startReview}>Mark under review</button>}
      </div>
    </div>
    {error && <div role="alert" className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
    {msg && <div className="rounded border border-green-200 bg-green-50 p-3 text-sm text-green-800">{msg}</div>}

    <div className="grid gap-4">
      <Panel title="Change details">
        <div className="space-y-4">
          <DetailGrid columns="sm:grid-cols-2" pairs={[
            ["Reason for change", fields.reason || "No reason provided."], ["Change type", label(fields.change_type)],
          ]} />
          <DetailGrid columns="sm:grid-cols-2" pairs={[
            ["Description", fields.description || "No description provided."],
            ["Priority", fields.priority ? <Badge value={fields.priority} /> : "Not specified."],
          ]} />
          <DetailGrid columns="sm:grid-cols-2" pairs={[
            ["Old part", fields.old_part_number ?? `ID ${fields.old_part_id}`],
            ["New part", fields.new_part_number ?? `ID ${fields.new_part_id}`],
          ]} />
          <DetailGrid columns="sm:grid-cols-2" pairs={[
            ["Risk notes", fields.risk_notes || "No risk notes provided."],
            ["Attachments", fields.attachments?.length
              ? <span className="flex flex-col gap-1">{fields.attachments.map((name, index) =>
                <a key={index} className="text-brand-600 underline" target="_blank" rel="noreferrer"
                  href={`${API_BASE}/change-control/ecrs/${ecr.ecr_id}/attachments/${index}`}>{name.split('/').pop()}</a>)}</span>
              : "None listed"],
          ]} />
          <DetailGrid columns="sm:grid-cols-2" pairs={[
            ["Affected products", fields.affected_products?.join(", ") || "None provided"],
            ["Expected benefit", fields.expected_benefit || "None provided"],
            ["Customer or market basis", fields.customer_or_market_basis || "None provided"],
            ["Preferred option", fields.preferred_option || "None provided"],
            ["ECR", `ECR-${ecr.ecr_id} (rev ${ecr.revision})`], ["Requester", fields.requester],
            ["Proposed effectivity", fmtDate(fields.proposed_effective_date)], ["Submitted", fmtDateTime(ecr.submitted_at)],
          ]} />
        </div>
      </Panel>

      <Panel title="Resource Planning report" subtitle={report ? `Status: ${label(report.status)} · updated ${fmtDateTime(report.updated_at)}` : "No submitted resource report"}>
        {!report ? <p className="text-sm text-slate-500">The resource report for this revision is not available.</p> :
          <div className="space-y-3 text-sm">
            <div className="flex flex-wrap gap-2"><StatusBadge value={report.status} /><span className="text-slate-600">Risk severity <strong>{report.risk_level ? label(report.risk_level) : "Unassessed"}</strong></span></div>
            <dl className="space-y-2">
              {reportEntries.map(([key, lbl]) => <div key={key}><dt className="text-slate-500">{lbl}</dt><dd className="whitespace-pre-wrap break-words">{report[key] || "None provided"}</dd></div>)}
            </dl>
            {report.analysis_reference && <p className="text-xs text-slate-500">Analysis reference: run #{report.analysis_reference.run_id} ({report.analysis_reference.as_of})</p>}
          </div>}
      </Panel>
    </div>

    <Panel title="Scenario comparison" subtitle={analysis ? `Run #${analysis.run_id} · as of ${analysis.as_of} · horizon ${analysis.horizon_weeks}w` : "No analysis run available"}
      action={analysis && <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-700">
        <input type="checkbox" checked={includeIneligible} onChange={event => setIncludeIneligible(event.target.checked)} />
        Include ineligible
      </label>}>
      {!analysis ? <p className="text-sm text-slate-500">No analysis has been run for this revision.</p> : <>
        <div className="mb-4 grid gap-3 sm:grid-cols-4 text-sm">
          <Metric label="Recommended" value={analysis.recommended_scenario || "-"} />
          <Metric label="New-part shortage qty" value={String(analysis.new_shortage_quantity ?? "-")} />
          <Metric label="Shortage probability" value={analysis.new_shortage_probability != null ? `${(analysis.new_shortage_probability * 100).toFixed(1)}%` : "-"} />
          <Metric label="Old obsolete qty" value={String(analysis.exposure?.old_obsolete_quantity ?? "-")} />
        </div>
        <p className="mb-4 text-xs text-slate-500">These are modeled outcomes from a saved snapshot. Eligibility and score do not confirm that an action can be executed.</p>
        <div className="space-y-4">
          {visibleScenarios.length === 0 && <p className="text-sm text-slate-500">
            {scenarios.length ? "No eligible scenarios. Select Include ineligible to see the results." : "No scenarios in this analysis."}
          </p>}
          {visibleScenarios.map((s: any) => {
            const misclassified = s.id === "S4" && supplierEvidence?.current.some(supplier => supplier.supplier_code === s.alternate_supplier_code)
            return <section key={s.id} className={`rounded-lg border p-4 ${s.id === analysis.recommended_scenario ? "border-green-300 bg-green-50" : "border-slate-200"}`} aria-labelledby={`scenario-${s.id}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 id={`scenario-${s.id}`} className="font-semibold">{s.id} · {s.label}</h3>
                <div className="flex gap-2 text-xs"><Badge value={s.eligible ? "Model eligible" : "Model ineligible"} />{s.id === analysis.recommended_scenario && <Badge value="Recommended" />}</div>
              </div>
              <div className="mt-3 grid gap-4 text-sm lg:grid-cols-2">
                <div className="space-y-3">
                  <div><h4 className="font-medium">Proposed action</h4><p className="text-slate-700">{scenarioAction[s.id] ?? s.label}</p></div>
                  <div><h4 className="font-medium">Evidence and limits</h4>
                    {s.id === "S4" && <div className="mt-1 space-y-1 text-slate-700">
                      <p>Current supplier: {supplierEvidence?.current.length ? supplierEvidence.current.map(supplierStats).join("; ") : "none identified in the saved snapshot"}.</p>
                      <p>Other suppliers: {supplierEvidence?.alternatives.length
                        ? supplierEvidence.alternatives.map(supplier => `${supplierStats(supplier)} (${supplier.restricted ? "restricted" : supplier.qualified ? "linked and unrestricted" : "not qualified for this scenario"})`).join("; ")
                        : "none listed in the saved snapshot"}.</p>
                      {s.alternate_supplier_code && <p>Modeled supplier: {s.alternate_supplier_code}.</p>}
                    </div>}
                    {misclassified && <p className="mt-1 font-medium text-amber-800">This saved run used a current PO supplier as an alternative. Its outcome and score are stale; run a new analysis.</p>}
                    <p className="mt-1 text-slate-600">{scenarioLimit[s.id]}</p>
                  </div>
                </div>
                <div><h4 className="font-medium">Modeled result</h4>
                  <dl className="mt-1 grid grid-cols-2 gap-x-4 gap-y-2 text-slate-700">
                    <div><dt className="text-slate-500">Peak shortage</dt><dd>{s.shortage_quantity ?? "Unavailable"} units</dd></div>
                    <div><dt className="text-slate-500">Peak shortage reduction</dt><dd>{s.shortage_quantity != null ? Math.max(0, (analysis.old_shortage_quantity ?? 0) + (analysis.new_shortage_quantity ?? 0) - s.shortage_quantity) : "Unavailable"} units</dd></div>
                    <div><dt className="text-slate-500">Old obsolete value</dt><dd>{s.exposure?.old_obsolete_value ?? "Unavailable"}</dd></div>
                    <div><dt className="text-slate-500">New excess value</dt><dd>{s.exposure?.new_excess_value ?? "Unavailable"}</dd></div>
                    <div><dt className="text-slate-500">Estimated action cost</dt><dd>{s.action_cost ?? "Not estimated"}</dd></div>
                    <div><dt className="text-slate-500">Model score</dt><dd>{s.score ?? "Unavailable"} / 100</dd></div>
                  </dl>
                </div>
              </div>
            </section>
          })}
        </div>
      </>}
    </Panel>

    <Panel title="Conflict panel" subtitle="Conflicts with rule and suggested action">
      {conflicts.length === 0 ? <p className="text-sm text-slate-500">No conflicts detected.</p> :
        <div className="space-y-2">
          {conflicts.map((c: any, i: number) => <div key={i} className={`rounded border p-3 text-sm ${c.severity==="high"||c.severity==="critical"?"bg-red-50 border-red-200":c.severity==="medium"?"bg-amber-50 border-amber-200":"bg-slate-50 border-slate-200"}`}>
            <div className="flex flex-wrap items-center gap-2"><SeverityBadge value={c.severity} /><span className="font-medium">{c.rule_id}</span></div>
            <div className="mt-1">{c.message}</div>
            <div className="mt-1 text-slate-600"><span className="font-medium">Suggested action:</span> {c.recommendation}</div>
          </div>)}
        </div>}
    </Panel>

    <Panel title="Similar past decisions" subtitle="Relevant precedents from recorded decisions, with the stored outcome label">
      {data.precedents.length === 0 ? <p className="text-sm text-slate-500">No similar past ECR decisions found.</p> :
        <div className="space-y-3">
          {data.precedents.map((p: Precedent) => <div key={`${p.ecr_id}-${p.decision.id}`} className="rounded border p-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">ECR-{p.ecr_id} (rev {p.revision})</span>
              <StatusBadge value={p.decision.decision} />
              {p.resource_risk_level && <span className="text-xs text-slate-600">Resource risk: {label(p.resource_risk_level)}</span>}
              <span className="text-xs text-slate-500">{p.conflict_count} conflict{p.conflict_count === 1 ? "" : "s"}</span>
            </div>
            <div className="mt-1 text-slate-700">{p.title || "Untitled ECR"}</div>
            <div className="mt-1 text-slate-600">Why similar: {p.match_reasons.join(", ") || "related record"}</div>
            <div className="mt-1"><span className="font-medium">Outcome:</span> {p.outcome}</div>
            <div className="mt-1 text-slate-600"><span className="font-medium">Decision reason:</span> {p.decision.reason}</div>
            {p.decision.conditions.length > 0 && <div className="mt-1 text-slate-600"><span className="font-medium">Conditions:</span> {p.decision.conditions.join("; ")}</div>}
            <div className="mt-1 text-xs text-slate-500">Decided {fmtDateTime(p.decision.created_at)} by {p.decision.planner}</div>
          </div>)}
        </div>}
    </Panel>

    <Panel title="Decision brief" subtitle="Plain-language summary generated from the engine's verified numbers">
      {data.decisions[0]?.brief ? <div className="space-y-2 text-sm">
        <p className="whitespace-pre-wrap">{data.decisions[0].brief}</p>
        <p className="text-xs text-slate-500">Source: {data.decisions[0].brief_source} � verified: {String(data.decisions[0].brief_verified)}</p>
      </div> : analysis ? <p className="text-sm text-slate-600">A verified brief will be generated and stored when a decision is recorded. Current run: projected new-part shortage {analysis.new_shortage_quantity} units, shortage probability {analysis.new_shortage_probability}, obsolete old stock {analysis.exposure?.old_obsolete_quantity} units.</p>
        : <p className="text-sm text-slate-500">No analysis available for a brief.</p>}
    </Panel>

    <Panel title="Record decision" subtitle="Approve, approve with conditions, hold, return with feedback, or reject. A reason is required.">
      <div className="grid gap-4 lg:grid-cols-2 text-sm">
        <div className="space-y-3">
          <label className="block">Action
            <select className="mt-1 w-full rounded border px-3 py-2" value={decision} onChange={e => setDecision(e.target.value)}>
              <option value="approve">Approve</option>
              <option value="approve_with_conditions">Approve with conditions</option>
              <option value="hold">Hold</option>
              <option value="return">Return with feedback to Change Management</option>
              <option value="reject">Reject</option>
            </select>
          </label>
          {needsScenario && <label className="block">Selected scenario (required for approval)
            <select className="mt-1 w-full rounded border px-3 py-2" value={selectedScenario} onChange={e => setSelectedScenario(e.target.value)}>
              <option value="">Select an eligible scenario…</option>
              {scenarios.filter((s:any)=>s.eligible).map((s:any)=><option key={s.id} value={s.id}>{s.id} — {s.label} (score {s.score})</option>)}
            </select>
          </label>}
          <label className="block">Reason (required)
            <textarea className="mt-1 w-full rounded border px-3 py-2 min-h-[100px]" value={reason} onChange={e => setReason(e.target.value)} placeholder="Explain the decision for audit and requester feedback." />
          </label>
        </div>
        <div className="space-y-3">
          {decision === "approve_with_conditions" && <div>
            <div className="mb-1 font-medium">Conditions (required)</div>
            {conditions.map((c, i) => <div key={i} className="flex gap-2 mb-2">
              <input className="w-full rounded border px-3 py-2" value={c} onChange={e => setConditions(conditions.map((x,idx)=>idx===i?e.target.value:x))} placeholder={`Condition ${i+1}`} />
              <button type="button" className="rounded border px-2 text-slate-600" onClick={() => setConditions(conditions.filter((_,idx)=>idx!==i))} aria-label="Remove condition">×</button>
            </div>)}
            <button type="button" className="rounded border px-3 py-1.5 text-sm hover:bg-slate-50" onClick={() => setConditions([...conditions, ""])}>Add condition</button>
          </div>}
          {decision === "return" && <p className="text-slate-600">The reason will be sent back to Change Management as requester feedback.</p>}
          <button disabled={busy || !canDecide} className="rounded bg-brand-600 px-4 py-2 text-white hover:bg-brand-700 disabled:opacity-50" onClick={submit}>
            {busy ? "Recording…" : "Record decision"}
          </button>
        </div>
      </div>
    </Panel>

    <Panel title="Decision history" subtitle="Previous decisions for this ECR">
      {data.decisions.length === 0 ? <p className="text-sm text-slate-500">No decisions recorded yet.</p> :
        <div className="overflow-auto"><table className="min-w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs text-slate-600"><tr>{["When","Revision","Decision","Scenario","Planner","Reason","Conditions"].map(h=><th key={h} className="px-3 py-2 font-semibold">{h}</th>)}</tr></thead>
          <tbody className="divide-y">
            {data.decisions.map((d: PlannerDecision) => <tr key={d.id}>
              <td className="px-3 py-2 whitespace-nowrap">{fmtDateTime(d.created_at)}</td>
              <td className="px-3 py-2">{d.revision}</td>
              <td className="px-3 py-2"><StatusBadge value={d.decision} /></td>
              <td className="px-3 py-2">{d.selected_scenario || "-"}</td>
              <td className="px-3 py-2">{d.planner}</td>
              <td className="px-3 py-2 min-w-[14rem] whitespace-pre-wrap">{d.reason}</td>
              <td className="px-3 py-2">{d.conditions.length ? d.conditions.join("; ") : "-"}</td>
            </tr>)}
          </tbody>
        </table></div>}
    </Panel>
  </div>
}

function Panel({ title, subtitle, action, children }: { title: string; subtitle?: string; action?: ReactNode; children: ReactNode }) {
  return <section className="rounded-lg border bg-white">
    <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
      <div><h3 className="font-semibold">{title}</h3>{subtitle && <p className="text-sm text-slate-500">{subtitle}</p>}</div>
      {action}
    </div>
    <div className="p-4">{children}</div>
  </section>
}
function Item({ k, v }: { k: string; v: string }) { return <div><dt className="text-slate-500">{k}</dt><dd className="mt-0.5">{v || "-"}</dd></div> }
function Metric({ label, value }: { label: string; value: string }) { return <div className="rounded border bg-slate-50 p-3"><div className="text-slate-500">{label}</div><div className="mt-1 text-lg font-semibold">{value}</div></div> }
