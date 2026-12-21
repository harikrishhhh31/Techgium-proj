import { useEffect, useState } from "react"
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Legend } from "recharts"
import { plannerApi } from "./api"
import type { AssistantAnswer, PlannerDecision, Precedent, ReviewPayload } from "./types"
import { fmtDate, fmtDateTime, label } from "./types"
import { SeverityBadge, StatusBadge } from "./Inbox"
import { API_BASE } from "../../api/client"

const reportFields = [
  ["stock_exposure","Stock exposure"],["shortage_risk","Shortage risk"],["lead_time_check","Lead-time check"],
  ["cost_questions","Cost questions"],["stock_dumping_questions","Stock dumping questions"],["summary","Summary"],
  ["mitigation","Mitigation"],["identified_risks","Identified risks"],["operational_actions","Operational actions"],
  ["recommendations","Recommendations"],["additional_remarks","Additional remarks"],
] as const

export default function ChangeReview({ ecrId, onBack }: { ecrId: number; onBack: () => void }) {
  const [data, setData] = useState<ReviewPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // decision form
  const [decision, setDecision] = useState("approve")
  const [reason, setReason] = useState("")
  const [selectedScenario, setSelectedScenario] = useState("")
  const [conditions, setConditions] = useState<string[]>([""])
  const [question, setQuestion] = useState("")
  const [asking, setAsking] = useState(false)
  const [chat, setChat] = useState<AssistantAnswer[]>([])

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
  useEffect(() => { setChat([]); setQuestion(""); return load() }, [ecrId])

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

  const ask = async (q?: string) => {
    const text = (q ?? question).trim()
    if (!text) return
    setAsking(true); setError(null)
    try {
      const answer = await plannerApi.askAssistant(ecrId, text)
      setChat(c => [{ ...answer, question: text }, ...c])
      setQuestion("")
    } catch (e: any) { setError(e.message) } finally { setAsking(false) }
  }

  if (loading) return <div className="text-sm text-slate-500">Loading review…</div>
  if (error && !data) return <div className="space-y-3"><div role="alert" className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div><button className="text-sm text-brand-700 underline" onClick={onBack}>Back to inbox</button></div>
  if (!data) return null

  const ecr = data.ecr
  const fields = ecr.fields
  const report = data.resource_report
  const analysis = data.analysis
  const scenarios = analysis?.scenarios ?? []
  const conflicts = analysis?.conflicts ?? []
  const chart = scenarios.map((s: any) => ({ name: s.id, cost: s.action_cost ?? (s.exposure?.old_obsolete_value ?? 0) + (s.exposure?.new_excess_value ?? 0), shortage: s.shortage_quantity ?? 0, score: s.score ?? 0 }))
  const needsScenario = decision === "approve" || decision === "approve_with_conditions"
  const canDecide = reason.trim().length > 0 && (!needsScenario || !!selectedScenario) && (decision !== "approve_with_conditions" || conditions.some(c => c.trim()))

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

    <div className="grid gap-4 xl:grid-cols-2">
      <Panel title="Change Management request" subtitle="Submitted ECR revision">
        <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2">
          <Item k="ECR" v={`ECR-${ecr.ecr_id} (rev ${ecr.revision})`} />
          <Item k="Requester" v={fields.requester} />
          <Item k="Change type" v={label(fields.change_type)} />
          <Item k="Priority" v={label(fields.priority)} />
          <Item k="Proposed effectivity" v={fmtDate(fields.proposed_effective_date)} />
          <Item k="Submitted" v={fmtDateTime(ecr.submitted_at)} />
          <Item k="Old part ID" v={String(fields.old_part_id)} />
          <Item k="New part ID" v={String(fields.new_part_id)} />
          <div className="sm:col-span-2"><dt className="text-slate-500">Reason</dt><dd className="mt-0.5 whitespace-pre-wrap">{fields.reason || "-"}</dd></div>
          {fields.risk_notes && <div className="sm:col-span-2"><dt className="text-slate-500">Risk notes</dt><dd className="mt-0.5 whitespace-pre-wrap">{fields.risk_notes}</dd></div>}
          {fields.attachments?.length ? <div className="sm:col-span-2"><dt className="text-slate-500">Attachments</dt>
            <dd className="mt-0.5 flex flex-col gap-1">{fields.attachments.map((name, index) =>
              <a key={index} className="text-brand-600 underline" target="_blank" rel="noreferrer"
                href={`${API_BASE}/change-control/ecrs/${ecr.ecr_id}/attachments/${index}`}>{name.split('/').pop()}</a>)}</dd></div> : null}
        </dl>
      </Panel>

      <Panel title="Resource Planning report" subtitle={report ? `Status: ${label(report.status)} · updated ${fmtDateTime(report.updated_at)}` : "No submitted resource report"}>
        {!report ? <p className="text-sm text-slate-500">The resource report for this revision is not available.</p> :
          <div className="space-y-3 text-sm">
            <div className="flex flex-wrap gap-2"><StatusBadge value={report.status} />{report.risk_level && <span className="text-slate-600">Risk: <strong>{label(report.risk_level)}</strong></span>}</div>
            <dl className="space-y-2">
              {reportFields.map(([key, lbl]) => report[key] ? <div key={key}><dt className="text-slate-500">{lbl}</dt><dd className="whitespace-pre-wrap">{String(report[key])}</dd></div> : null)}
            </dl>
            {report.analysis_reference && <p className="text-xs text-slate-500">Analysis reference: run #{report.analysis_reference.run_id} ({report.analysis_reference.as_of})</p>}
          </div>}
      </Panel>
    </div>

    <Panel title="Scenario comparison" subtitle={analysis ? `Run #${analysis.run_id} · as of ${analysis.as_of} · horizon ${analysis.horizon_weeks}w` : "No analysis run available"}>
      {!analysis ? <p className="text-sm text-slate-500">No analysis has been run for this revision.</p> : <>
        <div className="mb-4 grid gap-3 sm:grid-cols-4 text-sm">
          <Metric label="Recommended" value={analysis.recommended_scenario || "-"} />
          <Metric label="New-part shortage qty" value={String(analysis.new_shortage_quantity ?? "-")} />
          <Metric label="Shortage probability" value={analysis.new_shortage_probability != null ? `${(analysis.new_shortage_probability * 100).toFixed(1)}%` : "-"} />
          <Metric label="Old obsolete qty" value={String(analysis.exposure?.old_obsolete_quantity ?? "-")} />
        </div>
        <div className="overflow-auto">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs text-slate-600"><tr>
              {["Scenario","Eligible","Score","Shortage qty","Action cost","Obsolete value","Excess value","Feasibility"].map(h=><th key={h} className="px-3 py-2 font-semibold">{h}</th>)}
            </tr></thead>
            <tbody className="divide-y">
              {scenarios.map((s: any) => <tr key={s.id} className={s.id === analysis.recommended_scenario ? "bg-green-50" : ""}>
                <td className="px-3 py-2 font-medium">{s.id} — {s.label}{s.id === analysis.recommended_scenario ? <span className="ml-2 text-xs text-green-700">(recommended)</span> : ""}</td>
                <td className="px-3 py-2">{s.eligible ? <span className="text-green-700">Yes</span> : <span className="text-slate-500">No</span>}</td>
                <td className="px-3 py-2 tabular-nums">{s.score}</td>
                <td className="px-3 py-2 tabular-nums">{s.shortage_quantity}</td>
                <td className="px-3 py-2 tabular-nums">{s.action_cost ?? "-"}</td>
                <td className="px-3 py-2 tabular-nums">{s.exposure?.old_obsolete_value ?? "-"}</td>
                <td className="px-3 py-2 tabular-nums">{s.exposure?.new_excess_value ?? "-"}</td>
                <td className="px-3 py-2 tabular-nums">{s.components?.feasibility ?? "-"}</td>
              </tr>)}
            </tbody>
          </table>
        </div>
        {chart.length > 0 && <div className="mt-4 h-64"><ResponsiveContainer width="100%" height="100%">
          <BarChart data={chart}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="name" /><YAxis /><Tooltip /><Legend />
            <Bar dataKey="score" fill="#1f5bd6" name="Score" /><Bar dataKey="shortage" fill="#f59e0b" name="Shortage qty" />
          </BarChart>
        </ResponsiveContainer></div>}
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

    <Panel title="Planning assistant" subtitle="Ask questions about this ECR. Answers are grounded in stored analysis, conflicts, forecast, scenarios, and resource report.">
      <div className="space-y-3 text-sm">
        <div className="flex flex-wrap gap-2">
          {["What is the impact and shortage risk?", "Explain the forecast and effectivity timing.", "Which conflicts block approval?", "Compare scenarios and recommendation."].map(q =>
            <button key={q} type="button" className="rounded border px-2 py-1 text-xs hover:bg-slate-50 disabled:opacity-50" disabled={asking} onClick={() => ask(q)}>{q}</button>
          )}
        </div>
        <div className="flex gap-2">
          <input className="w-full rounded border px-3 py-2" value={question} onChange={e => setQuestion(e.target.value)} placeholder="Ask about impact, forecast, conflicts, or scenarios..." onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); ask() } }} />
          <button type="button" className="rounded bg-slate-800 px-3 py-2 text-white hover:bg-slate-900 disabled:opacity-50" disabled={asking || !question.trim()} onClick={() => ask()}>{asking ? "Asking..." : "Ask"}</button>
        </div>
        {!analysis && <p className="text-slate-500">No stored analysis run yet; the assistant can only report that gap.</p>}
        {chat.length === 0 ? <p className="text-slate-500">No questions yet.</p> :
          <div className="space-y-3">
            {chat.map((a, i) => <div key={i} className="rounded border bg-slate-50 p-3">
              <div className="font-medium">Q: {a.question}</div>
              <div className="mt-1 whitespace-pre-wrap text-slate-700">{a.answer}</div>
              {a.citations?.length > 0 && <div className="mt-2 text-xs text-slate-500">Grounded in: {a.citations.join(", ")}</div>}
            </div>)}
          </div>}
      </div>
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

function Panel({ title, subtitle, children }: { title: string; subtitle?: string; children: any }) {
  return <section className="rounded-lg border bg-white"><div className="border-b px-4 py-3"><h3 className="font-semibold">{title}</h3>{subtitle && <p className="text-sm text-slate-500">{subtitle}</p>}</div><div className="p-4">{children}</div></section>
}
function Item({ k, v }: { k: string; v: string }) { return <div><dt className="text-slate-500">{k}</dt><dd className="mt-0.5">{v || "-"}</dd></div> }
function Metric({ label, value }: { label: string; value: string }) { return <div className="rounded border bg-slate-50 p-3"><div className="text-slate-500">{label}</div><div className="mt-1 text-lg font-semibold">{value}</div></div> }
