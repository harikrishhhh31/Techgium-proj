import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { api } from '../api/client'
import { ComposedChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend, BarChart, Bar, Bar as RBar, ReferenceLine } from 'recharts'
import { Play, CheckCircle2 } from 'lucide-react'
import { PageHeader, Panel, KpiCard, StatusBadge, LoadingBlock, ErrorBanner, EmptyState, SuccessBanner } from '../components/ui'
import { formatINR, formatNumber, formatDate } from '../lib/format'

export default function ECRDetail() {
  const { id } = useParams()
  const ecrId = Number(id)
  const [ecr, setEcr] = useState<any>(null)
  const [analysis, setAnalysis] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [analyzing, setAnalyzing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)

  const [demandMultiplier, setDemandMultiplier] = useState(1.0)
  const [leadTimeDelta, setLeadTimeDelta] = useState(0)
  const [effectiveDate, setEffectiveDate] = useState('')

  const [selectedScenario, setSelectedScenario] = useState('')
  const [decision, setDecision] = useState('accepted')
  const [reason, setReason] = useState('')
  const [decidedBy, setDecidedBy] = useState('Planner')

  const load = async () => {
    try {
      setLoading(true)
      const e = await api.get<any>(`/ecrs/${ecrId}`)
      setEcr(e)
      setEffectiveDate(e.effective_date || '')
    } catch (err: any) { setError(err.message) }
    finally { setLoading(false) }
  }
  useEffect(() => { load() }, [ecrId])

  const runAnalysis = async () => {
    setAnalyzing(true); setError(null); setMsg(null)
    try {
      const qs = new URLSearchParams()
      qs.set('demand_multiplier', String(demandMultiplier))
      qs.set('lead_time_delta_days', String(leadTimeDelta))
      if (effectiveDate) qs.set('effective_date', effectiveDate)
      const res = await api.post<any>(`/ecrs/${ecrId}/analyze?${qs.toString()}`, {})
      setAnalysis(res)
      const rec = res?.scenarios?.recommendation
      if (rec) setSelectedScenario(rec)
      setMsg('Analysis completed. Results are from deterministic engines; the brief is generated from verified outputs.')
      await load()
    } catch (err: any) { setError(err.message) }
    finally { setAnalyzing(false) }
  }

  const submitDecision = async () => {
    setError(null); setMsg(null)
    try {
      await api.post('/decisions', {
        ecr_id: ecrId,
        selected_scenario: selectedScenario,
        decision,
        reason,
        decided_by: decidedBy
      })
      setMsg(`Decision recorded: ${decision} (${selectedScenario}).`)
      await load()
    } catch (err: any) { setError(err.message) }
  }

  if (loading) return <LoadingBlock label="Loading ECR workspace..." />
  if (error && !ecr) return <ErrorBanner message={error} />

  const impact = analysis?.impact
  const forecast = analysis?.forecast
  const scenarios = analysis?.scenarios?.scenarios || []
  const conflicts = analysis?.conflicts

  const newPartProj = forecast?.new_part?.projection || []
  const chartData = newPartProj.map((r: any) => ({
    week: String(r.week_start).slice(5),
    projected_new: r.projected_available,
    demand_new: r.forecast_demand,
    supply_new: r.supply_arrival,
    safety: r.safety_stock,
  }))
  const effectivityWeek = ecr?.effective_date
    ? newPartProj.find((r: any) => String(r.week_start) >= ecr.effective_date)?.week_start?.slice(5)
    : null

  const scenarioChart = scenarios.map((s: any) => ({
    name: s.id,
    cost_inr: s.total_material_cost_money?.amount_inr ?? 0,
    shortage_prob: +(s.shortage_probability * 100).toFixed(2),
  }))

  const obsoleteMoney = impact?.exposure?.obsolete_exposure_value_money
  const poExposureMoney = impact?.exposure?.old_open_po_exposure_value_money
  const fx = impact?.currency_meta?.fx

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${ecr?.ecr_number || 'ECR'}: ${ecr?.title || ''}`}
        subtitle={`Engineering change impact workspace. Old: ${ecr?.old_part_number || '—'} → New: ${ecr?.new_part_number || '—'}. Effective: ${formatDate(ecr?.effective_date)}. All financial impacts shown in INR with stored FX metadata.`}
        actions={
          <button onClick={runAnalysis} disabled={analyzing} className="btn-primary">
            <Play size={15} /> {analyzing ? 'Analyzing...' : 'Run full analysis'}
          </button>
        }
      />

      {error && <ErrorBanner message={error} />}
      {msg && <SuccessBanner message={msg} />}
      {fx?.warning && <div className="bg-amber-50 border border-amber-200 text-amber-800 px-4 py-3 rounded-lg text-sm"><span className="font-medium">FX notice:</span> {fx.warning}</div>}

      <div className="panel">
        <div className="panel-header">
          <h3 className="font-semibold text-slate-900">What-If Controls</h3>
          <p className="text-sm text-slate-500 mt-0.5">Adjust assumptions and rerun deterministic analysis. No numbers are fabricated.</p>
        </div>
        <div className="panel-body">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4 text-sm">
            <label className="block">
              <span className="label">Demand multiplier: {demandMultiplier.toFixed(2)}x</span>
              <input type="range" min="0.5" max="2.0" step="0.05" value={demandMultiplier} onChange={e=>setDemandMultiplier(Number(e.target.value))} className="w-full accent-brand-600" />
            </label>
            <label className="block">
              <span className="label">Supplier lead-time delta: {leadTimeDelta} days</span>
              <input type="range" min="-15" max="30" step="1" value={leadTimeDelta} onChange={e=>setLeadTimeDelta(Number(e.target.value))} className="w-full accent-brand-600" />
            </label>
            <label className="block">
              <span className="label">Effective date</span>
              <input type="date" className="input" value={effectiveDate} onChange={e=>setEffectiveDate(e.target.value)} />
            </label>
            <div className="flex items-end">
              <button onClick={runAnalysis} disabled={analyzing} className="btn-secondary w-full justify-center">Apply & rerun</button>
            </div>
          </div>
        </div>
      </div>

      {!analysis && <div className="bg-amber-50 border border-amber-200 text-amber-800 p-4 rounded-lg text-sm">No analysis run yet. Click <span className="font-medium">Run full analysis</span> to calculate BOM impact, inventory/PO exposure, forecast, scenarios, conflicts, and the decision brief.</div>}

      {analysis && (
        <>
          <div className="grid grid-cols-2 xl:grid-cols-5 gap-4">
            <KpiCard label="Affected Assemblies" value={impact?.affected_assemblies_count ?? '—'} sub="Where-used BOM parents" />
            <KpiCard label="Obsolete Exposure" value={formatINR(obsoleteMoney?.amount_inr, 0)} sub={`${formatNumber(impact?.exposure?.obsolete_exposure_qty,0)} units · source USD ${formatNumber(impact?.exposure?.obsolete_exposure_value,2)}`} tone="amber" />
            <KpiCard label="Open PO Exposure (Old)" value={formatINR(poExposureMoney?.amount_inr, 0)} sub="Open POs on old part (INR)" />
            <KpiCard label="New-Part Shortage (8w)" value={`${formatNumber(impact?.exposure?.new_part_shortage_qty_post_change_8w,0)} units`} sub={`Risk ${((impact?.exposure?.new_part_shortage_risk_8w ?? 0) * 100).toFixed(1)}%`} tone={(impact?.exposure?.new_part_shortage_risk_8w ?? 0) > 0.3 ? 'red' : 'green'} />
            <KpiCard label="Conflicts" value={conflicts?.summary?.total ?? 0} sub={`H ${conflicts?.summary?.high ?? 0} / M ${conflicts?.summary?.medium ?? 0} / L ${conflicts?.summary?.low ?? 0}`} tone={(conflicts?.summary?.high ?? 0) > 0 ? 'red' : (conflicts?.summary?.total ?? 0) > 0 ? 'amber' : 'green'} />
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <Panel title="BOM Impact (Where-Used)" subtitle="Deterministic where-used traversal from the changed component.">
              <div className="table-wrap max-h-72">
                <table className="data-table">
                  <thead><tr><th>Parent</th><th>Component</th><th>Qty/Parent</th><th>Path</th></tr></thead>
                  <tbody>
                    {(impact?.bom_impact?.where_used || []).map((r: any, i: number) => (
                      <tr key={i}>
                        <td className="font-medium">{r.parent_part_number}</td>
                        <td>{r.component_part_number}</td>
                        <td className="tabular-nums">{formatNumber(r.quantity_per, 2)}</td>
                        <td className="text-xs text-slate-500">{(r.path||[]).join(' → ')}</td>
                      </tr>
                    ))}
                    {(impact?.bom_impact?.where_used || []).length === 0 && <tr><td colSpan={4}><EmptyState title="No where-used parents" detail="Part may be top-level or not used in BOM." /></td></tr>}
                  </tbody>
                </table>
              </div>
            </Panel>

            <Panel title="Inventory & PO Exposure" subtitle="Current position for old/new part. Financials in INR.">
              <div className="table-wrap">
                <table className="data-table">
                  <thead><tr><th>Part</th><th>Available</th><th>In transit</th><th>Safety</th><th>Open PO qty</th><th>Open PO value (INR)</th></tr></thead>
                  <tbody>
                    {[
                      { label: `${impact?.old_part?.part_number || '—'} (old)`, inv: impact?.inventory?.old_part, pos: impact?.open_purchase_orders?.old_part || [], money: poExposureMoney },
                      { label: `${impact?.new_part?.part_number || 'N/A'} (new)`, inv: impact?.inventory?.new_part, pos: impact?.open_purchase_orders?.new_part || [], money: null },
                    ].map((row: any, idx: number) => {
                      const openQty = (row.pos || []).reduce((a:number,b:any)=>a+(b.open_qty||0),0)
                      const openVal = (row.pos || []).reduce((a:number,b:any)=>a+(b.line_value_money?.amount_inr||0),0)
                      return (
                        <tr key={idx}>
                          <td className="font-medium">{row.label}</td>
                          <td className="tabular-nums">{row.inv?.available ?? '—'}</td>
                          <td className="tabular-nums">{row.inv?.in_transit ?? '—'}</td>
                          <td className="tabular-nums">{row.inv?.safety_stock ?? '—'}</td>
                          <td className="tabular-nums">{formatNumber(openQty,0)}</td>
                          <td className="tabular-nums">{openVal ? formatINR(openVal,0) : '—'}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              <div className="mt-3 text-xs text-slate-500 space-y-1">
                <div>Demand before effectivity (old part): <span className="font-medium text-slate-700">{formatNumber(impact?.demand?.demand_before_effectivity,2)}</span></div>
                <div>New-part avg weekly demand: <span className="font-medium text-slate-700">{formatNumber(impact?.demand?.new_part_avg_weekly,2)}</span> · Post-change 8w demand: <span className="font-medium text-slate-700">{formatNumber(impact?.demand?.new_demand_post_window_8w,2)}</span></div>
              </div>
            </Panel>
          </div>

          <Panel title="Forecast & Inventory Projection (New Part)" subtitle="Projected available inventory vs forecast demand and safety stock. Model output is statistical and labeled with limitations.">
            <div className="h-80">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={chartData} margin={{ top: 10, right: 20, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" vertical={false} />
                  <XAxis dataKey="week" tick={{ fontSize: 10, fill: '#94a3b8' }} tickLine={false} axisLine={{ stroke: '#e5e7eb' }} />
                  <YAxis width={44} tick={{ fontSize: 10, fill: '#94a3b8' }} tickLine={false} axisLine={false} label={{ value: 'Units', angle: -90, position: 'insideLeft', style: { fontSize: 10, fill: '#94a3b8' } }} />
                  <Tooltip contentStyle={{ fontSize: 11, borderRadius: 6, border: '1px solid #e2e8f0' }} formatter={(v: any, n: any) => [`${Number(v).toFixed(2)} units`, n]} />
                  <Legend wrapperStyle={{ fontSize: 11, paddingTop: 6 }} iconSize={8} />
                  {effectivityWeek && <ReferenceLine x={effectivityWeek} stroke="#d97706" strokeDasharray="4 4" label={{ value: 'Effectivity', fontSize: 10, fill: '#b45309', position: 'insideTopRight' }} />}
                  <Bar dataKey="supply_new" fill="#7cc4a8" name="Supply arrivals" maxBarSize={18} />
                  <Line type="monotone" dataKey="projected_new" stroke="#1f5bd6" name="Projected available" dot={false} strokeWidth={1.75} />
                  <Line type="monotone" dataKey="demand_new" stroke="#d97706" name="Forecast demand" dot={false} strokeWidth={1.5} />
                  <Line type="monotone" dataKey="safety" stroke="#dc2626" name="Safety stock" dot={false} strokeDasharray="5 5" strokeWidth={1.5} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            <div className="text-xs text-slate-500 mt-3 grid grid-cols-1 md:grid-cols-2 gap-2">
              <div>Post-change shortage predicted: <span className="font-medium text-slate-700">{String(forecast?.will_cause_shortage_post_change)}</span>{forecast?.predicted_shortage_week ? ` (week ${forecast.predicted_shortage_week})` : ''}</div>
              <div>Model: <span className="font-medium text-slate-700">{forecast?.new_part?.forecast?.model || 'n/a'}</span> {forecast?.new_part?.forecast?.metrics ? `· MAE ${forecast.new_part.forecast.metrics.mae}, RMSE ${forecast.new_part.forecast.metrics.rmse}, MAPE ${forecast.new_part.forecast.metrics.mape_percent}%` : '· Metrics unavailable'}</div>
            </div>
          </Panel>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <Panel title="Scenario Comparison" subtitle={analysis?.scenarios?.ranking_method || 'Ranked scenarios'}>
              <div className="table-wrap">
                <table className="data-table">
                  <thead><tr><th>Rank</th><th>Scenario</th><th>Total Cost (INR)</th><th>Shortage %</th><th>Feasibility</th><th>Score</th></tr></thead>
                  <tbody>
                    {scenarios.map((s:any) => (
                      <tr key={s.id} className={s.id===analysis?.scenarios?.recommendation ? 'bg-emerald-50/60' : ''}>
                        <td className="font-medium">{s.rank}</td>
                        <td>
                          <div className="font-medium text-slate-900">{s.id} — {s.name} {s.id===analysis?.scenarios?.recommendation && <span className="ml-2 badge bg-emerald-100 text-emerald-700">Recommended</span>}</div>
                          <div className="text-xs text-slate-500 mt-0.5">{s.description}</div>
                        </td>
                        <td className="tabular-nums" title={`Source USD ${formatNumber(s.total_material_cost,2)}`}>{formatINR(s.total_material_cost_money?.amount_inr, 0)}</td>
                        <td className="tabular-nums">{(s.shortage_probability*100).toFixed(1)}%</td>
                        <td className="tabular-nums">{(s.feasibility_score*100).toFixed(0)}%</td>
                        <td className="tabular-nums font-medium">{s.score}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>

            <Panel title="Scenario Cost / Risk" subtitle="Total material cost (INR) and shortage probability (%) by scenario.">
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={scenarioChart} margin={{ top: 10, right: 20, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                    <XAxis dataKey="name" />
                    <YAxis yAxisId="left" tickFormatter={(v)=>`₹${Math.round(v/1000)}k`} />
                    <YAxis yAxisId="right" orientation="right" tickFormatter={(v)=>`${v}%`} />
                    <Tooltip formatter={(value: any, name: any) => name?.includes('INR') ? formatINR(Number(value),0) : `${value}%`} />
                    <Legend />
                    <RBar yAxisId="left" dataKey="cost_inr" fill="#1847a8" name="Total cost (INR)" radius={[3,3,0,0]} />
                    <RBar yAxisId="right" dataKey="shortage_prob" fill="#d97706" name="Shortage prob (%)" radius={[3,3,0,0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Panel>
          </div>

          <Panel title="Conflict & Constraint Checks" subtitle="Rule-based conflicts across change control, material, supplier, and resource constraints.">
            <div className="mb-3 text-sm text-slate-700">Summary: <span className="font-medium">{conflicts?.summary?.total ?? 0}</span> total (High {conflicts?.summary?.high ?? 0}, Medium {conflicts?.summary?.medium ?? 0}, Low {conflicts?.summary?.low ?? 0})</div>
            <div className="space-y-2">
              {(conflicts?.conflicts || []).map((c: any, i: number) => (
                <div key={i} className={`p-3 rounded-lg border text-sm ${c.severity==='high'?'bg-red-50 border-red-200':c.severity==='medium'?'bg-amber-50 border-amber-200':'bg-slate-50 border-slate-200'}`}>
                  <div className="flex items-center gap-2 font-medium text-slate-900"><StatusBadge status={c.severity || 'low'} /> {c.type}</div>
                  <div className="mt-1 text-slate-700">{c.description}</div>
                  <div className="text-slate-600 mt-1">Recommendation: {c.recommendation}</div>
                  <div className="text-xs text-slate-500 mt-1">Rule: {c.rule}</div>
                </div>
              ))}
              {(conflicts?.conflicts || []).length === 0 && <EmptyState title="No conflicts detected" detail="Current rules did not flag conflicts for this ECR." />}
            </div>
          </Panel>

          <Panel title="AI Decision Brief" subtitle={`Generated from verified engine outputs. LLM used: ${String(analysis?.brief?.llm_used)} · Fallback: ${String(analysis?.brief?.fallback_used)} · Numeric consistency check passed: ${String(analysis?.brief?.consistency_check?.passed)}`}>
            <pre className="whitespace-pre-wrap text-sm bg-slate-50 border border-slate-200 rounded-lg p-4 overflow-auto max-h-[420px] text-slate-800">{analysis?.brief?.brief}</pre>
          </Panel>

          <Panel title="Planner Decision (Human Approval)" subtitle="Accept, edit, or reject the recommendation. The planner is the final decision-maker; the decision is recorded for audit/outcome tracking.">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4 text-sm">
              <label className="block">
                <span className="label">Selected scenario</span>
                <select className="input" value={selectedScenario} onChange={e=>setSelectedScenario(e.target.value)}>
                  <option value="">Select...</option>
                  {scenarios.map((s:any)=>(<option key={s.id} value={s.id}>{s.id} — {s.name}</option>))}
                </select>
              </label>
              <label className="block">
                <span className="label">Decision</span>
                <select className="input" value={decision} onChange={e=>setDecision(e.target.value)}>
                  <option value="accepted">Accept</option>
                  <option value="edited">Edit / Accept with changes</option>
                  <option value="rejected">Reject</option>
                </select>
              </label>
              <label className="block">
                <span className="label">Decided by</span>
                <input className="input" value={decidedBy} onChange={e=>setDecidedBy(e.target.value)} />
              </label>
              <div className="flex items-end">
                <button onClick={submitDecision} disabled={!selectedScenario} className="btn-primary w-full justify-center"><CheckCircle2 size={15} /> Record decision</button>
              </div>
            </div>
            <label className="block text-sm mt-3">
              <span className="label">Reason / notes</span>
              <textarea className="input min-h-[90px]" value={reason} onChange={e=>setReason(e.target.value)} placeholder="Why was this decision made? What assumptions were confirmed?" />
            </label>
          </Panel>
        </>
      )}
    </div>
  )
}