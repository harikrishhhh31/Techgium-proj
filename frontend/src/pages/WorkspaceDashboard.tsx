import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import noDataImage from '../assets/no-dataset-records-no-bg.png'
import noEcrQueueImage from '../assets/no-ecr-queue.webp'
import { RoleHandoff } from './resource/RoleHandoff'
import { api } from '../api/client'
import type { WorkspaceRole } from '../api/client'
import { Badge, Field, Icon, Loading, Panel, Table, date, dateBounds, human, input, linkStyle, number } from './resource/ui'
import type { Column } from './resource/ui'

type ReviewReport = {
  ecr_id: number
  revision: number
  impact_summary: Record<string, any> | null
  planner_decision: Record<string, any> | null
}
type EcrRow = {
  id: number
  ecr_number: string
  title: string
  old_part_number: string
  new_part_number: string
  priority: string
  effective_date: string
  status: string
  report?: ReviewReport | null
}
type Detail = { id: string | number; title: string; meta?: string; to?: string; report?: ReviewReport | null; status?: string }
type Metric = { label: string; value: number; items: Detail[] }
type Workspace = {
  title: string
  links: { to: string; label: string; icon: string }[]
  load: (signal: AbortSignal) => Promise<Metric[]>
}

const ecrLabel = (ecr: any) => `${ecr.ecr_number || `ECR-${ecr.id}`} — ${ecr.title || 'Untitled'}`
const decisionStatuses = ['under_review', 'with planner', 'with_planner', 'held', 'returned', 'approved', 'approved_with_conditions', 'approved with conditions', 'rejected']
const resourceStatuses = ['submitted', 'with resource', 'with_resource']

type EcmStage = 'draft' | 'with-resource' | 'decisions'
const ecmStages: { key: EcmStage; label: string; match: (s: string) => boolean }[] = [
  { key: 'draft', label: 'Draft', match: s => s === 'draft' },
  { key: 'with-resource', label: 'With resource', match: s => resourceStatuses.includes(s) },
  { key: 'decisions', label: 'Planner decisions', match: s => decisionStatuses.includes(s) },
]

function ChangeManagerDashboard() {
  const [rows, setRows] = useState<EcrRow[] | null>(null)
  const [stage, setStage] = useState<EcmStage>('draft')
  const [unavailable, setUnavailable] = useState(false)
  const [query, setQuery] = useState('')
  const [priority, setPriority] = useState('')
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    setRows(null); setUnavailable(false)
    api.get<any[]>('/ecrs', controller.signal).then(async ecrs => {
      if (controller.signal.aborted) return
      const norm = (s: string) => (s || '').toLowerCase()
      const decisionEcrs = ecrs.filter(ecr => decisionStatuses.includes(norm(ecr.status)))
      const reports = new Map<number, ReviewReport | null>()
      await Promise.all(decisionEcrs.map(async ecr => {
        try {
          const r = await api.get<ReviewReport>(`/change-control/ecrs/${ecr.id}/review`, controller.signal)
          reports.set(ecr.id, r)
        } catch {
          reports.set(ecr.id, null)
        }
      }))
      if (controller.signal.aborted) return
      setRows(ecrs.map((ecr: any) => ({
        id: ecr.id,
        ecr_number: ecr.ecr_number || `ECR-${ecr.id}`,
        title: ecr.title || 'Untitled',
        old_part_number: ecr.old_part_number || '—',
        new_part_number: ecr.new_part_number || '—',
        priority: ecr.priority || 'Medium',
        effective_date: ecr.effective_date || ecr.proposed_effective_date || '',
        status: norm(ecr.status),
        report: reports.get(ecr.id) ?? null,
      })))
    }, () => {
      if (!controller.signal.aborted) setUnavailable(true)
    })
    return () => controller.abort()
  }, [])

  if (unavailable) return <p role="alert" className="text-sm text-slate-600">Workspace figures are unavailable.</p>
  if (rows === null) return <Loading label="Loading workspace figures" />

  const norm = (s: string) => (s || '').toLowerCase()
  const activeStage = ecmStages.find(s => s.key === stage)!
  const baseRows = rows.filter(r => activeStage.match(norm(r.status)))
  const bounds = dateBounds(baseRows.map(r => r.effective_date).filter(Boolean))
  const q = query.trim().toLowerCase()
  const filtered = baseRows.filter(item =>
    (!q || [item.ecr_number, item.title, item.old_part_number, item.new_part_number].some(v => v.toLowerCase().includes(q)))
    && (!priority || item.priority === priority)
    && (!start || !item.effective_date || item.effective_date >= start)
    && (!end || !item.effective_date || item.effective_date <= end)
  )
  const hasActiveFilters = Boolean(q || priority || start || end)
  const showFilters = baseRows.length > 0 || hasActiveFilters

  const reportSummaryText = (item: EcrRow) => {
    const summary = item.report?.impact_summary
    if (!summary) return '—'
    if (typeof summary === 'string') return summary
    return summary.summary || summary.recommendation || JSON.stringify(summary)
  }

  const decisionText = (item: EcrRow) => {
    const decision = item.report?.planner_decision
    if (!decision) return human(item.status)
    const label = String(decision.decision || decision.status || item.status || 'Recorded').replace(/_/g, ' ')
    return decision.reason ? `${label} — ${decision.reason}` : label
  }

  const columns: Column<EcrRow>[] = [
    { id: 'id', label: 'ECR ID', value: x => x.ecr_number, render: x => <Link className={linkStyle} to={`/ecr/${x.id}`}>{x.ecr_number}</Link> },
    { id: 'title', label: 'Change title', value: x => x.title, render: x => <Link className={'block min-w-44 ' + linkStyle} to={`/ecr/${x.id}`}>{x.title}</Link> },
    { id: 'old', label: 'Old part', value: x => x.old_part_number },
    { id: 'new', label: 'New part', value: x => x.new_part_number },
    { id: 'priority', label: 'Priority', value: x => x.priority, render: x => <Badge value={x.priority} /> },
    { id: 'effective', label: 'Proposed effectivity', value: x => x.effective_date, render: x => x.effective_date ? date(x.effective_date) : '—' },
  ]

  if (stage === 'decisions') {
    columns.push(
      { id: 'decision', label: 'Decision', fixed: true, value: decisionText, render: x => <Badge value={decisionText(x)} /> },
      { id: 'summary', label: 'Result summary report', value: reportSummaryText, render: x => (
        <div className="max-w-xs text-xs text-slate-700">
          <div>{reportSummaryText(x)}</div>
          {x.report?.planner_decision?.conditions && (
            <div className="mt-1 text-slate-500">
              <span className="font-semibold">Conditions: </span>
              {Array.isArray(x.report.planner_decision.conditions)
                ? x.report.planner_decision.conditions.join('; ')
                : String(x.report.planner_decision.conditions)}
            </div>
          )}
        </div>
      ) },
    )
  }

  columns.push({
    id: 'action', label: 'Next step', fixed: true, value: x => `/ecr/${x.id}`, render: x => {
      if (stage === 'decisions' && norm(x.status) === 'returned') {
        return <Link className={linkStyle + ' whitespace-nowrap'} to="/change-control">Fix and resubmit →</Link>
      }
      if (stage === 'draft') {
        return <Link className={linkStyle + ' whitespace-nowrap'} to="/my-ecrs">Manage draft →</Link>
      }
      return <Link className={linkStyle + ' whitespace-nowrap'} to={`/ecr/${x.id}`}>View ECR →</Link>
    },
  })

  return (
    <div className="space-y-4">
      <nav aria-label="ECM stages" className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {ecmStages.map(item => {
          const active = item.key === stage
          const count = rows.filter(r => item.match(norm(r.status))).length
          return (
            <button key={item.key} type="button" onClick={() => setStage(item.key)} aria-pressed={active}
              className={'rounded-lg border px-4 py-3 text-left transition-colors focus-visible:ring-2 focus-visible:ring-brand-500 ' +
                (active ? 'border-brand-900 bg-brand-900 text-white' : 'border-slate-200 bg-white text-slate-800 hover:border-brand-500')}>
              <span className="block text-sm">{item.label}</span>
              <strong className="text-xl tabular-nums">{number(count)}</strong>
            </button>
          )
        })}
      </nav>
      <Panel>
        {showFilters && (
          <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Field label="Search ECRs">
              <input className={input} value={query} onChange={e => setQuery(e.target.value)} placeholder="ID, title, or part number" />
            </Field>
            <Field label="Priority">
              <select className={input} value={priority} onChange={e => setPriority(e.target.value)}>
                <option value="">All priorities</option>
                {[...new Set(baseRows.map(item => item.priority))].sort().map(value => (
                  <option key={value} value={value}>{human(value)}</option>
                ))}
              </select>
            </Field>
            <Field label="Effective from">
              <input className={input} type="date" value={start || bounds.first} onChange={e => setStart(e.target.value)} />
            </Field>
            <Field label="Effective to">
              <input className={input} type="date" min={start || undefined} value={end || bounds.last} onChange={e => setEnd(e.target.value)} />
            </Field>
          </div>
        )}
        <div className="mb-2 flex items-center justify-between gap-2">
          <h2 className="font-semibold">{filtered.length} {filtered.length === 1 ? 'request' : 'requests'}{hasActiveFilters ? ' matching filters' : ''}</h2>
          {hasActiveFilters && (
            <button type="button" className={linkStyle} onClick={() => { setQuery(''); setPriority(''); setStart(''); setEnd('') }}>Clear all filters</button>
          )}
        </div>
        <Table
          rows={filtered}
          columns={columns}
          getKey={item => item.id}
          exportName={filtered.length ? `ecm-${stage}.csv` : undefined}
          settings={filtered.length > 0}
          empty={
            <figure className="space-y-4 text-center">
              <img src={noEcrQueueImage} alt="" className="mx-auto h-auto w-full max-w-lg" />
              <figcaption className="text-sm text-slate-600">
                {hasActiveFilters ? 'No requests match your filters. Clear the filters or try another part number.' : `No ${activeStage.label.toLowerCase()} records.`}
              </figcaption>
            </figure>
          }
        />
      </Panel>
    </div>
  )
}

export const workspaces: Record<WorkspaceRole, Workspace> = {
  change_manager: {
    title: 'Dashboard',
    links: [],
    async load() { return [] },
  },
  planner: {
    title: 'Planner Workspace',
    links: [
      { to: '/decisions', label: 'Decision Log', icon: 'history' },
      { to: '/material-planning', label: 'Material Planning', icon: 'data' },
    ],
    async load(signal) {
      const inbox = await api.get<any[]>('/planner/inbox', signal)
      const item = (ecr: any): Detail => ({ id: ecr.id, title: ecrLabel(ecr), meta: ecr.status })
      const high = inbox.filter((ecr: any) => (ecr.active_conflicts || []).some((c: any) => ['high', 'critical'].includes(c.severity)))
      const review = inbox.filter((ecr: any) => ecr.status === 'under_review')
      return [
        { label: 'ECRs in the inbox', value: inbox.length, items: inbox.map(item) },
        { label: 'Under review', value: review.length, items: review.map(item) },
        { label: 'With high or critical conflicts', value: high.length, items: high.map(item) },
      ]
    },
  },
  resource_manager: {
    title: 'Resource Planning',
    links: [
      { to: '/resource-planning', label: 'Resource Planning', icon: 'factory' },
      { to: '/material-planning', label: 'Material Planning', icon: 'data' },
    ],
    async load(signal) {
      const [orders, suppliers] = await Promise.all([
        api.get<any[]>('/resource-planning/open-purchase-orders', signal),
        api.get<any[]>('/resource-planning/supplier-lead-times', signal),
      ])
      const lines = orders.flatMap((order: any) => (order.schedule_lines || []).map((line: any, i: number) => ({
        id: `${order.po_number}-${i}`, title: `${order.po_number} / line ${line.schedule_line ?? i + 1}`, meta: order.supplier_code,
      })))
      return [
        { label: 'Open purchase orders', value: orders.length, items: orders.map((o: any) => ({ id: o.po_number, title: o.po_number, meta: o.supplier_code })) },
        { label: 'Open schedule lines', value: lines.length, items: lines },
        { label: 'Suppliers with lead-time data', value: suppliers.length, items: suppliers.map((s: any) => ({ id: s.supplier_code || s.id || s.name, title: s.supplier_code || s.name || 'Supplier', meta: s.name && s.supplier_code ? s.name : undefined })) },
      ]
    },
  },
}

export default function WorkspaceDashboard({ role }: { role: WorkspaceRole }) {
  if (role === 'change_manager') return <ChangeManagerDashboard />

  const workspace = workspaces[role]
  const [metrics, setMetrics] = useState<Metric[] | null>(null)
  const [selected, setSelected] = useState<Metric | null>(null)
  const [unavailable, setUnavailable] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    setMetrics(null); setSelected(null); setUnavailable(false)
    workspace.load(controller.signal).then(
      value => { if (!controller.signal.aborted) { setMetrics(value); setSelected(value[0] ?? null) } },
      () => { if (!controller.signal.aborted) setUnavailable(true) },
    )
    return () => controller.abort()
  }, [workspace])

  const links = (
    <div className="flex flex-wrap gap-3">
      {workspace.links.map(link => (
        <Link key={link.to} to={link.to} className="inline-flex items-center gap-2 rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700">
          <Icon name={link.icon} className="h-4 w-4" />
          {link.label}
        </Link>
      ))}
    </div>
  )

  return (
    <section className="space-y-4" aria-labelledby="workspace-title">
      <h2 id="workspace-title" className="text-lg font-semibold">{workspace.title}</h2>
      {role === 'planner' && <RoleHandoff engineering={false} />}
      {unavailable && <p role="alert" className="text-sm text-slate-600">Workspace figures are unavailable.</p>}
      {metrics === null && !unavailable && <Loading label="Loading workspace figures" />}
      {metrics && (
        <dl className="grid gap-4 sm:grid-cols-3">
          {metrics.map(metric => {
            const active = selected?.label === metric.label
            return <button type="button" key={metric.label} onClick={() => setSelected(metric)}
              className={`rounded-lg border bg-white p-4 text-left transition-colors ${active ? 'border-brand-500 ring-1 ring-brand-500' : 'border-slate-200 hover:border-slate-300'}`}
              aria-pressed={active}>
              <dt className="text-sm text-slate-600">{metric.label}</dt>
              <dd className="mt-2 text-2xl font-semibold tabular-nums">{metric.value}</dd>
            </button>
          })}
        </dl>
      )}
      {metrics && selected && (
        <div className="rounded-lg border border-slate-200 bg-white">
          <div className="border-b px-4 py-3">
            <h3 className="text-sm font-semibold">{selected.label}</h3>
            <p className="text-xs text-slate-500">{selected.value} item{selected.value === 1 ? '' : 's'}</p>
          </div>
          {selected.items.length === 0
            ? <div className="flex flex-col items-center gap-3 px-4 py-8 text-center text-sm text-slate-600">
                <img src={noDataImage} alt="" className="max-h-48 w-auto max-w-full" />
                <p>No {selected.label.toLowerCase()} records.</p>
              </div>
            : <ul className="divide-y">
                {selected.items.map(item => (
                  <li key={item.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                    <div className="min-w-0">
                      {item.to ? <Link to={item.to} className="font-medium text-brand-700 hover:underline">{item.title}</Link>
                        : <span className="font-medium text-slate-800">{item.title}</span>}
                      {item.meta && <div className="text-xs text-slate-500">{item.meta}</div>}
                    </div>
                    {item.to && <Link to={item.to} className="shrink-0 text-xs text-brand-700 hover:underline">Open</Link>}
                  </li>
                ))}
              </ul>}
        </div>
      )}
      {links}
    </section>
  )
}
