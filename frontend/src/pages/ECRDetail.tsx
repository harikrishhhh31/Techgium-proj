import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { api, API_BASE } from '../api/client'
import { StatusBadge } from './Dashboard'
import { ExtractionPanel, mergeExtractedFields } from './ecrExtraction'
import { Notice } from './Notice'
import { Badge, Icon, Panel, button, date, input, primary } from './resource/ui'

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
    <div className="mx-auto max-w-5xl">
      <Panel>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
          <div className="flex min-w-0 items-center gap-3">
            {back}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <strong className="text-xs font-semibold text-brand-700">{ecr?.ecr_number}</strong>
                <StatusBadge status={ecr?.status || 'draft'} />
                {form.priority && <Badge value={form.priority} />}
              </div>
              <h2 className="truncate text-base font-semibold text-slate-900">{ecr?.title || 'ECR Details'}</h2>
            </div>
          </div>
          {isDraft && (
            <div className="flex items-center gap-2">
              <button type="button" onClick={save} disabled={saving} className={button}>Save</button>
              <button type="button" onClick={submitDraft} disabled={saving} className={primary}>Submit</button>
              <button type="button" onClick={deleteDraft} disabled={saving} className={`${button} border-red-200 text-red-600 hover:bg-red-50`}>Delete</button>
            </div>
          )}
        </div>

        {(error || msg) && (
          <div className="mt-3 space-y-2">
            <Notice error={error} onClose={() => setError(null)} />
            {msg && <div className="rounded border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-700">{msg}</div>}
          </div>
        )}

        {!isDraft ? (
          <div className="mt-4">
            <dl className="grid grid-cols-2 gap-x-6 gap-y-3 border-b border-slate-100 pb-4 text-sm sm:grid-cols-4">
              <div>
                <dt className="text-[11px] font-medium uppercase tracking-wide text-slate-500">Part change</dt>
                <dd className="mt-0.5 font-medium text-slate-900">
                  {form.old_part_number || '—'} <span className="text-slate-400">→</span> {form.new_part_number || '—'}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] font-medium uppercase tracking-wide text-slate-500">Effective date</dt>
                <dd className="mt-0.5 font-medium text-slate-900">{form.effective_date ? date(form.effective_date) : '—'}</dd>
              </div>
              <div>
                <dt className="text-[11px] font-medium uppercase tracking-wide text-slate-500">Requested by</dt>
                <dd className="mt-0.5 font-medium text-slate-900">{form.requested_by || '—'}</dd>
              </div>
              <div>
                <dt className="text-[11px] font-medium uppercase tracking-wide text-slate-500">Attachment</dt>
                <dd className="mt-0.5">
                  {ecr?.justification_path ? (
                    <a href={`${API_BASE}/ecrs/${ecrId}/justification`} target="_blank" rel="noreferrer" className="font-medium text-brand-700 hover:underline">
                      {ecr.justification_name || 'View PDF'}
                    </a>
                  ) : <span className="text-slate-400">None</span>}
                </dd>
              </div>
            </dl>

            <div className="mt-4 grid grid-cols-1 gap-4 text-sm md:grid-cols-2">
              <div>
                <h3 className="text-[11px] font-medium uppercase tracking-wide text-slate-500">Reason</h3>
                <p className="mt-1 whitespace-pre-wrap text-slate-800">{form.reason || '—'}</p>
              </div>
              <div>
                <h3 className="text-[11px] font-medium uppercase tracking-wide text-slate-500">Risk notes</h3>
                <p className="mt-1 whitespace-pre-wrap text-slate-800">{form.risk_notes || '—'}</p>
              </div>
              <div className="md:col-span-2">
                <h3 className="text-[11px] font-medium uppercase tracking-wide text-slate-500">Description</h3>
                <p className="mt-1 whitespace-pre-wrap rounded-md border border-slate-100 bg-slate-50 px-3 py-2 text-slate-800">
                  {form.description || '—'}
                </p>
              </div>
            </div>

            <p className="mt-4 border-t border-slate-100 pt-3 text-xs text-slate-500">
              Submitted ECR — read-only view.
            </p>
          </div>
        ) : (
          <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-2">
            <ExtractionPanel text={extractText} onTextChange={setExtractText} onExtract={doExtract} extracting={extracting} extracted={extracted} />

            <div className="rounded-lg border border-slate-200 bg-slate-50/40 p-4">
              <h3 className="mb-3 text-sm font-semibold text-slate-900">ECR Details</h3>
              <div className="grid grid-cols-1 gap-3 text-sm md:grid-cols-2">
                <label className="block md:col-span-2">
                  <span className="mb-1 block text-xs font-medium text-slate-600">Title</span>
                  <input className={input} value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} />
                </label>
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-slate-600">Old part number</span>
                  <input list="parts-list" className={input} value={form.old_part_number} onChange={e => setForm({ ...form, old_part_number: e.target.value })} />
                </label>
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-slate-600">New part number</span>
                  <input list="parts-list" className={input} value={form.new_part_number} onChange={e => setForm({ ...form, new_part_number: e.target.value })} />
                </label>
                <datalist id="parts-list">
                  {parts.map(p => <option key={p.id} value={p.part_number}>{p.part_number} - {p.name}</option>)}
                </datalist>
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-slate-600">Effective date</span>
                  <input type="date" className={input} value={form.effective_date} onChange={e => setForm({ ...form, effective_date: e.target.value })} />
                </label>
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-slate-600">Priority</span>
                  <select className={input} value={form.priority} onChange={e => setForm({ ...form, priority: e.target.value })}>
                    <option value="">Select priority</option>
                    {['Low', 'Medium', 'High', 'Critical'].map(p => <option key={p} value={p}>{p}</option>)}
                  </select>
                </label>
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-slate-600">Requested by</span>
                  <input className={input} value={form.requested_by} onChange={e => setForm({ ...form, requested_by: e.target.value })} />
                </label>
                <label className="block md:col-span-2">
                  <span className="mb-1 block text-xs font-medium text-slate-600">Reason</span>
                  <input className={input} value={form.reason} onChange={e => setForm({ ...form, reason: e.target.value })} />
                </label>
                <label className="block md:col-span-2">
                  <span className="mb-1 block text-xs font-medium text-slate-600">Description</span>
                  <textarea className={`${input} min-h-[76px]`} value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} />
                </label>
                <label className="block md:col-span-2">
                  <span className="mb-1 block text-xs font-medium text-slate-600">Risk notes</span>
                  <textarea className={`${input} min-h-[60px]`} value={form.risk_notes} onChange={e => setForm({ ...form, risk_notes: e.target.value })} />
                </label>
                <div className="block space-y-2 md:col-span-2">
                  <span className="block text-xs font-medium text-slate-600">Attachment</span>
                  {ecr?.justification_path ? (
                    <a href={`${API_BASE}/ecrs/${ecrId}/justification`} target="_blank" rel="noreferrer" className="text-brand-600 hover:underline">
                      View {ecr.justification_name || 'attachment'} (PDF)
                    </a>
                  ) : <span className="text-xs text-slate-500">No attachment uploaded.</span>}
                  <div className="flex flex-wrap items-center gap-3">
                    <input ref={justificationInput} type="file" accept="application/pdf,.pdf" className="text-xs"
                      onChange={e => setJustification(e.target.files?.[0] ?? null)} />
                    <button type="button" onClick={uploadJustification} disabled={!justification || saving} className={button}>
                      Attach PDF
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </Panel>
    </div>
  )
}
