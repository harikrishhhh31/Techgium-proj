import { useEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import { ExtractionPanel, mergeExtractedFields } from './ecrExtraction'

function ECRTracker({ status }: { status: string }) {
  const s = (status || '').toLowerCase()
  const isResult = ['approved', 'approved_with_conditions', 'returned', 'rejected'].includes(s)
  const isAnalysing = isResult || ['under_review', 'held', 'analyzing', 'analysing'].includes(s)
  const isSent = isAnalysing || ['submitted', 'sent'].includes(s)

  const stepClass = (active: boolean) =>
    active ? 'bg-brand-600 text-white' : 'bg-slate-200 text-slate-500'
  const lineClass = (active: boolean) =>
    active ? 'bg-brand-600' : 'bg-slate-200'

  return (
    <div className="flex items-center gap-1 text-[11px] font-medium">
      <span className={`px-2 py-0.5 rounded-full ${stepClass(isSent)}`}>SENT</span>
      <span className={`h-0.5 w-4 ${lineClass(isAnalysing)}`} />
      <span className={`px-2 py-0.5 rounded-full ${stepClass(isAnalysing)}`}>ANALYSING</span>
      <span className={`h-0.5 w-4 ${lineClass(isResult)}`} />
      <span className={`px-2 py-0.5 rounded-full ${stepClass(isResult)}`}>RESULT</span>
    </div>
  )
}

const emptyForm = { title: '', description: '', old_part_number: '', new_part_number: '', effective_date: '', reason: '', priority: '', risk_notes: '', requested_by: 'Change Control' }

export default function ChangeControl() {
  const [ecrs, setEcrs] = useState<any[]>([])
  const [parts, setParts] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [form, setForm] = useState(() => ({ ...emptyForm }))
  const [extractText, setExtractText] = useState('Replace ECM-DEMO-03-OLD Motor Housing V1 with ECM-DEMO-03-NEW Motor Housing V2 on 2026-12-30 because of quality issues and thermal performance improvement.')
  const [extracting, setExtracting] = useState(false)
  const [extracted, setExtracted] = useState<any>(null)
  const [justification, setJustification] = useState<File | null>(null)
  const justificationInput = useRef<HTMLInputElement>(null)

  const load = async () => {
    try {
      setLoading(true)
      const [e, p] = await Promise.all([api.get<any[]>('/ecrs'), api.get<any[]>('/parts')])
      setEcrs(e); setParts(p)
    } catch (e: any) { setError(e.message) } finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const resetForm = () => {
    setForm({ ...emptyForm })
    setExtractText('')
    setExtracted(null)
    setJustification(null)
    if (justificationInput.current) justificationInput.current.value = ''
    setError(null)
    setMsg(null)
  }

  const saveEcr = async (status: 'draft' | 'submitted') => {
    setError(null); setMsg(null)
    const empty = Object.entries(form).filter(([, value]) => !value.trim()).map(([key]) => key)
    if (empty.length) { setError(`Fill every field before saving the ECR: ${empty.join(', ')}.`); return }
    if (!justification) { setError('Attach the PDF before saving the ECR.'); return }
    try {
      const created = await api.post<any>('/ecrs', { ...form, status, effective_date: form.effective_date || null, old_part_number: form.old_part_number || null, new_part_number: form.new_part_number || null })
      if (justification) await api.upload(`/ecrs/${created.id}/justification`, justification)
      resetForm()
      setMsg(status === 'draft' ? 'ECR saved in My ECRs as a draft.' : 'ECR submitted to Resource Planning.')
      await load()
    } catch (err: any) { setError(err.message) }
  }

  const submit = async (e: any) => {
    e.preventDefault()
    await saveEcr('submitted')
  }

  const doExtract = async () => {
    setExtracting(true); setError(null); setMsg(null)
    try {
      const res = await api.post<any>('/ecrs/extract', { text: extractText })
      setExtracted(res)
      setForm(f => mergeExtractedFields(f, res, parts, extractText))
      setMsg(res.validation?.valid ? 'Extraction succeeded. Review and create ECR.' : 'Extraction completed with validation issues. Review before creating.')
    } catch (err: any) { setError(err.message) } finally { setExtracting(false) }
  }


  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-semibold">Change Control Workspace</h2>
        <p className="text-slate-500 text-sm">Submit engineering change requests, extract structured fields, and trigger impact analysis.</p>
      </div>
      {error && <div className="bg-red-50 text-red-700 p-3 rounded border">{error}</div>}
      {msg && <div className="bg-green-50 text-green-700 p-3 rounded border">{msg}</div>}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <ExtractionPanel text={extractText} onTextChange={setExtractText} onExtract={doExtract} extracting={extracting} extracted={extracted} />

        <div className="bg-white border rounded-lg p-4">
          <h3 className="font-semibold mb-3">Create / submit ECR</h3>
          <form onSubmit={submit} className="space-y-3 text-sm">
            <div>
              <label className="block text-slate-600 mb-1">Title</label>
              <input className="w-full border rounded p-2" value={form.title} onChange={e=>setForm({...form,title:e.target.value})} required />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-slate-600 mb-1">Old part number</label>
                <input
                  list="parts-list"
                  className="w-full border rounded p-2"
                  placeholder="Enter or select part number..."
                  value={form.old_part_number}
                  onChange={e=>setForm({...form,old_part_number:e.target.value})}
                  required
                />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">New part number</label>
                <input
                  list="parts-list"
                  className="w-full border rounded p-2"
                  placeholder="Enter or select part number..."
                  value={form.new_part_number}
                  onChange={e=>setForm({...form,new_part_number:e.target.value})}
                  required
                />
              </div>
              <datalist id="parts-list">
                {parts.map(p => <option key={p.id} value={p.part_number}>{p.part_number} - {p.name}</option>)}
              </datalist>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-slate-600 mb-1">Effective date</label>
                <input type="date" className="w-full border rounded p-2" value={form.effective_date} onChange={e=>setForm({...form,effective_date:e.target.value})} required />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">Priority</label>
                <select className="w-full border rounded p-2" value={form.priority} onChange={e=>setForm({...form,priority:e.target.value})} required>
                  <option value="">Select priority</option>
                  {['Low', 'Medium', 'High', 'Critical'].map(p => <option key={p} value={p}>{p}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-slate-600 mb-1">Requested by</label>
                <input className="w-full border rounded p-2" value={form.requested_by} onChange={e=>setForm({...form,requested_by:e.target.value})} required />
              </div>
            </div>
            <div>
              <label className="block text-slate-600 mb-1">Reason</label>
              <input className="w-full border rounded p-2" value={form.reason} onChange={e=>setForm({...form,reason:e.target.value})} required />
            </div>
            <div>
              <label className="block text-slate-600 mb-1">Description</label>
              <textarea className="w-full border rounded p-2 min-h-[80px]" value={form.description} onChange={e=>setForm({...form,description:e.target.value})} required />
            </div>
            <div>
              <label className="block text-slate-600 mb-1">Risk notes</label>
              <textarea className="w-full border rounded p-2 min-h-[60px]" value={form.risk_notes} onChange={e=>setForm({...form,risk_notes:e.target.value})} required />
            </div>
            <div>
              <label className="block text-slate-600 mb-1">Attachment (PDF, max 20 MB)</label>
              <input ref={justificationInput} type="file" accept="application/pdf,.pdf" className="w-full border rounded p-2" required
                onChange={e => setJustification(e.target.files?.[0] ?? null)} />
            </div>
            <div className="flex items-center gap-3">
              <button type="submit" className="px-4 py-2 bg-slate-800 text-white rounded hover:bg-slate-900">Create ECR</button>
              <button type="button" onClick={() => saveEcr('draft')} className="px-4 py-2 border border-slate-300 text-slate-700 rounded hover:bg-slate-50">Save as Draft</button>
              <button type="button" onClick={resetForm} className="px-4 py-2 border border-slate-300 text-slate-700 rounded hover:bg-slate-50">Reset</button>
            </div>
          </form>
        </div>
      </div>

      <div className="bg-white border rounded-lg p-4">
        <h3 className="font-semibold mb-3">ECRs</h3>
        {loading ? <div className="text-slate-500">Loading...</div> : (
          <div className="overflow-auto">
            <table className="min-w-full text-sm">
              <thead><tr className="text-left text-slate-500 border-b">
                <th className="py-2 pr-3">ECR</th><th className="py-2 pr-3">Title</th><th className="py-2 pr-3">Old</th><th className="py-2 pr-3">New</th><th className="py-2 pr-3">Effective</th><th className="py-2 pr-3">Tracker</th>
              </tr></thead>
              <tbody>
                {ecrs.filter(e => (e.status || '').toLowerCase() !== 'draft').map(e => (
                  <tr key={e.id} className="border-b last:border-0">
                    <td className="py-2 pr-3 font-medium">{e.ecr_number}</td>
                    <td className="py-2 pr-3">{e.title}</td>
                    <td className="py-2 pr-3">{e.old_part_number || '-'}</td>
                    <td className="py-2 pr-3">{e.new_part_number || '-'}</td>
                    <td className="py-2 pr-3">{e.effective_date || '-'}</td>
                    <td className="py-2 pr-3"><ECRTracker status={e.status} /></td>
                  </tr>
                ))}
                {ecrs.filter(e => (e.status || '').toLowerCase() !== 'draft').length === 0 && <tr><td className="py-3 text-slate-500" colSpan={6}>No ECRs yet.</td></tr>}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
