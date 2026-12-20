import { useState } from 'react'
import { Link } from 'react-router-dom'
import type { Activity, Decision, Overview, WorkItem } from '../../api/resource'
import { Badge, DetailGrid, Dialog, EcrLink, Empty, Field, Panel, Table, button, date, dateBounds, ecrHref, human, input, linkStyle } from './ui'
import type { Column } from './ui'

export function ActivityHistory({ activities, compact = false }: { activities: Activity[]; compact?: boolean }) {
  const [user, setUser] = useState('')
  const [action, setAction] = useState('')
  const [entity, setEntity] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [selected, setSelected] = useState<Activity | null>(null)
  const bounds = dateBounds(activities.map(item => item.created_at))
  const rows = activities.filter(item => (!user || item.actor.toLowerCase().includes(user.toLowerCase()))
    && (!action || item.action === action) && (!entity || item.target.split(':')[0] === entity)
    && (!from || item.created_at.slice(0, 10) >= from) && (!to || item.created_at.slice(0, 10) <= to))
  const summary = (activity: Activity) => String(activity.details.message ?? activity.details.source_name
    ?? activity.details.comment ?? activity.details.name ?? (activity.details.revision ? `Revision ${activity.details.revision}` : human(activity.action)))
  const columns: Column<Activity>[] = [
    { id: 'date', label: 'Timestamp', value: x => x.created_at, render: x => date(x.created_at, true) },
    { id: 'actor', label: 'User', value: x => x.actor },
    { id: 'action', label: 'Action', value: x => human(x.action) },
    { id: 'entity', label: 'Entity type', value: x => human(x.target.split(':')[0]) },
    { id: 'id', label: 'Entity ID', value: x => x.target.split(':').slice(1).join(':') },
    { id: 'description', label: 'Description', value: summary },
    { id: 'status', label: 'Status', value: x => x.action.endsWith('failed') ? 'Failed' : 'Recorded',
      render: x => <Badge value={x.action.endsWith('failed') ? 'Failed' : 'Recorded'} /> },
    { id: 'details', label: 'Action', fixed: true, value: x => x.id, render: x => <button className={linkStyle} onClick={() => setSelected(x)}>View details</button> },
  ]
  return <Panel title={compact ? 'Activity timeline' : undefined}>
    {!compact && <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
      <Field label="User"><input className={input} value={user} onChange={e => setUser(e.target.value)} placeholder="Name or email" /></Field>
      <Field label="Action"><select className={input} value={action} onChange={e => setAction(e.target.value)}>
        <option value="">All actions</option>{[...new Set(activities.map(x => x.action))].sort().map(x => <option key={x} value={x}>{human(x)}</option>)}
      </select></Field>
      <Field label="Entity type"><select className={input} value={entity} onChange={e => setEntity(e.target.value)}>
        <option value="">All entities</option>{[...new Set(activities.map(x => x.target.split(':')[0]))].sort().map(x => <option key={x} value={x}>{human(x)}</option>)}
      </select></Field>
      <Field label="From date"><input type="date" className={input} value={from || bounds.first} onChange={e => setFrom(e.target.value)} /></Field>
      <Field label="Through date"><input type="date" className={input} min={from || undefined} value={to || bounds.last} onChange={e => setTo(e.target.value)} /></Field>
    </div>}
    <Table rows={rows} columns={columns} settings={!compact} getKey={x => x.id} empty="No audit records match this view." />
    {selected && <Dialog title="Audit event" close={() => setSelected(null)}>
      <DetailGrid pairs={[
        ['Recorded', date(selected.created_at, true)], ['Actor', selected.actor], ['Action', human(selected.action)],
        ['Entity', selected.target], ...Object.entries(selected.details).map(([key, value]): [string, string] => [
          human(key), typeof value === 'object' ? JSON.stringify(value) : String(value ?? '—'),
        ]),
      ]} />
    </Dialog>}
  </Panel>
}

const decisionLabels: Record<string, string> = {
  approve: 'Approved', approve_with_conditions: 'Approved with conditions',
  hold: 'On hold', return: 'Returned', reject: 'Rejected',
}
export const decisionLabel = (decision: Decision) => decisionLabels[decision.decision] ?? human(decision.decision)

export function PlannerDecisions({ overview }: { overview: Overview }) {
  const [filter, setFilter] = useState('')
  const [search, setSearch] = useState('')
  const itemById = new Map(overview.items.map(item => [item.id, item]))
  const rows = overview.decisions.filter(decision => (!filter || decision.decision === filter)
    && `ECR-${decision.ecr_id} ${itemById.get(decision.ecr_id)?.title ?? ''} ${decision.planner}`.toLowerCase().includes(search.toLowerCase()))
  const columns: Column<Decision>[] = [
    { id: 'ecr', label: 'ECR ID', value: x => x.ecr_id, render: x => <EcrLink id={x.ecr_id} tab="decision" /> },
    { id: 'title', label: 'Change title', value: x => itemById.get(x.ecr_id)?.title },
    { id: 'submitted', label: 'Submitted date', value: x => x.revision === itemById.get(x.ecr_id)?.revision ? itemById.get(x.ecr_id)?.review.ecr.submitted_at : null,
      render: x => date(x.revision === itemById.get(x.ecr_id)?.revision ? itemById.get(x.ecr_id)?.review.ecr.submitted_at : null) },
    { id: 'scenario', label: 'Scenario', value: x => x.selected_scenario },
    { id: 'decision', label: 'Decision', value: decisionLabel, render: x => <Badge value={decisionLabel(x)} /> },
    { id: 'reason', label: 'Decision reason', value: x => x.reason },
    { id: 'owner', label: 'Decision owner', value: x => x.planner },
    { id: 'time', label: 'Decision time', value: x => x.created_at, render: x => date(x.created_at, true) },
    { id: 'view', label: 'Action', fixed: true, value: x => x.id, render: x =>
      <Link className={linkStyle} to={ecrHref(x.ecr_id, 'decision') + '?decision=' + x.id}>View details</Link> },
  ]
  return <Panel><div className="mb-4 flex flex-wrap gap-3">
    <Field label="Search decisions"><input className={input} value={search} onChange={e => setSearch(e.target.value)} placeholder="ECR, change title, or planner" /></Field>
    <Field label="Decision type"><select className={input} value={filter} onChange={e => setFilter(e.target.value)}>
      <option value="">All decisions</option>{Object.entries(decisionLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select></Field>
  </div><Table rows={rows} columns={columns} getKey={x => x.id} empty="No Planner decisions match this view." /></Panel>
}

export function DecisionView({ item, subject, selected }: { item: WorkItem; subject: string; selected?: string | null }) {
  const decision = item.review.decisions.find(value => value.id === Number(selected)) ?? item.review.decisions[0]
  const key = `ecm:resource-follow-up:${subject}:${decision?.id}`
  const [notes, setNotes] = useState(() => localStorage.getItem(key) ?? '')
  const [saved, setSaved] = useState(false)
  if (!decision) return <Empty>Planner decisions and feedback will appear here after review.</Empty>
  const matchingReport = item.report?.status === 'submitted' && item.report.revision === decision.revision ? item.report : null
  const scenario = decision.analysis_run_id === item.review.analysis?.run_id
    ? item.review.analysis?.scenarios.find(value => value.id === decision.selected_scenario) : null
  return <div className="space-y-4">
    <Panel title="Planner decision" action={<Badge value={decisionLabel(decision)} />}>
      <DetailGrid pairs={[
        ['Original ECR', item.title], ['Decision owner', decision.planner], ['Decision date', date(decision.created_at, true)],
        ['Revision', decision.revision], ['Selected scenario', scenario ? `${scenario.id} · ${scenario.label}` : decision.selected_scenario],
        ['Decision reason', decision.reason], ['Follow-up date', 'Unavailable from Planner'], ['Decision brief', decision.brief],
      ]} />
      {decision.conditions.length > 0 && <><h3 className="mt-4 font-semibold">Approval conditions and required actions</h3>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">{decision.conditions.map((condition, index) => <li key={index}>{condition}</li>)}</ul></>}
      <div className="mt-4"><h3 className="font-semibold">Submitted Resource report</h3>
        {matchingReport ? <DetailGrid pairs={[['Prepared by', matchingReport.updated_by], ['Submitted', date(matchingReport.submitted_at, true)], ['Summary', matchingReport.summary]]} />
          : <p className="text-sm text-slate-600">The submitted report for this revision is unavailable.</p>}</div>
    </Panel>
    <Panel title="Planner comments">
      {item.review.comments.length > 0 ? <ul className="divide-y text-sm">{item.review.comments.map(comment =>
        <li key={comment.id} className="py-2"><div className="font-medium">{comment.planner} · {date(comment.created_at, true)}</div><p>{comment.comment}</p></li>)}</ul>
        : <Empty>No Planner comments for the current revision.</Empty>}
    </Panel>
    <Panel title="Decision history"><ul className="divide-y">{item.review.decisions.map(value => <li key={value.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
      <Badge value={decisionLabel(value)} /> <span>Revision {value.revision} · {date(value.created_at, true)} · {value.planner}</span>
    </li>)}</ul></Panel>
    {decision.conditions.length > 0 && <Panel title="Follow-up notes">
      <p className="mb-3 text-sm text-slate-600">Local preview only. Planner has no endpoint for follow-up responses, so these notes stay in this browser.</p>
      <textarea aria-label="Follow-up notes" rows={3} className={input} value={notes}
        onChange={event => { setNotes(event.target.value); setSaved(false) }} />
      <button className={button} onClick={() => { localStorage.setItem(key, notes); setSaved(true) }}>Save local notes</button>
      {saved && <span role="status" className="ml-3 text-sm text-emerald-800">Saved locally.</span>}
    </Panel>}
  </div>
}
