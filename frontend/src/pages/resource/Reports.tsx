import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { errorMessage, reportFields, reportNotes, resource } from '../../api/resource'
import type { Assessment, Ecr, Overview, Report, ReportField, ReportInput, WorkItem } from '../../api/resource'
import { Badge, DetailGrid, Dialog, Empty, ErrorBox, Field, Panel, Table, button, date, ecrHref, human, input, number, primary } from './ui'
import type { Column } from './ui'
import { AssessmentEvidence, assessmentTabs, finance } from './AssessmentEvidence'
import type { AssessmentTab } from './AssessmentEvidence'

export function ReportList({ overview, status }: { overview: Overview; status: 'all' | 'draft' | 'submitted' }) {
  const [search, setSearch] = useState('')
  const [priority, setPriority] = useState('')
  const [risk, setRisk] = useState('')
  const [filterStatus, setFilterStatus] = useState('')
  const severity = { low: 1, medium: 2, high: 3, critical: 4 }
  const all = overview.reports.flatMap(report => {
    const ecr = report.ecr_overview ?? overview.items.find(item => item.id === report.ecr_id)
    const part = (id: number) => overview.parts.find(part => part.id === id)?.part_number ?? '—'
    return ecr ? [{ ...ecr, revision: report.revision, report, oldPart: part(ecr.old_part_id), newPart: part(ecr.new_part_id) }] : []
  })
  const rows = all.filter(item =>
    (status === 'all' ? !filterStatus || item.report.status === filterStatus : item.report.status === status) &&
    (!priority || item.priority === priority) && (!risk || item.report.risk_level === risk) &&
    `ECR-${item.id} ${item.title} ${item.oldPart} ${item.newPart}`.toLowerCase().includes(search.trim().toLowerCase()))
  const columns: Column<(typeof rows)[number]>[] = [
    { id: 'ecr', label: 'ECR ID', value: x => x.id, render: x => `ECR-${x.id}` },
    { id: 'title', label: 'ECR title', value: x => x.title },
    { id: 'revision', label: 'Revision', value: x => x.revision, numeric: true },
    { id: 'old', label: 'Old part', value: x => x.oldPart },
    { id: 'new', label: 'New part', value: x => x.newPart },
    { id: 'priority', label: 'Priority', value: x => x.priority, render: x => <Badge value={x.priority} /> },
    { id: 'risk', label: 'Overall risk', value: x => severity[x.report.risk_level as keyof typeof severity] ?? 0,
      render: x => x.report.risk_level ? <Badge value={x.report.risk_level} /> : 'Unassessed' },
    { id: 'effectivity', label: 'Proposed effective date', value: x => x.proposed_effective_date, render: x => date(x.proposed_effective_date) },
    { id: 'status', label: 'Status', value: x => x.report.status, render: x => <Badge value={x.report.status} /> },
    { id: 'author', label: 'Prepared by', value: x => x.report.updated_by },
    { id: 'updated', label: 'Last updated', value: x => x.report.updated_at, render: x => date(x.report.updated_at, true) },
    { id: 'open', label: 'Action', fixed: true, value: x => x.id, render: x =>
      <Link className="font-medium text-brand-700 hover:underline" to={ecrHref(x.id, 'report') + '?revision=' + x.revision}>
        {x.report.status === 'draft' && overview.items.find(item => item.id === x.id)?.revision === x.revision ? 'Continue draft' : 'View report'}
      </Link> },
  ]
  const options = (values: string[]) => <><option value="">All</option>{values.map(value => <option key={value} value={value}>{human(value)}</option>)}</>
  const summary: [string, number][] = [
    ['Total reports', overview.reports.length], ['Draft reports', overview.reports.filter(x => x.status === 'draft').length],
    ['Submitted reports', overview.reports.filter(x => x.status === 'submitted').length],
    ['High-risk reports', overview.reports.filter(x => x.risk_level === 'high' || x.risk_level === 'critical').length],
  ]
  return <div className="space-y-4">
    <div className="grid gap-3 sm:grid-cols-4">{summary.map(([label, value]) => <Panel key={label} title={label}>
      <strong className="text-xl">{number(value)}</strong>
    </Panel>)}</div>
    <Panel><div className="mb-4 grid gap-3 sm:grid-cols-4">
      <Field label="Search reports"><input className={input} value={search} placeholder="ECR ID, title, or part number" onChange={ev => setSearch(ev.target.value)} /></Field>
      {status === 'all' && <Field label="Status"><select className={input} value={filterStatus} onChange={ev => setFilterStatus(ev.target.value)}>{options(['draft', 'submitted'])}</select></Field>}
      <Field label="Priority"><select className={input} value={priority} onChange={ev => setPriority(ev.target.value)}>{options([...new Set(all.map(row => row.priority))])}</select></Field>
      <Field label="Risk"><select className={input} value={risk} onChange={ev => setRisk(ev.target.value)}>{options(Object.keys(severity))}</select></Field>
    </div>
    <Table rows={rows} columns={columns} getKey={x => `${x.id}-${x.revision}`} empty="No Resource reports match these filters." />
    </Panel>
  </div>
}

const fieldLabels = { ...reportFields, ...reportNotes, risk_level: 'Risk severity' }
type Key = keyof typeof fieldLabels
const keys = Object.keys(fieldLabels) as Key[]
const required: ReportField[] = ['stock_exposure', 'shortage_risk', 'lead_time_check', 'summary']

export function HistoricalReport({ id, revision }: { id: number; revision: number }) {
  const [data, setData] = useState<{ evidence: Assessment; report: Report } | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    const abort = new AbortController()
    Promise.all([resource.assessment(id, revision, abort.signal), resource.report(id, revision, abort.signal)])
      .then(([evidence, report]) => { if (!abort.signal.aborted) setData({ evidence, report }) },
        failure => { if (!abort.signal.aborted) setError(errorMessage(failure)) })
    return () => abort.abort()
  }, [id, revision])
  if (error) return <ErrorBox text={error} />
  if (!data) return <Empty>Loading the report for revision {revision}…</Empty>
  const item = { ...data.evidence.ecr, report: data.report }
  return <ReportEditor item={item} subject="" demo={false} historical initialEvidence={data.evidence} onSaved={() => {}} />
}

function readDraft(item: Ecr & { report: Report | null }, storageKey: string): Record<Key, string> {
  const report = item.report
  let recovered: Partial<Record<Key, string>> = {}
  try {
    recovered = report?.status === 'submitted' ? {} : JSON.parse(sessionStorage.getItem(storageKey) ?? '{}')
  } catch { /* The stored draft is optional. */ }
  return Object.fromEntries(keys.map(key => [key, recovered[key] ?? report?.[key] ?? ''])) as Record<Key, string>
}

const sectionFields: Record<AssessmentTab, Key[]> = {
  Overview: ['risk_level'], 'BOM Impact': ['bom_observations'], 'Stock Exposure': ['stock_exposure'],
  'Purchase Orders': ['po_observations', 'po_cancellation_notes', 'po_deferral_notes'],
  'Demand & Shortage': ['demand_observations', 'shortage_risk', 'mitigation'],
  'Supplier & Lead Time': ['lead_time_check', 'delivery_observations', 'expedite_requirements', 'supplier_feedback', 'alternate_suppliers', 'supplier_commitments'],
  'Constraint Conflicts': ['constraint_observations'], 'Cost Impact': ['material_cost_notes', 'cost_questions'],
  'Stock Disposal': ['existing_stock_use', 'alternative_uses', 'rework_options', 'supplier_returns', 'disposal_requirements', 'stock_dumping_questions'],
  Summary: ['summary', 'identified_risks', 'operational_actions', 'recommendations', 'additional_remarks'],
}

export function ReportEditor({ item, subject, demo, historical = false, initialEvidence, onSaved }: {
  item: Ecr & { report: Report | null }; subject: string; demo: boolean; historical?: boolean; initialEvidence?: Assessment;
  onSaved: (report: Report) => void
}) {
  const [searchParams, setSearchParams] = useSearchParams()
  const key = `ecm:report:${subject}:${item.id}:${item.revision}:${item.report?.updated_at ?? 'new'}`
  const [values, setValues] = useState(() => readDraft(item, key))
  const [dirty, setDirty] = useState(() => {
    try { return item.report?.status !== 'submitted' && !!sessionStorage.getItem(key) } catch { return false }
  })
  const [busy, setBusy] = useState(false)
  const [dialog, setDialog] = useState<'preview' | 'submit' | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState<{ tone: 'success' | 'warning' | 'error'; text: string } | null>(null)
  const readOnly = item.report?.status === 'submitted' || item.status === 'returned' || demo || historical
  const [tab, setTab] = useState<AssessmentTab>('Overview')
  const [evidence, setEvidence] = useState<Assessment | null>(initialEvidence ?? null)
  const [evidenceError, setEvidenceError] = useState('')
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    const preview = searchParams.get('preview') === '1'
    const submit = searchParams.get('submit') === '1'
    if (!preview && !submit) return
    if (preview) setDialog('preview')
    if (submit && !busy && !readOnly) {
      const missing = required.filter(field => !values[field].trim())
      if (missing.length) {
        setNotice({ tone: 'warning', text: 'Complete these sections before submission: ' + missing.map(field => fieldLabels[field]).join(', ') + '.' })
      } else if (!evidence) {
        // evidence still loading; keep param handled below and let user click submit when ready
        setNotice({ tone: 'warning', text: 'Loading report evidence. Try Submit to Planner again in a moment.' })
      } else if (!evidence.analysis) {
        setNotice({ tone: 'warning', text: 'Run impact analysis for this revision before submitting.' })
      } else {
        setDialog('submit')
      }
    }
    const next = new URLSearchParams(searchParams)
    next.delete('preview')
    next.delete('submit')
    setSearchParams(next, { replace: true })
  }, [searchParams, setSearchParams, busy, readOnly, evidence, values])
  useEffect(() => {
    if (demo || initialEvidence) return
    const abort = new AbortController()
    setEvidenceError('')
    resource.assessment(item.id, item.revision, abort.signal).then(value => {
      if (!abort.signal.aborted) setEvidence(value)
    }, failure => { if (!abort.signal.aborted) setEvidenceError(errorMessage(failure)) })
    return () => abort.abort()
  }, [demo, initialEvidence, item.id, item.revision, item.report?.status, retry])

  useEffect(() => {
    if (!dirty || readOnly) return
    const listener = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', listener)
    return () => window.removeEventListener('beforeunload', listener)
  }, [dirty, readOnly])

  function edit(field: Key, next: string) {
    const changed = { ...values, [field]: next }
    setValues(changed); setDirty(true); setNotice(null)
    try { sessionStorage.setItem(key, JSON.stringify(changed)) } catch { /* Saving on the server stays available. */ }
  }
  function askSubmit() {
    const missing = required.filter(field => !values[field].trim())
    if (missing.length) {
      setNotice({ tone: 'warning', text: 'Complete these sections before submission: ' + missing.map(field => fieldLabels[field]).join(', ') + '.' })
      return
    }
    if (!evidence?.analysis) {
      setNotice({ tone: 'warning', text: 'Run impact analysis for this revision before submitting.' })
      return
    }
    setError(''); setNotice(null); setDialog('submit')
  }
  async function persist(submit: boolean) {
    if (busy || readOnly) return
    setBusy(true); setError(''); setNotice(null)
    try {
      const payload = Object.fromEntries(keys.map(field => [field, values[field].trim() || null])) as ReportInput
      let saved = item.report
      if (!saved || dirty || !submit) {
        saved = await resource.saveReport(item, payload, item.report?.version ?? 0)
        try { sessionStorage.removeItem(key) } catch { /* The server save is authoritative. */ }
        setDirty(false); onSaved(saved)
      }
      if (submit) {
        const sent = await resource.submitReport(item, saved?.version, evidence?.analysis?.run_id)
        onSaved(sent); setNotice({ tone: 'success', text: 'Report submitted to Planner.' })
      } else {
        setNotice({ tone: 'success', text: 'Draft saved.' })
      }
      setDialog(null)
    } catch (failure) {
      setDialog(null); setNotice({ tone: 'error', text: errorMessage(failure) })
    } finally { setBusy(false) }
  }
  const note = (field: Key) => <Field key={field} label={fieldLabels[field] + (required.includes(field as ReportField) ? ' *' : '')}>
    {field === 'risk_level' ? <select className={input} value={values[field]} disabled={readOnly || busy}
        onChange={event => edit(field, event.target.value)}>
      <option value="">Unassessed</option>{['low', 'medium', 'high', 'critical'].map(level => <option key={level} value={level}>{human(level)}</option>)}
    </select> : <textarea className={input} value={values[field]} maxLength={10000} rows={3} readOnly={readOnly || busy}
      placeholder={readOnly ? '—' : 'Enter observations'} onChange={event => edit(field, event.target.value)} />}
  </Field>
  const noticeStyle = notice?.tone === 'success' ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
    : notice?.tone === 'warning' ? 'border-amber-200 bg-amber-50 text-amber-900'
    : 'border-red-200 bg-red-50 text-red-900'
  return <div className="flex min-h-[calc(100dvh-10rem)] flex-col gap-4">
    {notice && <p role="status" className={`rounded-md border p-3 text-sm ${noticeStyle}`}>{notice.text}</p>}
    {error && <ErrorBox text={error} />}
    {evidenceError && <ErrorBox text={evidenceError} retry={() => setRetry(value => value + 1)} />}
    <Panel title={`ECR-${item.id} · ${item.title}`} action={<Badge value={item.report?.status ?? 'Draft'} />}>
      <DetailGrid pairs={[
        ['Part transition', evidence?.parts.map(part => part?.part_number ?? 'Unavailable').join(' → ')],
        ['Revision', item.revision], ['Priority', item.priority], ['Proposed effective date', date(item.proposed_effective_date)],
        ['Report owner', item.report?.updated_by], ['Last modified', date(item.report?.updated_at, true)],
        ['Overall risk', values.risk_level ? human(values.risk_level) : 'Unassessed'],
      ]} />
    </Panel>
    {values.summary && <Panel title="Assessment finding"><p>{values.summary}</p></Panel>}
    {!!evidence?.analysis?.scenarios.length && !readOnly && <details className="rounded-md bg-white p-3">
      <summary className="cursor-pointer font-medium">Compare planning options</summary>
      <p className="my-2">These projections use analysis run {evidence.analysis.run_id}. Selecting an option updates the draft recommendation.</p>
      <ul className="divide-y">{evidence.analysis.scenarios.map(option => <li key={option.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
        <div><strong>{option.label}</strong><p>Projected shortage {option.shortage_quantity} units · Action cost {option.action_cost ?? 'awaiting estimate'}</p></div>
        <button type="button" className={button} disabled={busy || !option.eligible}
          onClick={() => edit('recommendations', `${option.label} (${option.id}). Projected shortage: ${option.shortage_quantity} units. Based on analysis run ${evidence.analysis?.run_id}.`)}>
          {option.eligible ? 'Use recommendation' : 'Unavailable'}</button>
      </li>)}</ul>
      {values.recommendations && <p role="status" className="mt-2">{values.recommendations}</p>}
    </details>}
    <details className="rounded-md bg-white p-3"><summary className="cursor-pointer font-medium">Explore assessment evidence</summary>
      <nav aria-label="Assessment sections" className="flex flex-wrap items-center gap-1 rounded border bg-white p-1">
        <div className="flex min-w-0 flex-1 gap-1 overflow-x-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
          {assessmentTabs.map(label => <button className={`${button} shrink-0 ${label === tab ? 'bg-brand-100 text-brand-700' : ''}`}
            key={label} type="button" aria-current={label === tab ? 'true' : undefined} onClick={() => setTab(label)}>{label}</button>)}
        </div>
      </nav>
    </details>
    <section className="flex min-h-0 flex-1 flex-col rounded-lg border border-slate-200 bg-white">
      <div className="border-b border-slate-200 px-4 py-3">
        <h2 className="text-lg font-semibold">{tab}</h2>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-4 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
        <div className="space-y-4">
          {evidence ? <AssessmentEvidence key={tab} evidence={evidence} tab={tab} /> :
            <Empty>{evidenceError || demo ? 'Planning evidence unavailable.' : 'Loading planning evidence…'}</Empty>}
          <details><summary className="cursor-pointer">{readOnly ? 'Read assessment notes' : 'Review or edit assessment notes'}</summary>
            <div className="grid gap-3 lg:grid-cols-2">{sectionFields[tab].map(note)}</div></details>
        </div>
      </div>
    </section>
    {!readOnly && <div className="flex flex-wrap justify-end gap-2 rounded-lg border bg-white p-3">
      <button type="button" className={`${button} shrink-0`} disabled={busy} onClick={() => void persist(false)}>Save draft</button>
      <button type="button" className={`${primary} shrink-0`} disabled={busy || !evidence?.analysis} title={!evidence?.analysis ? 'Run impact analysis first' : undefined} onClick={askSubmit}>Submit to Planner</button>
    </div>}
    {dialog === 'preview' && <Dialog title={`Resource report · ECR-${item.id}`} close={() => setDialog(null)}>
      <p className="mb-3 text-sm font-medium">{item.title} · Revision {item.revision}</p>
      <div className="space-y-4">{assessmentTabs.map(label => <Panel key={label} title={label}>
        {evidence && <AssessmentEvidence evidence={evidence} tab={label} interactive={false} />}
        <div className="mt-3"><DetailGrid pairs={sectionFields[label].map(field =>
          [fieldLabels[field], values[field] || (field === 'cost_questions' || field === 'stock_dumping_questions' ? finance : '—')])} /></div>
      </Panel>)}</div>
    </Dialog>}
    {dialog === 'submit' && <Dialog title="Submit Resource report" close={() => { if (!busy) setDialog(null) }}>
      <p className="mb-4 text-sm">Submit revision {item.revision} of ECR-{item.id} to the Planner? The submitted report will be read-only.</p>
      <button className={primary} disabled={busy} onClick={() => void persist(true)}>{busy ? 'Submitting…' : 'Confirm submission'}</button>
    </Dialog>}
  </div>
}
