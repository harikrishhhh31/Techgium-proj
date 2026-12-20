import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { api, API_BASE } from '../api/client'
import { StatusBadge } from './Dashboard'
import { ExtractionPanel, mergeExtractedFields } from './ecrExtraction'

export default function ECRDetail() {
  const { id } = useParams()
  const ecrId = Number(id)
  const navigate = useNavigate()
  const [ecr, setEcr] = useState<any>(null)
  const [parts, setParts] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [justification, setJustification] = useState<File | null>(null)
  const justificationInput = useRef<HTMLInputElement>(null)
  const [extractText, setExtractText] = useState('')
  const [extracting, setExtracting] = useState(false)
  const [extracted, setExtracted] = useState<any>(null)
  const [form, setForm] = useState({
    title: '', description: '', old_part_number: '', new_part_number: '',
    effective_date: '', reason: '', priority: 'Medium', risk_notes: '', requested_by: 'Change Control'
  })

  const load = async () => {
    try {
      setLoading(true)
      const [e, p] = await Promise.all([api.get<any>(`/ecrs/${ecrId}`), api.get<any[]>('/parts')])
      setEcr(e); setParts(p)
      setForm({
        title: e.title || '',
        description: e.description || '',
        old_part_number: e.old_part_number || '',
        new_part_number: e.new_part_number || '',
        effective_date: e.effective_date || '',
        reason: e.reason || '',
        priority: e.priority || '',
        risk_notes: e.risk_notes || '',
        requested_by: e.requested_by || 'Change Control',
      })
    } catch (err: any) { setError(err.message) }
    finally { setLoading(false) }
  }
  useEffect(() => { load() }, [ecrId])

  const hasEmptyFields = () => {
    const empty = Object.entries(form).filter(([, value]) => !value.trim()).map(([key]) => key)
    if (empty.length) { setError(`Fill every field before saving the ECR: ${empty.join(', ')}.`); return true }
    if (!justification && !ecr?.justification_path) { setError('Attach the PDF before saving the ECR.'); return true }
    return false
  }

  const save = async () => {
    setError(null); setMsg(null)
    if (hasEmptyFields()) return
    setSaving(true)
    try {
      const updated = await api.put<any>(`/ecrs/${ecrId}`, {
        ...form,
        effective_date: form.effective_date || null,
        old_part_number: form.old_part_number || null,
        new_part_number: form.new_part_number || null,
      })
      setEcr(updated)
      setMsg('Draft saved.')
    } catch (err: any) { setError(err.message) }
    finally { setSaving(false) }
  }

  const submitDraft = async () => {
    setError(null); setMsg(null)
    if (hasEmptyFields()) return
    setSaving(true)
    try {
      await api.put(`/ecrs/${ecrId}`, {
        ...form,
        effective_date: form.effective_date || null,
        old_part_number: form.old_part_number || null,
        new_part_number: form.new_part_number || null,
      })
      await api.post(`/ecrs/${ecrId}/submit`)
      navigate('/my-ecrs')
    } catch (err: any) { setError(err.message); setSaving(false) }
  }

  const deleteDraft = async () => {
    setError(null)
    try {
      await api.delete(`/ecrs/${ecrId}`)
      navigate('/my-ecrs')
    } catch (err: any) { setError(err.message) }
  }

  const uploadJustification = async () => {
    if (!justification) return
    setSaving(true); setError(null); setMsg(null)
    try {
      const updated = await api.upload<any>(`/ecrs/${ecrId}/justification`, justification)
      setEcr(updated)
      setJustification(null)
      if (justificationInput.current) justificationInput.current.value = ''
      setMsg('Attachment uploaded.')
    } catch (err: any) { setError(err.message) }
    finally { setSaving(false) }
  }

  const doExtract = async () => {
    setExtracting(true); setError(null); setMsg(null)
    try {
      const res = await api.post<any>('/ecrs/extract', { text: extractText })
      setExtracted(res)
      setForm(f => mergeExtractedFields(f, res, parts, extractText))
      setMsg(res.validation?.valid ? 'Extraction succeeded. Review the filled fields.' : 'Extraction completed with validation issues. Review the filled fields.')
    } catch (err: any) { setError(err.message) } finally { setExtracting(false) }
  }

  if (loading) return <div className="text-slate-500">Loading ECR...</div>
  if (error && !ecr) return <div className="bg-red-50 text-red-700 p-4 rounded border">Error: {error}</div>

  const isDraft = (ecr?.status || '').toLowerCase() === 'draft'

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold">{ecr?.ecr_number}: {ecr?.title || 'ECR Details'}</h2>
          <p className="text-slate-500 text-sm">
            Status: <StatusBadge status={ecr?.status || 'draft'} /> {isDraft ? '? Draft ? you can edit and save before submitting.' : ''}
          </p>
        </div>
        {isDraft && (
          <div className="flex items-center gap-2">
            <button type="button" onClick={save} disabled={saving} className="px-4 py-2 border border-slate-300 text-slate-700 rounded hover:bg-slate-50 disabled:opacity-50">Save</button>
            <button type="button" onClick={submitDraft} disabled={saving} className="px-4 py-2 bg-brand-600 text-white rounded hover:bg-brand-700 disabled:opacity-50">Submit</button>
            <button type="button" onClick={deleteDraft} disabled={saving} className="px-4 py-2 border border-red-200 text-red-600 rounded hover:bg-red-50 disabled:opacity-50">Delete</button>
          </div>
        )}
      </div>

      {error && <div className="bg-red-50 text-red-700 p-3 rounded border">{error}</div>}
      {msg && <div className="bg-green-50 text-green-700 p-3 rounded border">{msg}</div>}

      <div className={`grid grid-cols-1 gap-6 ${isDraft ? 'xl:grid-cols-2' : ''}`}>
        {isDraft && <ExtractionPanel text={extractText} onTextChange={setExtractText} onExtract={doExtract} extracting={extracting} extracted={extracted} />}

        <div className="bg-white border rounded-lg p-4">
        <h3 className="font-semibold mb-3">ECR Details</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
          <label className="block md:col-span-2">
            <span className="block text-slate-600 mb-1">Title</span>
            <input className="w-full border rounded p-2" value={form.title} disabled={!isDraft} onChange={e => setForm({ ...form, title: e.target.value })} />
          </label>
          <label className="block">
            <span className="block text-slate-600 mb-1">Old part number</span>
            <input list="parts-list" className="w-full border rounded p-2" value={form.old_part_number} disabled={!isDraft} onChange={e => setForm({ ...form, old_part_number: e.target.value })} />
          </label>
          <label className="block">
            <span className="block text-slate-600 mb-1">New part number</span>
            <input list="parts-list" className="w-full border rounded p-2" value={form.new_part_number} disabled={!isDraft} onChange={e => setForm({ ...form, new_part_number: e.target.value })} />
          </label>
          <datalist id="parts-list">
            {parts.map(p => <option key={p.id} value={p.part_number}>{p.part_number} - {p.name}</option>)}
          </datalist>
          <label className="block">
            <span className="block text-slate-600 mb-1">Effective date</span>
            <input type="date" className="w-full border rounded p-2" value={form.effective_date} disabled={!isDraft} onChange={e => setForm({ ...form, effective_date: e.target.value })} />
          </label>
          <label className="block">
            <span className="block text-slate-600 mb-1">Priority</span>
            <select className="w-full border rounded p-2" value={form.priority} disabled={!isDraft} onChange={e => setForm({ ...form, priority: e.target.value })}>
              <option value="">Select priority</option>
              {['Low', 'Medium', 'High', 'Critical'].map(p => <option key={p} value={p}>{p}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="block text-slate-600 mb-1">Requested by</span>
            <input className="w-full border rounded p-2" value={form.requested_by} disabled={!isDraft} onChange={e => setForm({ ...form, requested_by: e.target.value })} />
          </label>
          <label className="block md:col-span-2">
            <span className="block text-slate-600 mb-1">Reason</span>
            <input className="w-full border rounded p-2" value={form.reason} disabled={!isDraft} onChange={e => setForm({ ...form, reason: e.target.value })} />
          </label>
          <label className="block md:col-span-2">
            <span className="block text-slate-600 mb-1">Description</span>
            <textarea className="w-full border rounded p-2 min-h-[100px]" value={form.description} disabled={!isDraft} onChange={e => setForm({ ...form, description: e.target.value })} />
          </label>
          <label className="block md:col-span-2">
            <span className="block text-slate-600 mb-1">Risk notes</span>
            <textarea className="w-full border rounded p-2 min-h-[80px]" value={form.risk_notes} disabled={!isDraft} onChange={e => setForm({ ...form, risk_notes: e.target.value })} />
          </label>
          <div className="block md:col-span-2 space-y-2">
            <span className="block text-slate-600">Attachment</span>
            {ecr?.justification_path ? (
              <a href={`${API_BASE}/ecrs/${ecrId}/justification`} target="_blank" rel="noreferrer" className="text-brand-600 hover:underline">
                View {ecr.justification_name || 'attachment'} (PDF)
              </a>
            ) : <span className="text-slate-500">No attachment uploaded.</span>}
            {isDraft && (
              <div className="flex flex-wrap items-center gap-3">
                <input ref={justificationInput} type="file" accept="application/pdf,.pdf" className="border rounded p-2"
                  onChange={e => setJustification(e.target.files?.[0] ?? null)} />
                <button type="button" onClick={uploadJustification} disabled={!justification || saving} className="px-4 py-2 border border-slate-300 text-slate-700 rounded hover:bg-slate-50 disabled:opacity-50">
                  Attach PDF
                </button>
              </div>
            )}
          </div>
        </div>
        {!isDraft && <p className="mt-4 text-sm text-slate-500">This ECR has been submitted and can no longer be edited here.</p>}
        </div>
      </div>
    </div>
  )
}
