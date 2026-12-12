import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { api } from '../api/client'
import { StatusBadge } from './Dashboard'
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend, BarChart, Bar, ReferenceLine, Area, ComposedChart } from 'recharts'

export default function ECRDetail() {
  const { id } = useParams()
  const ecrId = Number(id)
  const [ecr, setEcr] = useState<any>(null)
  const [analysis, setAnalysis] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [analyzing, setAnalyzing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)

  // what-if controls
  const [demandMultiplier, setDemandMultiplier] = useState(1.0)
  const [leadTimeDelta, setLeadTimeDelta] = useState(0)
  const [effectiveDate, setEffectiveDate] = useState('')

  // decision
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
      setMsg('Analysis completed using deterministic engines + AI brief generation.')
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

  if (loading) return <div className="text-slate-500">Loading ECR...</div>
  if (error && !ecr) return <div className="bg-red-50 text-red-700 p-4 rounded border">Error: {error}</div>

  const impact = analysis?.impact
  const forecast = analysis?.forecast
  const scenarios = analysis?.scenarios?.scenarios || []
  const conflicts = analysis?.conflicts

  // build forecast chart data for new part (primary)
  const newPartProj = forecast?.new_part?.projection || []
  const oldPartProj = forecast?.old_part?.projection || []
  const chartData = newPartProj.map((r: any, idx: number) => ({
    week: r.week_start.slice(5),
    projected_new: r.projected_available,
    demand_new: r.forecast_demand,
    supply_new: r.supply_arrival,
    safety: r.safety_stock,
    projected_old: oldPartProj[idx]?.projected_available ?? null,
  }))

  const scenarioChart = scenarios.map((s: any) => ({ name: s.id, cost: s.total_material_cost, shortage_prob: +(s.shortage_probability * 100).toFixed(2), score: +(s.score * 100).toFixed(2) }))

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold">{ecr?.ecr_number}: {ecr?.title}</h2>
          <p className="text-slate-500 text-sm">Old: {ecr?.old_part_number || '-'} ? New: {ecr?.new_part_number || '-'} | Effective: {ecr?.effective_date || '-'} | <StatusBadge status={ecr?.status || 'draft'} /></p>
          <p className="text-sm text-slate-600 mt-1">{ecr?.reason}</p>
        </div>
        <button onClick={runAnalysis} disabled={analyzing} className="px-4 py-2 bg-brand-600 text-white rounded hover:bg-brand-700 disabled:opacity-50">
          {analyzing ? 'Analyzing...' : 'Run full analysis'}
        </button>
      </div>

      {error && <div className="bg-red-50 text-red-700 p-3 rounded border">{error}</div>}
      {msg && <div className="bg-green-50 text-green-700 p-3 rounded border">{msg}</div>}

      {/* What-if controls */}
      <div className="bg-white border rounded-lg p-4">
        <h3 className="font-semibold mb-3">What-if controls (trigger real recalculation)</h3>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 text-sm">
          <label className="block">
            <span className="text-slate-600">Demand multiplier: {demandMultiplier.toFixed(2)}x</span>
            <input type="range" min="0.5" max="2.0" step="0.05" value={demandMultiplier} onChange={e=>setDemandMultiplier(Number(e.target.value))} className="w-full" />
          </label>
          <label className="block">
            <span className="text-slate-600">Supplier lead-time delta (days): {leadTimeDelta}</span>
            <input type="range" min="-15" max="30" step="1" value={leadTimeDelta} onChange={e=>setLeadTimeDelta(Number(e.target.value))} className="w-full" />
          </label>
          <label className="block">
            <span className="text-slate-600">Effective date</span>
            <input type="date" className="w-full border rounded p-2" value={effectiveDate} onChange={e=>setEffectiveDate(e.target.value)} />
          </label>
          <div className="flex items-end">
            <button onClick={runAnalysis} disabled={analyzing} className="px-4 py-2 bg-slate-800 text-white rounded hover:bg-slate-900 disabled:opacity-50 w-full">Apply what-if & re-run</button>
          </div>
        </div>
      </div>

      {!analysis && <div className="bg-amber-50 border border-amber-200 text-amber-800 p-4 rounded">No analysis yet. Click "Run full analysis" to calculate impact, forecast, scenarios, conflicts, and decision brief.</div>}

      {analysis && (
        <>
          {/* Impact */}
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
            <MetricCard title="Affected assemblies" value={impact?.affected_assemblies_count} />
            <MetricCard title="Obsolete exposure (old part)" value={`$${(impact?.exposure?.obsolete_exposure_value ?? 0).toLocaleString()}`} sub={`${impact?.exposure?.obsolete_exposure_qty ?? 0} units`} />
            <MetricCard title="New-part shortage (8w post-change)" value={`${impact?.exposure?.new_part_shortage_qty_post_change_8w ?? 0} units`} sub={`Risk ${((impact?.exposure?.new_part_shortage_risk_8w ?? 0) * 100).toFixed(1)}%`} tone={(impact?.exposure?.new_part_shortage_risk_8w ?? 0) > 0.3 ? 'red' : 'green'} />
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <Panel title="BOM Impact (where-used)" subtitle="Assemblies affected by the changed component">
              <div className="overflow-auto max-h-72">
                <table className="min-w-full text-sm">
                  <thead><tr className="text-left text-slate-500 border-b"><th className="py-2 pr-2">Parent</th><th className="py-2 pr-2">Component</th><th className="py-2 pr-2">Qty/parent</th><th className="py-2">Path</th></tr></thead>
                  <tbody>
                    {(impact?.bom_impact?.where_used || []).map((r: any, i: number) => (
                      <tr key={i} className="border-b last:border-0">
                        <td className="py-2 pr-2">{r.parent_part_number}</td>
                        <td className="py-2 pr-2">{r.component_part_number}</td>
                        <td className="py-2 pr-2">{r.quantity_per}</td>
                        <td className="py-2 text-xs text-slate-500">{(r.path||[]).join(' ? ')}</td>
                      </tr>
                    ))}
                    {(impact?.bom_impact?.where_used || []).length === 0 && <tr><td colSpan={4} className="py-3 text-slate-500">No where-used parents found (part may be top-level).</td></tr>}
                  </tbody>
                </table>
              </div>
            </Panel>
            <Panel title="Inventory & PO Exposure" subtitle="Current position for old/new parts">
              <div className="overflow-auto">
                <table className="min-w-full text-sm">
                  <thead><tr className="text-left text-slate-500 border-b"><th className="py-2 pr-2">Part</th><th className="py-2 pr-2">Available</th><th className="py-2 pr-2">In transit</th><th className="py-2 pr-2">Safety</th><th className="py-2">Open PO qty</th></tr></thead>
                  <tbody>
                    <tr className="border-b">
                      <td className="py-2 pr-2 font-medium">{impact?.old_part?.part_number} (old)</td>
                      <td className="py-2 pr-2">{impact?.inventory?.old_part?.available}</td>
                      <td className="py-2 pr-2">{impact?.inventory?.old_part?.in_transit}</td>
                      <td className="py-2 pr-2">{impact?.inventory?.old_part?.safety_stock}</td>
                      <td className="py-2">{(impact?.open_purchase_orders?.old_part||[]).reduce((a:any,b:any)=>a+b.open_qty,0)}</td>
                    </tr>
                    <tr>
                      <td className="py-2 pr-2 font-medium">{impact?.new_part?.part_number || 'N/A'} (new)</td>
                      <td className="py-2 pr-2">{impact?.inventory?.new_part?.available ?? '-'}</td>
                      <td className="py-2 pr-2">{impact?.inventory?.new_part?.in_transit ?? '-'}</td>
                      <td className="py-2 pr-2">{impact?.inventory?.new_part?.safety_stock ?? '-'}</td>
                      <td className="py-2">{(impact?.open_purchase_orders?.new_part||[]).reduce((a:any,b:any)=>a+b.open_qty,0)}</td>
                    </tr>
                  </tbody>
                </table>
                <div className="mt-3 text-xs text-slate-500">
                  Demand before effectivity (old): {impact?.demand?.demand_before_effectivity} | New-part avg weekly: {impact?.demand?.new_part_avg_weekly} | Post-change 8w demand: {impact?.demand?.new_demand_post_window_8w}
                </div>
              </div>
            </Panel>
          </div>

          {/* Forecast chart */}
          <Panel title="Forecast & Inventory Projection (New Part)" subtitle="Projected available vs demand/safety stock over horizon (real forecast engine output)">
            <div className="h-80">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="week" tick={{fontSize:10}} />
                  <YAxis />
                  <Tooltip />
                  <Legend />
                  <Line type="monotone" dataKey="projected_new" stroke="#1f5bd6" name="Projected available (new)" dot={false} strokeWidth={2} />
                  <Line type="monotone" dataKey="demand_new" stroke="#f59e0b" name="Forecast demand" dot={false} />
                  <Line type="monotone" dataKey="safety" stroke="#ef4444" name="Safety stock" dot={false} strokeDasharray="5 5" />
                  <Bar dataKey="supply_new" fill="#7cc4a8" name="Supply arrivals" />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            <div className="text-xs text-slate-500 mt-2">
              Post-change shortage predicted: {String(forecast?.will_cause_shortage_post_change)} {forecast?.predicted_shortage_week ? `(week ${forecast.predicted_shortage_week})` : ''}. 
              Model: {forecast?.new_part?.forecast?.model || 'n/a'}. {forecast?.new_part?.forecast?.metrics ? `MAE=${forecast.new_part.forecast.metrics.mae}, RMSE=${forecast.new_part.forecast.metrics.rmse}, MAPE=${forecast.new_part.forecast.metrics.mape_percent}%` : 'Metrics unavailable.'}
            </div>
          </Panel>

          {/* Scenarios */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <Panel title="Scenario Comparison" subtitle={analysis?.scenarios?.ranking_method}>
              <div className="overflow-auto">
                <table className="min-w-full text-sm">
                  <thead><tr className="text-left text-slate-500 border-b">
                    <th className="py-2 pr-2">Rank</th><th className="py-2 pr-2">Scenario</th><th className="py-2 pr-2">Cost</th><th className="py-2 pr-2">Shortage %</th><th className="py-2 pr-2">Feasibility</th><th className="py-2">Score</th>
                  </tr></thead>
                  <tbody>
                    {scenarios.map((s:any) => (
                      <tr key={s.id} className={`border-b last:border-0 ${s.id===analysis?.scenarios?.recommendation ? 'bg-green-50' : ''}`}>
                        <td className="py-2 pr-2">{s.rank}</td>
                        <td className="py-2 pr-2"><div className="font-medium">{s.id} {s.name}</div><div className="text-xs text-slate-500">{s.description}</div></td>
                        <td className="py-2 pr-2">${s.total_material_cost.toLocaleString()}</td>
                        <td className="py-2 pr-2">{(s.shortage_probability*100).toFixed(1)}%</td>
                        <td className="py-2 pr-2">{(s.feasibility_score*100).toFixed(0)}%</td>
                        <td className="py-2 font-medium">{s.score}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
            <Panel title="Scenario Cost / Risk" subtitle="Cost (USD) and shortage probability (%)">
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={scenarioChart}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="name" />
                    <YAxis />
                    <Tooltip />
                    <Legend />
                    <Bar dataKey="cost" fill="#1847a8" name="Total cost ($)" />
                    <Bar dataKey="shortage_prob" fill="#f59e0b" name="Shortage prob (%)" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Panel>
          </div>

          {/* Conflicts */}
          <Panel title="Cross-team Conflicts" subtitle="Rule-based conflict detection across Change Control, Material, Resource, and Supplier constraints">
            <div className="mb-2 text-sm">Summary: <span className="font-medium">{conflicts?.summary?.total ?? 0}</span> (High {conflicts?.summary?.high ?? 0}, Medium {conflicts?.summary?.medium ?? 0}, Low {conflicts?.summary?.low ?? 0})</div>
            <div className="space-y-2">
              {(conflicts?.conflicts || []).map((c: any, i: number) => (
                <div key={i} className={`p-3 rounded border text-sm ${c.severity==='high'?'bg-red-50 border-red-200':c.severity==='medium'?'bg-amber-50 border-amber-200':'bg-slate-50 border-slate-200'}`}>
                  <div className="font-medium">[{c.severity.toUpperCase()}] {c.type}</div>
                  <div>{c.description}</div>
                  <div className="text-slate-600 mt-1">Recommendation: {c.recommendation}</div>
                  <div className="text-xs text-slate-500 mt-1">Rule: {c.rule}</div>
                </div>
              ))}
              {(conflicts?.conflicts || []).length === 0 && <div className="text-slate-500 text-sm">No conflicts detected.</div>}
            </div>
          </Panel>

          {/* Decision brief */}
          <Panel title="AI Decision Brief" subtitle={`Generated from verified engine outputs. LLM used: ${String(analysis?.brief?.llm_used)} | Fallback: ${String(analysis?.brief?.fallback_used)} | Consistency check passed: ${String(analysis?.brief?.consistency_check?.passed)}`}>
            <pre className="whitespace-pre-wrap text-sm bg-slate-50 border rounded p-4 overflow-auto max-h-[420px]">{analysis?.brief?.brief}</pre>
          </Panel>

          {/* Decision action */}
          <Panel title="Planner Decision" subtitle="Accept, edit, or reject the recommendation. Decision is recorded with reason.">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4 text-sm">
              <label className="block">
                <span className="text-slate-600">Selected scenario</span>
                <select className="w-full border rounded p-2" value={selectedScenario} onChange={e=>setSelectedScenario(e.target.value)}>
                  <option value="">Select...</option>
                  {scenarios.map((s:any)=>(<option key={s.id} value={s.id}>{s.id} - {s.name}</option>))}
                </select>
              </label>
              <label className="block">
                <span className="text-slate-600">Decision</span>
                <select className="w-full border rounded p-2" value={decision} onChange={e=>setDecision(e.target.value)}>
                  <option value="accepted">Accept</option>
                  <option value="edited">Edit / Accept with changes</option>
                  <option value="rejected">Reject</option>
                </select>
              </label>
              <label className="block">
                <span className="text-slate-600">Decided by</span>
                <input className="w-full border rounded p-2" value={decidedBy} onChange={e=>setDecidedBy(e.target.value)} />
              </label>
              <div className="flex items-end">
                <button onClick={submitDecision} disabled={!selectedScenario} className="px-4 py-2 bg-green-700 text-white rounded hover:bg-green-800 disabled:opacity-50 w-full">Record decision</button>
              </div>
            </div>
            <label className="block text-sm mt-3">
              <span className="text-slate-600">Reason / notes</span>
              <textarea className="w-full border rounded p-2 min-h-[80px]" value={reason} onChange={e=>setReason(e.target.value)} placeholder="Why was this decision made?" />
            </label>
          </Panel>
        </>
      )}
    </div>
  )
}

function Panel({ title, subtitle, children }: { title: string; subtitle?: string; children: any }) {
  return (
    <div className="bg-white rounded-lg border border-slate-200 p-4">
      <div className="mb-3">
        <h3 className="font-semibold">{title}</h3>
        {subtitle && <p className="text-sm text-slate-500">{subtitle}</p>}
      </div>
      {children}
    </div>
  )
}

function MetricCard({ title, value, sub, tone }: { title: string; value: any; sub?: string; tone?: string }) {
  const toneClass = tone === 'red' ? 'border-red-200 bg-red-50' : tone === 'green' ? 'border-green-200 bg-green-50' : 'border-slate-200 bg-white'
  return (
    <div className={`rounded-lg border p-4 ${toneClass}`}>
      <div className="text-sm text-slate-500">{title}</div>
      <div className="text-2xl font-semibold mt-1">{value ?? '-'}</div>
      {sub && <div className="text-xs text-slate-500 mt-1">{sub}</div>}
    </div>
  )
}
