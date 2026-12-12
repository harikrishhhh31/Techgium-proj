import { useEffect, useState } from 'react'
import { api } from '../api/client'
import { ClipboardCheck, Search, TrendingUp, FileText } from 'lucide-react'
import { PageHeader, Panel, KpiCard, StatusBadge, LoadingBlock, ErrorBanner, EmptyState } from '../components/ui'
import { formatINR, formatNumber, formatDateTime } from '../lib/format'

export default function DecisionLog() {
  const [decisions, setDecisions] = useState<any[]>([])
  const [outcomes, setOutcomes] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [selected, setSelected] = useState<any>(null)
  const [q, setQ] = useState('')
  const [outcomeForm, setOutcomeForm] = useState({ decision_id: '', actual_shortage_qty: '', actual_cost: '', actual_implementation_date: '', notes: '' })

  const load = async () => {
    try {
      setLoading(true)
      const [d, o] = await Promise.all([api.get<any[]>('/decisions'), api.get<any[]>('/outcomes')])
      setDecisions(d); setOutcomes(o)
      if (selected) setSelected(d.find((x: any) => x.id === selected.id) || null)
    } catch (e: any) { setError(e.message) } finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const submitOutcome = async (e: any) => {
    e.preventDefault(); setError(null); setMsg(null)
    try {
      await api.post('/outcomes', {
        decision_id: Number(outcomeForm.decision_id),
        actual_shortage_qty: outcomeForm.actual_shortage_qty === '' ? null : Number(outcomeForm.actual_shortage_qty),
        actual_cost: outcomeForm.actual_cost === '' ? null : Number(outcomeForm.actual_cost),
        actual_implementation_date: outcomeForm.actual_implementation_date || null,
        notes: outcomeForm.notes || null
      })
      setMsg('Outcome recorded. Prediction error computed when a matching prediction exists.')
      setOutcomeForm({ decision_id: '', actual_shortage_qty: '', actual_cost: '', actual_implementation_date: '', notes: '' })
      await load()
    } catch (err: any) { setError(err.message) }
  }

  if (loading) return <LoadingBlock label="Loading decision history..." />

  const filtered = decisions.filter((d: any) => {
    const hay = `${d.id} ${d.ecr_number} ${d.decision} ${d.selected_scenario} ${d.decided_by} ${d.reason || ''}`.toLowerCase()
    return !q || hay.includes(q.toLowerCase())
  })
  const accepted = decisions.filter((d: any) => d.decision === 'accepted').length
  const rejected = decisions.filter((d: any) => d.decision === 'rejected').length
  const edited = decisions.filter((d: any) => d.decision === 'edited').length
  const withOutcome = outcomes.length
  const avgAbsError = (() => {
    const errs = outcomes.map((o: any) => o.prediction_error?.absolute_error).filter((x: any) => typeof x === 'number')
    if (!errs.length) return null
    return errs.reduce((a: number, b: number) => a + b, 0) / errs.length
  })()

  return (
    <div className="space-y-6">
      <PageHeader
        title="Decision Log & Outcomes"
        subtitle="Audit trail of human decisions, selected scenarios, reasoning, and recorded actual outcomes. Predicted vs actual values are shown separately; no learning/retraining is claimed."
      />
      {error && <ErrorBanner message={error} />}
      {msg && <div className="bg-emerald-50 text-emerald-800 px-4 py-3 rounded-lg border border-emerald-200 text-sm">{msg}</div>}

      <div className="grid grid-cols-2 xl:grid-cols-5 gap-4">
        <KpiCard label="Total Decisions" value={decisions.length} sub={`${accepted} accepted · ${edited} edited · ${rejected} rejected`} icon={<ClipboardCheck size={18} />} />
        <KpiCard label="Recorded Outcomes" value={withOutcome} sub="Actuals captured for evaluation" tone={withOutcome > 0 ? 'blue' : 'default'} />
        <KpiCard label="Avg Absolute Prediction Error" value={avgAbsError != null ? formatNumber(avgAbsError, 1) : '—'} sub="Shortage qty (units), where computable" tone={avgAbsError != null ? 'amber' : 'default'} />
        <KpiCard label="Accept Rate" value={decisions.length ? `${((accepted / decisions.length) * 100).toFixed(0)}%` : '—'} sub="Accepted recommendations" tone="green" />
        <KpiCard label="Outcome Coverage" value={decisions.length ? `${((withOutcome / decisions.length) * 100).toFixed(0)}%` : '—'} sub="Decisions with recorded actuals" />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <Panel
          title="Decision History"
          subtitle="Select a row to inspect its brief and record an outcome."
          className="xl:col-span-2"
          actions={
            <div className="relative w-64">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input className="input pl-9" placeholder="Search decisions..." value={q} onChange={e => setQ(e.target.value)} />
            </div>
          }
        >
          <div className="table-wrap max-h-[420px]">
            <table className="data-table">
              <thead><tr>
                <th>ID</th><th>ECR</th><th>Decision</th><th>Selected</th><th>By</th><th>When</th>
              </tr></thead>
              <tbody>
                {filtered.map((d: any) => (
                  <tr key={d.id} onClick={() => { setSelected(d); setOutcomeForm(f => ({ ...f, decision_id: String(d.id) })) }}
                    className={`cursor-pointer hover:bg-slate-50 ${selected?.id === d.id ? 'bg-brand-50/60' : ''}`}>
                    <td className="font-medium">{d.id}</td>
                    <td className="text-slate-700">{d.ecr_number}</td>
                    <td><StatusBadge status={d.decision} /></td>
                    <td>
                      <div className="font-medium text-slate-800">{d.selected_scenario}</div>
                      <div className="text-xs text-slate-500">rec: {d.recommended_scenario || '—'}</div>
                    </td>
                    <td className="text-slate-600">{d.decided_by}</td>
                    <td className="text-xs text-slate-500">{formatDateTime(d.decided_at)}</td>
                  </tr>
                ))}
                {filtered.length === 0 && <tr><td colSpan={6}><EmptyState title="No decisions match" detail="Record a decision from an ECR workspace first." /></td></tr>}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel title="Record Outcome" subtitle="Capture what actually happened. Prediction error is computed against the stored decision snapshot when available.">
          <form onSubmit={submitOutcome} className="space-y-3 text-sm">
            <div>
              <label className="label">Decision</label>
              <select className="input" value={outcomeForm.decision_id} onChange={e => setOutcomeForm({ ...outcomeForm, decision_id: e.target.value })} required>
                <option value="">Select decision...</option>
                {decisions.map((d: any) => <option key={d.id} value={d.id}>#{d.id} · {d.ecr_number} ({d.decision})</option>)}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label">Actual shortage qty</label>
                <input type="number" step="any" className="input" value={outcomeForm.actual_shortage_qty} onChange={e => setOutcomeForm({ ...outcomeForm, actual_shortage_qty: e.target.value })} />
              </div>
              <div>
                <label className="label">Actual cost (INR)</label>
                <input type="number" step="any" className="input" value={outcomeForm.actual_cost} onChange={e => setOutcomeForm({ ...outcomeForm, actual_cost: e.target.value })} />
              </div>
            </div>
            <div>
              <label className="label">Actual implementation date</label>
              <input type="date" className="input" value={outcomeForm.actual_implementation_date} onChange={e => setOutcomeForm({ ...outcomeForm, actual_implementation_date: e.target.value })} />
            </div>
            <div>
              <label className="label">Notes</label>
              <textarea className="input min-h-[70px]" value={outcomeForm.notes} onChange={e => setOutcomeForm({ ...outcomeForm, notes: e.target.value })} placeholder="What happened, root cause, data quality caveats..." />
            </div>
            <button type="submit" className="btn-primary w-full justify-center">Record outcome</button>
            <p className="text-xs text-slate-500">Outcomes are stored for evaluation only. The system does not retrain models from them in this version.</p>
          </form>
        </Panel>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <Panel title="Selected Decision Brief" subtitle="Snapshot stored at decision time (may be a template summary).">
          {selected ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <StatusBadge status={selected.decision} />
                <span className="text-slate-600">ECR {selected.ecr_number}</span>
                <span className="text-slate-400">·</span>
                <span className="text-slate-600">Scenario {selected.selected_scenario}</span>
                <span className="text-slate-400">·</span>
                <span className="text-slate-600">{selected.decided_by}</span>
              </div>
              <div className="text-sm text-slate-700"><span className="font-medium">Reason:</span> {selected.reason || '—'}</div>
              <pre className="whitespace-pre-wrap text-xs bg-slate-50 border border-slate-200 rounded-lg p-3 max-h-72 overflow-auto text-slate-700">{selected.brief_text || 'No brief stored for this decision.'}</pre>
            </div>
          ) : <EmptyState title="No decision selected" detail="Select a decision from the history table." />}
        </Panel>

        <Panel title="Outcome Evaluation" subtitle="Predicted vs actual, with computed error. Only shown where the data supports it.">
          <div className="table-wrap max-h-[420px]">
            <table className="data-table">
              <thead><tr>
                <th>Decision</th><th>Actual Shortage</th><th>Predicted</th><th>Abs Error</th><th>Actual Cost (INR)</th><th>Recorded</th>
              </tr></thead>
              <tbody>
                {outcomes.map((o: any) => (
                  <tr key={o.id}>
                    <td className="font-medium">#{o.decision_id}</td>
                    <td className="tabular-nums">{o.actual_shortage_qty ?? '—'}</td>
                    <td className="tabular-nums">{o.prediction_error?.predicted_shortage_qty ?? '—'}</td>
                    <td className="tabular-nums font-medium">{o.prediction_error?.absolute_error ?? '—'}</td>
                    <td className="tabular-nums">{o.actual_cost != null ? formatINR(o.actual_cost, 0) : '—'}</td>
                    <td className="text-xs text-slate-500">{formatDateTime(o.recorded_at)}</td>
                  </tr>
                ))}
                {outcomes.length === 0 && <tr><td colSpan={6}><EmptyState title="No outcomes recorded" detail="Record an outcome to enable prediction-error evaluation." /></td></tr>}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>
    </div>
  )
}