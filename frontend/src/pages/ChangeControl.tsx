import { useEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import { ExtractionPanel, mergeExtractedFields } from './ecrExtraction'
import { Notice } from './Notice'
import { Panel, button, input, primary } from './resource/ui'

const emptyForm = { title: '', description: '', old_part_number: '', new_part_number: '', effective_date: '', reason: '', priority: '', risk_notes: '', requested_by: 'Change Control' }

export default function ChangeControl() {
  const [parts, setParts] = useState<any[]>([])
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
      setParts(await api.get<any[]>('/parts'))
    } catch (e: any) { setError(e.message) }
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

  const REQUIRED: [keyof typeof form, string][] = [
    ['title', 'Title'], ['old_part_number', 'Old part number'], ['new_part_number', 'New part number'],
    ['effective_date', 'Effective date'], ['priority', 'Priority'], ['requested_by', 'Requested by'],
    ['reason', 'Reason'], ['description', 'Description'], ['risk_notes', 'Risk notes'],
  ]

  const saveEcr = async (status: 'draft' | 'submitted') => {
    setError(null); setMsg(null)
    const empty = REQUIRED.filter(([key]) => !String(form[key]).trim()).map(([, label]) => label)
    if (!justification) empty.push('Attachment')
    if (empty.length) { setError(`Complete all fields before ${status === 'submitted' ? 'submitting' : 'saving'}: ${empty.join(', ')}.`); return }
    try {
      const created = await api.post<any>('/ecrs', { ...form, status: justification ? 'draft' : status, effective_date: form.effective_date || null, old_part_number: form.old_part_number || null, new_part_number: form.new_part_number || null })
      if (justification) await api.upload(`/ecrs/${created.id}/justification`, justification)
      if (justification && status === 'submitted') await api.post(`/ecrs/${created.id}/submit`)
      resetForm()
      setMsg(status === 'draft' ? 'Draft saved.' : 'ECR submitted.')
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
      setMsg(res.validation?.valid ? 'Fields extracted. Review before saving.' : 'Extracted with issues. Review the fields.')
    } catch (err: any) { setError(err.message) } finally { setExtracting(false) }
  }


  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-500">Submit engineering change requests, extract structured fields, and trigger impact analysis.</p>
      <Notice error={error} onClose={() => setError(null)} />
      {msg && <div className="bg-green-50 text-green-700 p-3 rounded border text-sm">{msg}</div>}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <ExtractionPanel text={extractText} onTextChange={setExtractText} onExtract={doExtract} extracting={extracting} extracted={extracted} />

        <Panel title="Create / submit ECR">
          <form onSubmit={submit} className="space-y-3 text-sm">
            <div>
              <label className="block text-slate-600 mb-1">Title</label>
              <input className={input} value={form.title} onChange={e=>setForm({...form,title:e.target.value})} required />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-slate-600 mb-1">Old part number</label>
                <input
                  list="parts-list"
                  className={input}
                  placeholder="Enter or select part number..."
                  value={form.old_part_number}
                  onChange={e=>setForm({...form,old_part_number:e.target.value})}
                />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">New part number</label>
                <input
                  list="parts-list"
                  className={input}
                  placeholder="Enter or select part number..."
                  value={form.new_part_number}
                  onChange={e=>setForm({...form,new_part_number:e.target.value})}
                />
              </div>
              <datalist id="parts-list">
                {parts.map(p => <option key={p.id} value={p.part_number}>{p.part_number} - {p.name}</option>)}
              </datalist>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-slate-600 mb-1">Effective date</label>
                <input type="date" className={input} value={form.effective_date} onChange={e=>setForm({...form,effective_date:e.target.value})} />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">Priority</label>
                <select className={input} value={form.priority} onChange={e=>setForm({...form,priority:e.target.value})}>
                  <option value="">Select priority</option>
                  {['Low', 'Medium', 'High', 'Critical'].map(p => <option key={p} value={p}>{p}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-slate-600 mb-1">Requested by</label>
                <input className={input} value={form.requested_by} onChange={e=>setForm({...form,requested_by:e.target.value})} />
              </div>
            </div>
            <div>
              <label className="block text-slate-600 mb-1">Reason</label>
              <input className={input} value={form.reason} onChange={e=>setForm({...form,reason:e.target.value})} required />
            </div>
            <div>
              <label className="block text-slate-600 mb-1">Description</label>
              <textarea className={`${input} min-h-[80px]`} value={form.description} onChange={e=>setForm({...form,description:e.target.value})} />
            </div>
            <div>
              <label className="block text-slate-600 mb-1">Risk notes</label>
              <textarea className={`${input} min-h-[60px]`} value={form.risk_notes} onChange={e=>setForm({...form,risk_notes:e.target.value})} />
            </div>
            <div>
              <label className="block text-slate-600 mb-1">Attachment (PDF, max 20 MB)</label>
              <input ref={justificationInput} type="file" accept="application/pdf,.pdf" className={input}
                onChange={e => setJustification(e.target.files?.[0] ?? null)} />
            </div>
            <div className="flex items-center gap-3">
              <button type="submit" className={primary}>Create ECR</button>
              <button type="button" onClick={() => saveEcr('draft')} className={button}>Save as Draft</button>
              <button type="button" onClick={resetForm} className={button}>Reset</button>
            </div>
          </form>
        </Panel>
      </div>
    </div>
  )
}
