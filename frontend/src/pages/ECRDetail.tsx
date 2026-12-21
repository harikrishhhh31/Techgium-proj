import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { api, API_BASE } from '../api/client'
import { StatusBadge } from './Dashboard'
import { ExtractionPanel, mergeExtractedFields } from './ecrExtraction'
import { Notice } from './Notice'
import { Icon, Panel, button, input, primary } from './resource/ui'

const REQUIRED: [string, string][] = [
  ['title', 'Title'], ['old_part_number', 'Old part number'], ['new_part_number', 'New part number'],
  ['effective_date', 'Effective date'], ['priority', 'Priority'], ['requested_by', 'Requested by'],
  ['reason', 'Reason'], ['description', 'Description'], ['risk_notes', 'Risk notes'],
]

export default function ECRDetail({ backTo = '/my-ecrs' }: { backTo?: string }) {
  const { id } = useParams()
  const ecrId = Number(id)
  const navigate = useNavigate()
  const location = useLocation()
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

  const hasEmptyFields = (action: 'saving' | 'submitting') => {
    const empty = REQUIRED.filter(([key]) => !String((form as any)[key] || '').trim()).map(([, label]) => label)
    if (!justification && !ecr?.justification_path) empty.push('Attachment')
    if (!empty.length) return false
    setError(`Complete all fields before ${action}: ${empty.join(', ')}.`)
    return true
  }

  const save = async () => {
    setError(null); setMsg(null)
    if (hasEmptyFields('saving')) return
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
    if (hasEmptyFields('submitting')) return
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
      setMsg(res.validation?.valid ? 'Fields extracted. Review before saving.' : 'Extracted with issues. Review the fields.')
    } catch (err: any) { setError(err.message) } finally { setExtracting(false) }
  }

  const back = <Link className={button} to={location.state?.backTo ?? backTo}>
    <Icon name="chevron" className="h-4 w-4 rotate-180" /> Back
  </Link>
  if (loading) return <div className="space-y-4">{back}<p className="text-slate-500">Loading ECR...</p></div>
  if (error && !ecr) return <div className="space-y-4">{back}<p className="bg-red-50 text-red-700 p-4 rounded border">Error: {error}</p></div>

  const isDraft = (ecr?.status || '').toLowerCase() === 'draft'

  return (
    <div className="space-y-4">
      <div>{back}</div>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <strong className="text-xs text-brand-700">{ecr?.ecr_number}</strong>
          <h2 className="mt-1 break-words text-base font-semibold">{ecr?.title || 'ECR Details'}</h2>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-slate-600">
            <span>Status:</span> <StatusBadge status={ecr?.status || 'draft'} />
            {isDraft && <span>Draft — you can edit and save before submitting.</span>}
          </p>
        </div>
        {isDraft && (
          <div className="flex items-center gap-2">
            <button type="button" onClick={save} disabled={saving} className={button}>Save</button>
            <button type="button" onClick={submitDraft} disabled={saving} className={primary}>Submit</button>
            <button type="button" onClick={deleteDraft} disabled={saving} className={`${button} border-red-200 text-red-600 hover:bg-red-50`}>Delete</button>
          </div>
        )}
      </div>

      <Notice error={error} onClose={() => setError(null)} />
      {msg && <div className="bg-green-50 text-green-700 p-3 rounded border text-sm">{msg}</div>}

      <div className={`grid grid-cols-1 gap-6 ${isDraft ? 'xl:grid-cols-2' : ''}`}>
        {isDraft && <ExtractionPanel text={extractText} onTextChange={setExtractText} onExtract={doExtract} extracting={extracting} extracted={extracted} />}

        <Panel title="ECR Details">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
          <label className="block md:col-span-2">
            <span className="block text-slate-600 mb-1">Title</span>
            <input className={input} value={form.title} disabled={!isDraft} onChange={e => setForm({ ...form, title: e.target.value })} />
          </label>
          <label className="block">
            <span className="block text-slate-600 mb-1">Old part number</span>
            <input list="parts-list" className={input} value={form.old_part_number} disabled={!isDraft} onChange={e => setForm({ ...form, old_part_number: e.target.value })} />
          </label>
          <label className="block">
            <span className="block text-slate-600 mb-1">New part number</span>
            <input list="parts-list" className={input} value={form.new_part_number} disabled={!isDraft} onChange={e => setForm({ ...form, new_part_number: e.target.value })} />
          </label>
          <datalist id="parts-list">
            {parts.map(p => <option key={p.id} value={p.part_number}>{p.part_number} - {p.name}</option>)}
          </datalist>
          <label className="block">
            <span className="block text-slate-600 mb-1">Effective date</span>
            <input type="date" className={input} value={form.effective_date} disabled={!isDraft} onChange={e => setForm({ ...form, effective_date: e.target.value })} />
          </label>
          <label className="block">
            <span className="block text-slate-600 mb-1">Priority</span>
            <select className={input} value={form.priority} disabled={!isDraft} onChange={e => setForm({ ...form, priority: e.target.value })}>
              <option value="">Select priority</option>
              {['Low', 'Medium', 'High', 'Critical'].map(p => <option key={p} value={p}>{p}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="block text-slate-600 mb-1">Requested by</span>
            <input className={input} value={form.requested_by} disabled={!isDraft} onChange={e => setForm({ ...form, requested_by: e.target.value })} />
          </label>
          <label className="block md:col-span-2">
            <span className="block text-slate-600 mb-1">Reason</span>
            <input className={input} value={form.reason} disabled={!isDraft} onChange={e => setForm({ ...form, reason: e.target.value })} />
          </label>
          <label className="block md:col-span-2">
            <span className="block text-slate-600 mb-1">Description</span>
            <textarea className={`${input} min-h-[100px]`} value={form.description} disabled={!isDraft} onChange={e => setForm({ ...form, description: e.target.value })} />
          </label>
          <label className="block md:col-span-2">
            <span className="block text-slate-600 mb-1">Risk notes</span>
            <textarea className={`${input} min-h-[80px]`} value={form.risk_notes} disabled={!isDraft} onChange={e => setForm({ ...form, risk_notes: e.target.value })} />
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
                <input ref={justificationInput} type="file" accept="application/pdf,.pdf" className="text-sm"
                  onChange={e => setJustification(e.target.files?.[0] ?? null)} />
                <button type="button" onClick={uploadJustification} disabled={!justification || saving} className={button}>
                  Attach PDF
                </button>
              </div>
            )}
          </div>
        </div>
        {!isDraft && <p className="mt-4 text-sm text-slate-500">This ECR has been submitted and can no longer be edited here.</p>}
        </Panel>
      </div>
    </div>
  )
}
