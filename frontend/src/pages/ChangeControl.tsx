import { useEffect, useState } from 'react'
import { api } from '../api/client'
import { Link } from 'react-router-dom'
import { Sparkles, PlusCircle, Search, ArrowRight } from 'lucide-react'
import { PageHeader, Panel, StatusBadge, LoadingBlock, ErrorBanner, EmptyState } from '../components/ui'
import { formatDate } from '../lib/format'

export default function ChangeControl() {
  const [ecrs, setEcrs] = useState<any[]>([])
  const [parts, setParts] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [form, setForm] = useState({ title: '', description: '', old_part_number: '', new_part_number: '', effective_date: '', reason: '', requested_by: 'Change Control' })
  const [extractText, setExtractText] = useState('Replace CMP-2001 Motor Housing V1 with CMP-2001B Motor Housing V2 on 2026-12-30 because of quality issues and thermal performance improvement.')
  const [extracting, setExtracting] = useState(false)
  const [extracted, setExtracted] = useState<any>(null)
  const [q, setQ] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')

  const load = async () => {
    try {
      setLoading(true)
      const [e, p] = await Promise.all([api.get<any[]>('/ecrs'), api.get<any[]>('/parts')])
      setEcrs(e); setParts(p)
    } catch (e: any) { setError(e.message) } finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const submit = async (e: any) => {
    e.preventDefault()
    setError(null); setMsg(null)
    try {
      await api.post('/ecrs', { ...form, effective_date: form.effective_date || null, old_part_number: form.old_part_number || null, new_part_number: form.new_part_number || null })
      setMsg('ECR created successfully. Open it to run impact analysis and decision workflow.')
      setForm({ title: '', description: '', old_part_number: '', new_part_number: '', effective_date: '', reason: '', requested_by: 'Change Control' })
      await load()
    } catch (err: any) { setError(err.message) }
  }

  const doExtract = async () => {
    setExtracting(true); setError(null); setMsg(null)
    try {
      const res = await api.post<any>('/ecrs/extract', { text: extractText })
      setExtracted(res)
      setForm(f => ({
        ...f,
        title: res.title || f.title,
        description: extractText,
        old_part_number: res.old_part_number || '',
        new_part_number: res.new_part_number || '',
        effective_date: res.effective_date || '',
        reason: res.reason || ''
      }))
      setMsg(res.validation?.valid ? 'Extraction completed. Review the prefilled fields before creating the ECR.' : 'Extraction completed with validation issues. Review and correct before creating.')
    } catch (err: any) { setError(err.message) } finally { setExtracting(false) }
  }

  const filtered = ecrs.filter((e: any) => {
    const hay = `${e.ecr_number} ${e.title} ${e.old_part_number || ''} ${e.new_part_number || ''} ${e.status}`.toLowerCase()
    const matchesQ = !q || hay.includes(q.toLowerCase())
    const matchesStatus = statusFilter === 'all' || e.status === statusFilter
    return matchesQ && matchesStatus
  })

  return (
    <div className="space-y-6">
      <PageHeader
        title="Change Control"
        subtitle="Submit engineering change requests, extract structured fields from free text, and route changes into impact analysis. AI extraction is assistive; deterministic engines handle calculations."
      />
      {error && <ErrorBanner message={error} />}
      {msg && <div className="bg-emerald-50 text-emerald-800 px-4 py-3 rounded-lg border border-emerald-200 text-sm">{msg}</div>}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <Panel title="AI-Assisted Extraction" subtitle="Extract structured ECR fields from unstructured text. Uses LLM when configured; falls back to deterministic rules. Validate before use.">
          <div className="space-y-3">
            <label className="label">Change request text</label>
            <textarea className="input min-h-[140px]" value={extractText} onChange={e => setExtractText(e.target.value)} />
            <div className="flex items-center gap-3">
              <button onClick={doExtract} disabled={extracting} className="btn-primary">
                <Sparkles size={15} /> {extracting ? 'Extracting...' : 'Extract structured fields'}
              </button>
              <span className="text-xs text-slate-500">No values are invented; unknown fields remain empty.</span>
            </div>
            {extracted && (
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                <div className="flex items-center justify-between mb-2">
                  <div className="text-sm font-medium text-slate-800">Extraction result</div>
                  <StatusBadge status={extracted.validation?.valid ? 'accepted' : 'draft'} />
                </div>
                {extracted.validation?.errors?.length > 0 && <div className="text-xs text-red-700 mb-2">Errors: {extracted.validation.errors.join(' ')}</div>}
                {extracted.validation?.warnings?.length > 0 && <div className="text-xs text-amber-700 mb-2">Warnings: {extracted.validation.warnings.join(' ')}</div>}
                <pre className="whitespace-pre-wrap text-xs overflow-auto text-slate-700 max-h-48">{JSON.stringify(extracted, null, 2)}</pre>
              </div>
            )}
          </div>
        </Panel>

        <Panel title="Create Engineering Change Request" subtitle="Review extracted fields, complete missing details, and submit for analysis.">
          <form onSubmit={submit} className="space-y-3 text-sm">
            <div>
              <label className="label">Title</label>
              <input className="input" value={form.title} onChange={e=>setForm({...form,title:e.target.value})} required />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label">Old part number</label>
                <select className="input" value={form.old_part_number} onChange={e=>setForm({...form,old_part_number:e.target.value})}>
                  <option value="">Select part...</option>
                  {parts.map(p => <option key={p.id} value={p.part_number}>{p.part_number} — {p.name}</option>)}
                </select>
              </div>
              <div>
                <label className="label">New part number</label>
                <select className="input" value={form.new_part_number} onChange={e=>setForm({...form,new_part_number:e.target.value})}>
                  <option value="">Select part...</option>
                  {parts.map(p => <option key={p.id} value={p.part_number}>{p.part_number} — {p.name}</option>)}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label">Effective date</label>
                <input type="date" className="input" value={form.effective_date} onChange={e=>setForm({...form,effective_date:e.target.value})} />
              </div>
              <div>
                <label className="label">Requested by</label>
                <input className="input" value={form.requested_by} onChange={e=>setForm({...form,requested_by:e.target.value})} />
              </div>
            </div>
            <div>
              <label className="label">Reason</label>
              <input className="input" value={form.reason} onChange={e=>setForm({...form,reason:e.target.value})} placeholder="Quality, compliance, cost, supplier, etc." />
            </div>
            <div>
              <label className="label">Description</label>
              <textarea className="input min-h-[90px]" value={form.description} onChange={e=>setForm({...form,description:e.target.value})} />
            </div>
            <button type="submit" className="btn-secondary"><PlusCircle size={15} /> Create ECR</button>
          </form>
        </Panel>
      </div>

      <Panel title="Engineering Change Requests" subtitle="Search, filter, and open an ECR for BOM/impact/forecast/scenario analysis and decision.">
        <div className="flex flex-col md:flex-row gap-3 mb-4">
          <div className="relative flex-1">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input className="input pl-9" placeholder="Search ECR number, title, part..." value={q} onChange={e=>setQ(e.target.value)} />
          </div>
          <select className="input md:w-52" value={statusFilter} onChange={e=>setStatusFilter(e.target.value)}>
            <option value="all">All statuses</option>
            <option value="draft">Draft</option>
            <option value="analyzed">Analyzed</option>
            <option value="decided">Decided</option>
          </select>
        </div>
        {loading ? <LoadingBlock /> : (
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr>
                <th>ECR</th><th>Title</th><th>Old Part</th><th>New Part</th><th>Effective</th><th>Status</th><th></th>
              </tr></thead>
              <tbody>
                {filtered.map(e => (
                  <tr key={e.id} className="hover:bg-slate-50/70">
                    <td className="font-medium text-slate-900">{e.ecr_number}</td>
                    <td>{e.title}</td>
                    <td className="text-slate-600">{e.old_part_number || '—'}</td>
                    <td className="text-slate-600">{e.new_part_number || '—'}</td>
                    <td className="text-slate-600">{formatDate(e.effective_date)}</td>
                    <td><StatusBadge status={e.status} /></td>
                    <td><Link className="text-brand-600 hover:text-brand-800 text-sm font-medium inline-flex items-center gap-1" to={`/ecr/${e.id}`}>Analyze <ArrowRight size={14} /></Link></td>
                  </tr>
                ))}
                {filtered.length === 0 && <tr><td colSpan={7}><EmptyState title="No ECRs match" detail="Adjust filters or create a new change request." /></td></tr>}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  )
}