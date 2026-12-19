import { useEffect, useState } from 'react'
import { api } from '../api/client'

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
      // load lead time predictions
      const lts = await Promise.all(s.map(async (sup:any) => {
        try { return await api.get<any>(`/suppliers/${sup.id}/lead-time`) } catch { return { supplier_id: sup.id, error: true } }
      }))
      setLeadTimes(lts)
      // load conflicts for active ecrs
      const active = e.filter((x:any)=>['draft', 'submitted', 'under_review', 'held', 'analyzed', 'analyzing', 'analysing'].includes((x.status || '').toLowerCase()))
      const confs = await Promise.all(active.map(async (x:any) => {
        try { const r = await api.get<any>(`/ecrs/${x.id}/conflicts`); return r } catch { return { ecr_id: x.id, ecr_number: x.ecr_number, summary:{total:0,high:0,medium:0,low:0}, conflicts:[] } }
      }))
      setConflictsByEcr(confs)
    } catch (e:any) { setError(e.message) } finally { setLoading(false) }
  })() }, [])

  if (loading) return <div className="text-slate-500">Loading resource planning data...</div>
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-semibold">Resource Planning Workspace</h2>
        <p className="text-slate-500 text-sm">Capacity/supplier constraints, lead-time predictions, and cross-team conflict visibility.</p>
      </div>
      {error && <div className="bg-red-50 text-red-700 p-3 rounded border">{error}</div>}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <div className="bg-white border rounded-lg p-4">
          <h3 className="font-semibold mb-3">Department Constraints</h3>
          <div className="overflow-auto">
            <table className="min-w-full text-sm">
              <thead><tr className="text-left text-slate-500 border-b"><th className="py-2 pr-2">Department</th><th className="py-2 pr-2">Name</th><th className="py-2 pr-2">Type</th><th className="py-2 pr-2">Value</th><th className="py-2">Notes</th></tr></thead>
              <tbody>
                {constraints.map((c:any) => (
                  <tr key={c.id} className="border-b last:border-0">
                    <td className="py-2 pr-2">{c.department}</td>
                    <td className="py-2 pr-2 font-medium">{c.name}</td>
                    <td className="py-2 pr-2">{c.constraint_type}</td>
                    <td className="py-2 pr-2">{c.value}</td>
                    <td className="py-2 text-slate-500">{c.notes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-white border rounded-lg p-4">
          <h3 className="font-semibold mb-3">Supplier Lead-Time Predictions</h3>
          <p className="text-sm text-slate-500 mb-3">Weighted historical average with percentile bands (deterministic model).</p>
          <div className="overflow-auto">
            <table className="min-w-full text-sm">
              <thead><tr className="text-left text-slate-500 border-b"><th className="py-2 pr-2">Supplier</th><th className="py-2 pr-2">Predicted days</th><th className="py-2 pr-2">P50</th><th className="py-2 pr-2">P90</th><th className="py-2 pr-2">On-time</th><th className="py-2">Samples</th></tr></thead>
              <tbody>
                {suppliers.map((s:any) => {
                  const lt = leadTimes.find((l:any)=>l.supplier_id===s.id)
                  return (
                    <tr key={s.id} className="border-b last:border-0">
                      <td className="py-2 pr-2 font-medium">{s.name}<div className="text-xs text-slate-500">{s.code} / reliability {s.reliability_score}</div></td>
                      <td className="py-2 pr-2">{lt?.predicted_lead_time_days ?? '-'}</td>
                      <td className="py-2 pr-2">{lt?.p50_days ?? '-'}</td>
                      <td className="py-2 pr-2">{lt?.p90_days ?? '-'}</td>
                      <td className="py-2 pr-2">{lt?.on_time_rate != null ? `${(lt.on_time_rate*100).toFixed(1)}%` : '-'}</td>
                      <td className="py-2">{lt?.history_points ?? '-'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="bg-white border rounded-lg p-4">
        <h3 className="font-semibold mb-3">Cross-team Conflict Monitor</h3>
        <p className="text-sm text-slate-500 mb-3">Conflicts detected for draft/analyzed ECRs (date, supplier, material, capacity, contradictions).</p>
        <div className="space-y-4">
          {conflictsByEcr.map((c:any) => (
            <div key={c.ecr_id} className="border rounded p-3">
              <div className="flex items-center justify-between">
                <div className="font-medium">{c.ecr_number} (ECR {c.ecr_id})</div>
                <div className="text-sm text-slate-600">High {c.summary?.high ?? 0} / Medium {c.summary?.medium ?? 0} / Low {c.summary?.low ?? 0}</div>
              </div>
              <div className="mt-2 space-y-2">
                {(c.conflicts || []).slice(0,5).map((x:any,i:number)=>(
                  <div key={i} className={`text-sm p-2 rounded ${x.severity==='high'?'bg-red-50':x.severity==='medium'?'bg-amber-50':'bg-slate-50'}`}>
                    <span className="font-medium">[{x.severity.toUpperCase()} {x.type}]</span> {x.description}
                  </div>
                ))}
                {(c.conflicts||[]).length===0 && <div className="text-sm text-slate-500">No conflicts.</div>}
              </div>
            </div>
          ))}
          {conflictsByEcr.length === 0 && <div className="text-sm text-slate-500">No active ECRs to monitor.</div>}
        </div>
      </div>
    </div>
  )
}
