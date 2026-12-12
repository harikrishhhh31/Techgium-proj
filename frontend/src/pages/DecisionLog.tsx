import { useEffect, useState } from 'react'
import { api } from '../api/client'
import { StatusBadge } from './Dashboard'

export default function DecisionLog() {
  const [decisions, setDecisions] = useState<any[]>([])
  const [outcomes, setOutcomes] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [selected, setSelected] = useState<any>(null)
  const [outcomeForm, setOutcomeForm] = useState({ decision_id: '', actual_shortage_qty: '', actual_cost: '', actual_implementation_date: '', notes: '' })

  const load = async () => {
    try {
      setLoading(true)
      const [d,o] = await Promise.all([api.get<any[]>('/decisions'), api.get<any[]>('/outcomes')])
      setDecisions(d); setOutcomes(o)
    } catch (e:any) { setError(e.message) } finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const submitOutcome = async (e:any) => {
    e.preventDefault(); setError(null); setMsg(null)
    try {
      await api.post('/outcomes', {
        decision_id: Number(outcomeForm.decision_id),
        actual_shortage_qty: outcomeForm.actual_shortage_qty === '' ? null : Number(outcomeForm.actual_shortage_qty),
        actual_cost: outcomeForm.actual_cost === '' ? null : Number(outcomeForm.actual_cost),
        actual_implementation_date: outcomeForm.actual_implementation_date || null,
        notes: outcomeForm.notes || null
      })
      setMsg('Outcome recorded. Prediction error computed when possible.')
      setOutcomeForm({ decision_id: '', actual_shortage_qty: '', actual_cost: '', actual_implementation_date: '', notes: '' })
      await load()
    } catch (err:any) { setError(err.message) }
  }

  if (loading) return <div className="text-slate-500">Loading decisions...</div>
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-semibold">Decision Log & Outcomes</h2>
        <p className="text-slate-500 text-sm">Human decisions, reasons, and recorded outcomes for future model evaluation.</p>
      </div>
      {error && <div className="bg-red-50 text-red-700 p-3 rounded border">{error}</div>}
      {msg && <div className="bg-green-50 text-green-700 p-3 rounded border">{msg}</div>}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <div className="bg-white border rounded-lg p-4">
          <h3 className="font-semibold mb-3">Decisions</h3>
          <div className="overflow-auto max-h-[420px]">
            <table className="min-w-full text-sm">
              <thead><tr className="text-left text-slate-500 border-b"><th className="py-2 pr-2">ID</th><th className="py-2 pr-2">ECR</th><th className="py-2 pr-2">Decision</th><th className="py-2 pr-2">Selected</th><th className="py-2 pr-2">By</th><th className="py-2">When</th></tr></thead>
              <tbody>
                {decisions.map(d => (
                  <tr key={d.id} className="border-b last:border-0 hover:bg-slate-50 cursor-pointer" onClick={()=>{ setSelected(d); setOutcomeForm(f=>({...f, decision_id: String(d.id)})) }}>
                    <td className="py-2 pr-2">{d.id}</td>
                    <td className="py-2 pr-2">{d.ecr_number}</td>
                    <td className="py-2 pr-2"><StatusBadge status={d.decision} /></td>
                    <td className="py-2 pr-2">{d.selected_scenario} <span className="text-xs text-slate-400">(rec: {d.recommended_scenario || '-'})</span></td>
                    <td className="py-2 pr-2">{d.decided_by}</td>
                    <td className="py-2 text-xs">{new Date(d.decided_at).toLocaleString()}</td>
                  </tr>
                ))}
                {decisions.length===0 && <tr><td colSpan={6} className="py-3 text-slate-500">No decisions recorded yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-white border rounded-lg p-4">
          <h3 className="font-semibold mb-3">Record Outcome (for learning/evaluation)</h3>
          <form onSubmit={submitOutcome} className="space-y-3 text-sm">
            <div>
              <label className="block text-slate-600 mb-1">Decision ID</label>
              <select className="w-full border rounded p-2" value={outcomeForm.decision_id} onChange={e=>setOutcomeForm({...outcomeForm, decision_id:e.target.value})} required>
                <option value="">Select decision...</option>
                {decisions.map(d => <option key={d.id} value={d.id}>#{d.id} - {d.ecr_number} ({d.decision})</option>)}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="block"><span className="text-slate-600">Actual shortage qty</span><input type="number" step="any" className="w-full border rounded p-2" value={outcomeForm.actual_shortage_qty} onChange={e=>setOutcomeForm({...outcomeForm, actual_shortage_qty:e.target.value})} /></label>
              <label className="block"><span className="text-slate-600">Actual cost</span><input type="number" step="any" className="w-full border rounded p-2" value={outcomeForm.actual_cost} onChange={e=>setOutcomeForm({...outcomeForm, actual_cost:e.target.value})} /></label>
            </div>
            <label className="block"><span className="text-slate-600">Actual implementation date</span><input type="date" className="w-full border rounded p-2" value={outcomeForm.actual_implementation_date} onChange={e=>setOutcomeForm({...outcomeForm, actual_implementation_date:e.target.value})} /></label>
            <label className="block"><span className="text-slate-600">Notes</span><textarea className="w-full border rounded p-2 min-h-[70px]" value={outcomeForm.notes} onChange={e=>setOutcomeForm({...outcomeForm, notes:e.target.value})} /></label>
            <button type="submit" className="px-4 py-2 bg-slate-800 text-white rounded hover:bg-slate-900">Save outcome</button>
          </form>
        </div>
      </div>

      {selected && (
        <div className="bg-white border rounded-lg p-4">
          <h3 className="font-semibold mb-2">Decision #{selected.id} brief snapshot</h3>
          <div className="text-sm text-slate-600 mb-2">Reason: {selected.reason || '-'}</div>
          <pre className="whitespace-pre-wrap text-xs bg-slate-50 border rounded p-3 overflow-auto max-h-72">{selected.brief_text || 'No brief snapshot stored.'}</pre>
        </div>
      )}

      <div className="bg-white border rounded-lg p-4">
        <h3 className="font-semibold mb-3">Outcome Records</h3>
        <div className="overflow-auto">
          <table className="min-w-full text-sm">
            <thead><tr className="text-left text-slate-500 border-b"><th className="py-2 pr-2">ID</th><th className="py-2 pr-2">Decision</th><th className="py-2 pr-2">Actual shortage</th><th className="py-2 pr-2">Actual cost</th><th className="py-2 pr-2">Prediction error</th><th className="py-2">Notes</th></tr></thead>
            <tbody>
              {outcomes.map(o => (
                <tr key={o.id} className="border-b last:border-0">
                  <td className="py-2 pr-2">{o.id}</td>
                  <td className="py-2 pr-2">{o.decision_id}</td>
                  <td className="py-2 pr-2">{o.actual_shortage_qty ?? '-'}</td>
                  <td className="py-2 pr-2">{o.actual_cost ?? '-'}</td>
                  <td className="py-2 pr-2 text-xs">{o.prediction_error ? JSON.stringify(o.prediction_error) : '-'}</td>
                  <td className="py-2">{o.notes || '-'}</td>
                </tr>
              ))}
              {outcomes.length===0 && <tr><td colSpan={6} className="py-3 text-slate-500">No outcomes recorded yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
