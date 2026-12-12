import { useEffect, useState } from 'react'
import { api } from '../api/client'
import { PageHeader, Panel, KpiCard, StatusBadge, LoadingBlock, ErrorBanner, EmptyState } from '../components/ui'
import { formatNumber } from '../lib/format'

export default function ResourcePlanning() {
  const [constraints, setConstraints] = useState<any[]>([])
  const [suppliers, setSuppliers] = useState<any[]>([])
  const [leadTimes, setLeadTimes] = useState<any[]>([])
  const [ecrs, setEcrs] = useState<any[]>([])
  const [conflictsByEcr, setConflictsByEcr] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => { (async () => {
    try {
      setLoading(true)
      const [c, s, e] = await Promise.all([api.get<any[]>('/constraints'), api.get<any[]>('/suppliers'), api.get<any[]>('/ecrs')])
      setConstraints(c); setSuppliers(s); setEcrs(e)
      const lts = await Promise.all(s.map(async (sup:any) => {
        try { return await api.get<any>(`/suppliers/${sup.id}/lead-time`) } catch { return { supplier_id: sup.id, error: true } }
      }))
      setLeadTimes(lts)
      const active = e.filter((x:any)=>x.status==='draft' || x.status==='analyzed')
      const confs = await Promise.all(active.map(async (x:any) => {
        try { const r = await api.get<any>(`/ecrs/${x.id}/conflicts`); return r } catch { return { ecr_id: x.id, ecr_number: x.ecr_number, summary:{total:0,high:0,medium:0,low:0}, conflicts:[] } }
      }))
      setConflictsByEcr(confs)
    } catch (e:any) { setError(e.message) } finally { setLoading(false) }
  })() }, [])

  if (loading) return <LoadingBlock label="Loading resource planning workspace..." />

  const totalConflicts = conflictsByEcr.reduce((s,c)=>s+(c.summary?.total||0),0)
  const highConflicts = conflictsByEcr.reduce((s,c)=>s+(c.summary?.high||0),0)
  const avgReliability = suppliers.length ? suppliers.reduce((s:any,x:any)=>s+(x.reliability_score||0),0)/suppliers.length : 0

  return (
    <div className="space-y-6">
      <PageHeader
        title="Resource Planning"
        subtitle="Supplier lead-time signals, planning constraints, and cross-team conflict visibility for active engineering changes. Constraints shown are configured demo records; no external supplier data is invented."
      />
      {error && <ErrorBanner message={error} />}

      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
        <KpiCard label="Suppliers" value={suppliers.length} sub="Active supplier records" />
        <KpiCard label="Avg Reliability" value={`${(avgReliability*100).toFixed(0)}%`} sub="From supplier master data" tone={avgReliability >= 0.85 ? 'green' : 'amber'} />
        <KpiCard label="Planning Constraints" value={constraints.length} sub="Change/material/resource rules" />
        <KpiCard label="Active Conflicts" value={totalConflicts} sub={`${highConflicts} high severity`} tone={highConflicts > 0 ? 'red' : totalConflicts > 0 ? 'amber' : 'green'} />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <Panel title="Supplier Lead-Time Intelligence" subtitle="Weighted historical lead-time prediction (deterministic). P50/P90 and on-time rate from recorded history.">
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr>
                <th>Supplier</th><th>Predicted (days)</th><th>P50</th><th>P90</th><th>On-time</th><th>Samples</th>
              </tr></thead>
              <tbody>
                {suppliers.map((s:any) => {
                  const lt = leadTimes.find((l:any)=>l.supplier_id===s.id)
                  const onTime = lt?.on_time_rate
                  return (
                    <tr key={s.id}>
                      <td className="font-medium text-slate-900">{s.name}<div className="text-xs text-slate-500 font-normal">{s.code} · {s.region || '—'} · reliability {formatNumber((s.reliability_score||0)*100,0)}%</div></td>
                      <td className="tabular-nums font-medium">{lt?.predicted_lead_time_days ?? '—'}</td>
                      <td className="tabular-nums">{lt?.p50_days ?? '—'}</td>
                      <td className="tabular-nums">{lt?.p90_days ?? '—'}</td>
                      <td className={`tabular-nums ${onTime != null && onTime < 0.85 ? 'text-amber-700 font-medium' : 'text-slate-700'}`}>{onTime != null ? `${(onTime*100).toFixed(1)}%` : '—'}</td>
                      <td className="tabular-nums">{lt?.history_points ?? '—'}</td>
                    </tr>
                  )
                })}
                {suppliers.length === 0 && <tr><td colSpan={6}><EmptyState title="No suppliers" /></td></tr>}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel title="Department Constraints" subtitle="Configured planning rules used by conflict detection and feasibility checks.">
          <div className="table-wrap max-h-[420px]">
            <table className="data-table">
              <thead><tr>
                <th>Department</th><th>Constraint</th><th>Type</th><th>Value</th><th>Notes</th>
              </tr></thead>
              <tbody>
                {constraints.map((c:any) => (
                  <tr key={c.id}>
                    <td className="text-slate-600 capitalize">{String(c.department || '').replace('_',' ')}</td>
                    <td className="font-medium text-slate-900">{c.name}</td>
                    <td className="text-slate-600">{c.constraint_type}</td>
                    <td className="tabular-nums">{c.value}</td>
                    <td className="text-slate-500 text-xs">{c.notes}</td>
                  </tr>
                ))}
                {constraints.length === 0 && <tr><td colSpan={5}><EmptyState title="No constraints configured" /></td></tr>}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>

      <Panel title="Conflict Center (Active ECRs)" subtitle="Rule-based conflicts across change control, material, supplier, and resource constraints. Open an ECR for full detail and resolution context.">
        <div className="space-y-4">
          {conflictsByEcr.map((c:any) => (
            <div key={c.ecr_id} className="border border-slate-200 rounded-lg p-4 bg-slate-50/40">
              <div className="flex items-center justify-between gap-3 mb-3">
                <div>
                  <div className="font-medium text-slate-900">{c.ecr_number} <span className="text-slate-500 font-normal">· {c.title || ''}</span></div>
                  <div className="text-xs text-slate-500 mt-0.5">Effective {c.effective_date || '—'}</div>
                </div>
                <div className="flex items-center gap-2 text-xs">
                  <span className="badge bg-slate-100 text-slate-700">Total {c.summary?.total ?? 0}</span>
                  <span className="badge bg-red-100 text-red-700">High {c.summary?.high ?? 0}</span>
                  <span className="badge bg-amber-100 text-amber-800">Medium {c.summary?.medium ?? 0}</span>
                  <span className="badge bg-slate-100 text-slate-700">Low {c.summary?.low ?? 0}</span>
                </div>
              </div>
              <div className="space-y-2">
                {(c.conflicts || []).slice(0, 4).map((x:any, i:number) => (
                  <div key={i} className="flex items-start gap-3 text-sm">
                    <StatusBadge status={x.severity || 'low'} />
                    <div>
                      <div className="text-slate-800">{x.description}</div>
                      <div className="text-xs text-slate-500 mt-0.5">Recommendation: {x.recommendation}</div>
                    </div>
                  </div>
                ))}
                {(c.conflicts || []).length === 0 && <div className="text-sm text-slate-500">No conflicts detected for this ECR.</div>}
                {(c.conflicts || []).length > 4 && <div className="text-xs text-slate-500">+{c.conflicts.length - 4} more conflicts (see ECR detail).</div>}
              </div>
            </div>
          ))}
          {conflictsByEcr.length === 0 && <EmptyState title="No active ECRs" detail="Draft or analyzed ECRs will appear here for conflict monitoring." />}
        </div>
      </Panel>
    </div>
  )
}