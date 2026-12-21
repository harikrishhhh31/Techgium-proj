import noEcrQueueImage from "../../assets/no-ecr-queue.webp"
import { useSearchParams, Link } from 'react-router-dom'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { datasets, uploadHistory } from '../../api/resource'
import type { Dataset, Overview, WorkItem } from '../../api/resource'
import { decisionLabel } from './History'
import { Badge, Empty, Field, Icon, Panel, Table, date, dateBounds, ecrHref, human, input, linkStyle, number, resourcePath } from './ui'
import type { Column } from './ui'

export const queueFilters = {
  all: 'All ECRs', 'pending-review': 'Pending Review', 'in-progress': 'In Progress',
  'submitted-to-planner': 'Submitted to Planner', completed: 'Completed',
} as const

const currentDecision = (item: WorkItem) => item.review.decisions.find(decision => decision.revision === item.revision)

export function queueStage(item: WorkItem): Exclude<keyof typeof queueFilters, 'all'> {
  if (['approved', 'approved_with_conditions', 'rejected'].includes(item.status)) return 'completed'
  if (item.status === 'returned' && currentDecision(item)?.decision === 'return') {
    return 'completed'
  }
  if (item.report?.status === 'submitted') return 'submitted-to-planner'
  if (item.status === 'submitted' && !item.resource_review_started_at) return 'pending-review'
  return 'in-progress'
}

export type AnalysisJob = 'Processing' | 'Failed'
export function analysisStatus(item: WorkItem, overview: Overview, job?: AnalysisJob): string {
  if (job) return job
  const analysis = item.review.analysis
  if (analysis) return analysis.created_at && overview.activities.some(event =>
    ['resource.uploaded', 'resource.constraint_updated', 'resource.constraint_created'].includes(event.action)
    && new Date(event.created_at) > new Date(analysis.created_at!)) ? 'Outdated' : 'Completed'
  return item.report?.ready_for_analysis ? 'Ready for analysis' : 'Waiting for data'
}
export const hasShortage = (item: WorkItem) => item.review.analysis?.conflicts.some(conflict =>
  conflict.rule_id === 'NEW_PART_SHORTAGE' && ['high', 'critical'].includes(conflict.severity)) ?? false

function updateParams(params: URLSearchParams, key: string, value: string) {
  const updated = new URLSearchParams(params)
  if (value) updated.set(key, value)
  else updated.delete(key)
  return updated
}

const emptyMessages: Record<string, string> = {
  all: 'No ECRs yet. New requests appear here after Change Management submits them.',
  'pending-review': 'No ECRs are pending review right now.',
  'in-progress': 'No ECRs are in progress right now.',
  'submitted-to-planner': 'No ECRs have been submitted to Planner yet.',
  completed: 'No completed ECRs to show right now.',
}

export function Queue({ overview, filter, jobs }: { overview: Overview; filter: string; jobs: Record<number, AnalysisJob> }) {
  const [params, setParams] = useSearchParams()
  const query = (params.get('q') ?? '').trim().toLowerCase()
  const priority = params.get('priority') ?? ''
  const start = params.get('from') ?? ''
  const end = params.get('to') ?? ''
  const focus = params.get('focus')
  const baseRows = overview.items.filter(item => filter === 'all' || queueStage(item) === filter)
  const bounds = dateBounds(baseRows.map(item => item.proposed_effective_date))
  const rows = baseRows.filter(item =>
    (!query || [`ECR-${item.id}`, item.title, item.oldPart, item.newPart, item.requester].some(value => value.toLowerCase().includes(query)))
    && (!priority || item.priority === priority)
    && (!start || item.proposed_effective_date >= start)
    && (!end || item.proposed_effective_date <= end)
    && (focus !== 'ready' || Boolean(item.report?.ready_for_analysis && !item.review.analysis))
    && (focus !== 'shortages' || hasShortage(item)))
  const hasActiveFilters = Boolean(query || priority || start || end || focus)
  const showFilters = baseRows.length > 0 || hasActiveFilters
  const completedDecisionLabel = (item: WorkItem) => {
    const decision = currentDecision(item)
    return decision ? decisionLabel(decision) : human(item.status)
  }
  const columns: Column<WorkItem>[] = [
    { id: 'id', label: 'ECR ID', value: x => x.id, render: x => <Link className={linkStyle} to={ecrHref(x.id)}>ECR-{x.id}</Link> },
    { id: 'title', label: 'Change title', value: x => x.title, render: x => <Link className={'block min-w-44 ' + linkStyle} to={ecrHref(x.id)}>{x.title}</Link> },
    { id: 'type', label: 'Change type', value: x => x.change_type },
    { id: 'old', label: 'Old part', value: x => x.oldPart }, { id: 'new', label: 'New part', value: x => x.newPart },
    { id: 'requester', label: 'Requester', value: x => x.requester },
    { id: 'priority', label: 'Priority', value: x => x.priority, render: x => <Badge value={x.priority} /> },
    { id: 'effective', label: 'Proposed effectivity', value: x => x.proposed_effective_date, render: x => date(x.proposed_effective_date) },
    { id: 'readiness', label: 'Data readiness', value: x => x.report?.ready_for_analysis ? 'Ready' : 'Pending check',
      render: x => <Badge value={x.report?.ready_for_analysis ? 'Ready' : 'Pending check'} /> },
    { id: 'analysis', label: 'Analysis', value: x => analysisStatus(x, overview, jobs[x.id]),
      render: x => <Badge value={analysisStatus(x, overview, jobs[x.id])} /> },
    { id: 'report', label: 'Report', value: x => x.report?.status ?? 'Not started', render: x => <Badge value={x.report?.status ?? 'Not started'} /> },
    { id: 'action', label: 'Next step', fixed: true, value: x => ecrHref(x.id), render: x => {
      const label = queueStage(x) === 'pending-review' ? 'Open for review' : 'View ECR'
      return <Link className={linkStyle + ' whitespace-nowrap'} aria-label={label + ' for ECR-' + x.id} to={ecrHref(x.id)}>{label} →</Link>
    } },
  ]
  if (filter === 'completed') columns.splice(columns.length - 1, 0, {
    id: 'decision', label: 'Decision', fixed: true, value: completedDecisionLabel,
    render: item => <Badge value={completedDecisionLabel(item)} />,
  })
  const field = (name: string) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setParams(updateParams(params, name, event.target.value), { replace: true })
  return <div className="space-y-4">
    <nav aria-label="Queue stages" className="grid grid-cols-2 gap-2 lg:grid-cols-5">
      {Object.entries(queueFilters).map(([key, label]) => {
        const active = key === filter
        const count = key === 'all' ? overview.items.length : overview.items.filter(item => queueStage(item) === key).length
        return <Link key={key} to={resourcePath + '/queue/' + key} aria-current={active ? 'page' : undefined}
          className={'rounded-lg border px-4 py-3 focus-visible:ring-2 focus-visible:ring-brand-500 ' +
            (active ? 'border-brand-900 bg-brand-900 text-white' : 'border-slate-200 bg-white text-slate-800 hover:border-brand-500')}>
          <span className="block text-sm">{label}</span><strong className="text-xl tabular-nums">{number(count)}</strong>
        </Link>
      })}
    </nav>
    <Panel>
    {focus && <div className="mb-3 flex items-center gap-2 text-sm"><Badge value={focus === 'ready' ? 'Ready for analysis' : 'Critical shortages'} />
      <button className={linkStyle} onClick={() => setParams(updateParams(params, 'focus', ''))}>Clear dashboard filter</button></div>}
    {showFilters && <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <Field label="Search ECRs"><input className={input} value={params.get('q') ?? ''} onChange={field('q')} placeholder="ID, title, or part number" /></Field>
      <Field label="Priority"><select className={input} value={priority} onChange={field('priority')}><option value="">All priorities</option>
        {[...new Set(baseRows.map(item => item.priority))].sort().map(value => <option key={value} value={value}>{human(value)}</option>)}
      </select></Field>
      <Field label="Effective from"><input className={input} type="date" value={start || bounds.first} onChange={field('from')} /></Field>
      <Field label="Effective to"><input className={input} type="date" min={start || undefined} value={end || bounds.last} onChange={field('to')} /></Field>
    </div>}
    <div className="mb-2 flex items-center justify-between gap-2">
      <h2 className="font-semibold">{rows.length} {rows.length === 1 ? 'request' : 'requests'}{hasActiveFilters ? ' matching filters' : ''}</h2>
      {hasActiveFilters && <button className={linkStyle} onClick={() => setParams({}, { replace: true })}>Clear all filters</button>}
    </div>
    <Table initiallyHidden={['type', 'requester', 'readiness', 'analysis', 'report']} rows={rows} columns={columns} getKey={item => item.id} exportName={rows.length ? 'resource-ecr-queue.csv' : undefined} settings={rows.length > 0}
      empty={<figure className="space-y-4 text-center">
        <img src={noEcrQueueImage} alt="" className="mx-auto h-auto w-full max-w-lg" />
        <figcaption className="text-sm text-slate-600">{hasActiveFilters ? 'No requests match your filters. Clear the filters or try another part number.' : emptyMessages[filter]}</figcaption>
      </figure>} />
  </Panel></div>
}

export function UploadStatus({ overview, kind }: { overview: Overview; kind: Dataset }) {
  const events = uploadHistory(overview.activities, kind)
  const latest = events[0]
  const success = events.find(event => event.action === 'resource.uploaded')
  const status = latest?.action === 'resource.validation_failed' || latest?.action === 'resource.upload_failed' ? 'Failed'
    : latest?.action === 'resource.validated' ? 'Validated' : overview.counts[kind] ? 'Loaded' : 'Missing data'
  return { latest, success, status }
}

function Chart({ title, rows }: { title: string; rows: { name: string; count: number }[] }) {
  return <Panel title={title}>{rows.length ? <div className="h-44 min-w-0" role="img"
    aria-label={rows.map(row => `${row.name}: ${row.count}`).join(', ')}>
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={rows} margin={{ top: 8, left: -24, right: 8, bottom: 3 }}>
        <CartesianGrid vertical={false} stroke="#e2e8f0" /><XAxis dataKey="name" tick={{ fontSize: 10 }} interval={0} />
        <YAxis allowDecimals={false} tick={{ fontSize: 10 }} /><Tooltip /><Bar dataKey="count" name="ECRs" fill="#2f6fed" radius={[3, 3, 0, 0]} isAnimationActive={false} />
      </BarChart>
    </ResponsiveContainer></div> : <Empty>No submissions to chart yet.</Empty>}</Panel>
}

export function Dashboard({ overview }: { overview: Overview }) {
  const active = overview.items.filter(item => queueStage(item) !== 'completed')
  const shortcuts = [
    ['Upload data', overview.counts['part-master'] ? '/data/bom?upload=1' : '/data/part-master?upload=1'], ['Open ECR queue', '/queue/all'],
    ['Continue draft report', '/reports/draft'], ['Manage constraints', '/constraints/blackout_window'],
  ]
  const metrics = [
    ['Pending ECRs', active.filter(item => queueStage(item) === 'pending-review').length, '/queue/pending-review'],
    ['In progress', active.filter(item => queueStage(item) === 'in-progress').length, '/queue/in-progress'],
    ['Ready for analysis', active.filter(item => item.report?.ready_for_analysis && !item.review.analysis).length, '/queue/all?focus=ready'],
    ['Critical shortages', active.filter(hasShortage).length, '/queue/all?focus=shortages'],
    ['Draft reports', overview.reports.filter(report => report.status === 'draft').length, '/reports/draft'],
    ['Submitted reports', overview.reports.filter(report => report.status === 'submitted').length, '/reports/submitted'],
  ] as const
  const priority: Record<string, number> = { critical: 4, high: 3, medium: 2, normal: 2, low: 1 }
  const attention = [...active].sort((a, b) =>
    Number(hasShortage(b)) - Number(hasShortage(a)) || (priority[b.priority.toLowerCase()] ?? 0) - (priority[a.priority.toLowerCase()] ?? 0)
      || a.proposed_effective_date.localeCompare(b.proposed_effective_date)).slice(0, 6)
  const focusColumns: Column<WorkItem>[] = [
    { id: 'id', label: 'ECR ID', value: x => x.id, render: x => <Link className={linkStyle} to={ecrHref(x.id)}>ECR-{x.id}</Link> },
    { id: 'title', label: 'Change title', value: x => x.title },
    { id: 'old', label: 'Old part', value: x => x.oldPart }, { id: 'new', label: 'New part', value: x => x.newPart },
    { id: 'priority', label: 'Priority', value: x => x.priority, render: x => <Badge value={x.priority} /> },
    { id: 'effective', label: 'Effective date', value: x => x.proposed_effective_date, render: x => date(x.proposed_effective_date) },
    { id: 'status', label: 'Status', value: x => x.status, render: x => <Badge value={x.status} /> },
    { id: 'open', label: 'Action', fixed: true, value: x => ecrHref(x.id), render: x => <Link className={linkStyle} to={ecrHref(x.id)}>Review</Link> },
  ]
  const today = new Date().toISOString().slice(0, 10)
  const alerts = [
    ...attention.flatMap(item => (item.review.analysis?.conflicts ?? []).map(conflict => ({
      key: `${item.id}-${conflict.rule_id}-${conflict.message}`, label: conflict.message, severity: conflict.severity, to: ecrHref(item.id, 'impact'),
    }))),
    ...Object.entries(datasets).filter(([kind]) => !overview.counts[kind as Dataset]).map(([kind, name]) => ({
      key: kind, label: `${name} has no loaded records.`, severity: 'Missing data', to: `${resourcePath}/data/${kind}`,
    })),
    ...overview.constraints.filter(rule => rule.active !== false && rule.constraint_type === 'blackout_window'
      && rule.value.split(':')[1] >= today).map(rule => ({
      key: rule.name + rule.value, label: `Blackout: ${rule.name} · ${rule.value.split(':').map(value => date(value)).join(' – ')}`,
      severity: 'Upcoming', to: `${resourcePath}/constraints/blackout_window`,
    })),
    ...overview.decisions.filter(decision => decision.decision === 'return').slice(0, 4).map(decision => ({
      key: `return-${decision.id}`, label: `ECR-${decision.ecr_id} returned: ${decision.reason}`, severity: 'Returned',
      to: ecrHref(decision.ecr_id, 'decision') + '?decision=' + decision.id,
    })),
  ]
  const count = (values: string[]) => Object.entries(values.reduce<Record<string, number>>((groups, value) => {
    groups[value] = (groups[value] ?? 0) + 1
    return groups
  }, {})).map(([name, count]) => ({ name, count }))
  return <div className="space-y-5">
    <div className="flex flex-wrap gap-2">{shortcuts.map(([label, path]) => <Link key={path}
      className="inline-flex items-center gap-2 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium hover:border-brand-500 focus-visible:ring-2 focus-visible:ring-brand-500"
      to={resourcePath + path}>{label === 'Upload data' && <Icon name="upload" />}{label}</Link>)}</div>
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 2xl:grid-cols-6">
      {metrics.map(([label, value, to]) => <Link key={label} to={resourcePath + to}
        className="rounded-lg border border-slate-200 bg-white p-4 hover:border-brand-500 focus-visible:ring-2 focus-visible:ring-brand-500">
        <span className="block text-xs font-medium text-slate-600">{label}</span><strong className="mt-1 block text-2xl tabular-nums">{number(value)}</strong>
      </Link>)}
    </div>
    <Panel title="ECRs requiring attention" action={<Link className={linkStyle} to={resourcePath + '/queue/all'}>View queue</Link>}>
      <Table rows={attention} columns={focusColumns} getKey={item => item.id} settings={false} empty="No active ECRs need review." />
    </Panel>
    <div className="grid gap-4 2xl:grid-cols-[1.4fr,1fr]">
      <Panel title="Data readiness"><div className="overflow-x-auto"><table className="w-full text-left text-sm">
        <thead className="border-b text-xs text-slate-600"><tr>{['Dataset', 'Last successful upload', 'By', 'Records', 'Latest result', ''].map(label =>
          <th key={label} scope="col" className={`px-2 pb-3 ${label === 'Records' ? 'text-right' : ''}`}>{label}</th>)}</tr></thead>
        <tbody className="divide-y">{Object.entries(datasets).map(([key, name]) => {
          const kind = key as Dataset
          const { success, status } = UploadStatus({ overview, kind })
          return <tr key={kind}><td className="px-2 py-3 font-medium">{name}</td><td className="px-2">{date(success?.created_at, true)}</td>
            <td className="px-2">{success?.actor ?? '—'}</td><td className="px-2 text-right tabular-nums">{number(overview.counts[kind])}</td>
            <td className="px-2"><Badge value={status} /></td><td className="px-2"><Link className={linkStyle} to={`${resourcePath}/data/${kind}?upload=1`}>Upload</Link></td></tr>
        })}</tbody>
      </table></div></Panel>
      <Panel title="Operational alerts">{alerts.length ? <ul className="max-h-80 divide-y overflow-auto">
        {alerts.slice(0, 20).map(alert => <li className="flex items-start justify-between gap-3 py-2.5 text-sm" key={alert.key}>
          <Link className={linkStyle} to={alert.to}>{alert.label}</Link><Badge value={alert.severity} />
        </li>)}
      </ul> : <Empty>No current shortages, missing datasets, or constraint alerts.</Empty>}</Panel>
    </div>
    <div className="grid gap-4 lg:grid-cols-3">
      <Chart title="ECR distribution" rows={count(overview.items.map(item => human(item.status)))} />
      <Chart title="Shortage risk" rows={count(active.map(item => item.review.analysis
        ? hasShortage(item) ? 'Critical' : item.review.analysis.new_shortage_quantity > 0 ? 'Shortage' : 'No shortage'
        : 'Not analyzed'))} />
      <Chart title="Upcoming effective dates" rows={count(active.filter(item => item.proposed_effective_date >= today)
        .map(item => item.proposed_effective_date.slice(0, 7)).sort()).slice(0, 6)} />
    </div>
  </div>
}
