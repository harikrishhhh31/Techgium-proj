import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import noDataImage from '../assets/no-dataset-records-no-bg.png'
import { RoleHandoff } from './resource/RoleHandoff'
import { api } from '../api/client'
import type { WorkspaceRole } from '../api/client'
import { Icon, Loading } from './resource/ui'

type Detail = { id: string | number; title: string; meta?: string; to?: string }
type Metric = { label: string; value: number; items: Detail[] }
type Workspace = {
  title: string
  links: { to: string; label: string; icon: string }[]
  load: (signal: AbortSignal) => Promise<Metric[]>
}

const ecrLabel = (ecr: any) => `${ecr.ecr_number || `ECR-${ecr.id}`} — ${ecr.title || 'Untitled'}`

export const workspaces: Record<WorkspaceRole, Workspace> = {
  change_manager: {
    title: 'Dashboard',
    links: [
      { to: '/change-control', label: 'New ECR', icon: 'plus' },
      { to: '/my-ecrs', label: 'My ECRs', icon: 'file' },
      { to: '/feedback-decisions', label: 'Feedback & Decisions', icon: 'feedback' },
    ],
    async load(signal) {
      const ecrs = await api.get<any[]>('/ecrs', signal)
      const norm = (s: string) => (s || '').toLowerCase()
      const bucket = (label: string, match: (s: string) => boolean): Metric => {
        const items = ecrs.filter(ecr => match(norm(ecr.status)))
        return { label, value: items.length, items: items.map((ecr: any) => ({ id: ecr.id, title: ecrLabel(ecr), meta: ecr.status, to: `/ecr/${ecr.id}` })) }
      }
      return [
        bucket('Draft', s => s === 'draft'),
        bucket('With resource', s => ['submitted', 'with resource', 'with_resource'].includes(s)),
        bucket('With planner', s => ['under_review', 'with planner', 'with_planner', 'held'].includes(s)),
      ]
    },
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
      {role === 'change_manager' && links}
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
      {role !== 'change_manager' && links}
    </section>
  )
}
