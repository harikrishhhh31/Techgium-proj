import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { RoleHandoff } from './resource/RoleHandoff'
import { api } from '../api/client'
import type { WorkspaceRole } from '../api/client'

type Metric = { label: string; value: number }
type Workspace = {
  title: string
  links: { to: string; label: string }[]
  load: (signal: AbortSignal) => Promise<Metric[]>
}

export const workspaces: Record<WorkspaceRole, Workspace> = {
  change_manager: {
    title: 'Change Management',
    links: [
      { to: '/change-control', label: 'Change Control' },
      { to: '/decisions', label: 'Decision Log' },
    ],
    async load(signal) {
      const ecrs = await api.get<{ status: string }[]>('/ecrs', signal)
      const norm = (s: string) => (s || '').toLowerCase()
      return [
        { label: 'Draft requests', value: ecrs.filter(ecr => norm(ecr.status) === 'draft').length },
        { label: 'Submitted or in review', value: ecrs.filter(ecr => ['submitted', 'under_review', 'held', 'analyzing', 'analysing'].includes(norm(ecr.status))).length },
        { label: 'Returned requests', value: ecrs.filter(ecr => ['returned', 'approved', 'approved_with_conditions', 'rejected'].includes(norm(ecr.status))).length },
      ]
    },
  },
  planner: {
    title: 'Planner Workspace',
    links: [
      { to: '/decisions', label: 'Decision Log' },
      { to: '/material-planning', label: 'Material Planning' },
    ],
    async load(signal) {
      const inbox = await api.get<{ status: string; active_conflicts: { severity: string }[] }[]>('/planner/inbox', signal)
      return [
        { label: 'ECRs in the inbox', value: inbox.length },
        { label: 'Under review', value: inbox.filter(ecr => ecr.status === 'under_review').length },
        { label: 'With high or critical conflicts', value: inbox.filter(ecr =>
          ecr.active_conflicts.some(conflict => ['high', 'critical'].includes(conflict.severity)),
        ).length },
      ]
    },
  },
  resource_manager: {
    title: 'Resource Planning',
    links: [
      { to: '/resource-planning', label: 'Resource Planning' },
      { to: '/material-planning', label: 'Material Planning' },
    ],
    async load(signal) {
      const [orders, suppliers] = await Promise.all([
        api.get<{ schedule_lines: unknown[] }[]>('/resource-planning/open-purchase-orders', signal),
        api.get<unknown[]>('/resource-planning/supplier-lead-times', signal),
      ])
      return [
        { label: 'Open purchase orders', value: orders.length },
        { label: 'Open schedule lines', value: orders.reduce((total, order) => total + order.schedule_lines.length, 0) },
        { label: 'Suppliers with lead-time data', value: suppliers.length },
      ]
    },
  },
}

export default function WorkspaceDashboard({ role }: { role: WorkspaceRole }) {
  const workspace = workspaces[role]
  const [metrics, setMetrics] = useState<Metric[] | null>(null)
  const [unavailable, setUnavailable] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    workspace.load(controller.signal).then(
      value => { if (!controller.signal.aborted) setMetrics(value) },
      () => { if (!controller.signal.aborted) setUnavailable(true) },
    )
    return () => controller.abort()
  }, [workspace])

  return (
    <section className="space-y-5" aria-labelledby="workspace-title">
      <h2 id="workspace-title" className="text-xl font-semibold">{workspace.title}</h2>
      {role !== 'resource_manager' && <RoleHandoff engineering={role === 'change_manager'} />}
      {unavailable && <p role="alert" className="text-sm text-slate-600">Workspace figures are unavailable.</p>}
      {metrics === null && !unavailable && <p role="status" className="text-sm text-slate-600">Loading workspace figures…</p>}
      {metrics && (
        <dl className="grid gap-4 sm:grid-cols-3">
          {metrics.map(({ label, value }) => (
            <div key={label} className="rounded-md border border-slate-200 bg-white p-4">
              <dt className="text-sm text-slate-600">{label}</dt>
              <dd className="mt-2 text-2xl font-semibold tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      <div className="flex flex-wrap gap-3">
        {workspace.links.map(link => (
          <Link key={link.to} to={link.to} className="rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700">
            {link.label}
          </Link>
        ))}
      </div>
    </section>
  )
}
