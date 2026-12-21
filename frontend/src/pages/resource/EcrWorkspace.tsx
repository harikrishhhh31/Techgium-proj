import { useEffect, useRef, useState } from 'react'
import { Link, Navigate, NavLink, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { datasets, errorMessage, resource, uploadHistory } from '../../api/resource'
import type { Analysis, Conflict, Dataset, Overview, Readiness, Report, Row, WorkItem } from '../../api/resource'
import { API_BASE } from '../../api/client'
import { analysisStatus, queueStage } from './QueueDashboard'
import type { AnalysisJob } from './QueueDashboard'
import { DecisionView } from './History'
import { HistoricalReport, ReportEditor } from './Reports'
import { ImpactAnalysis } from './ImpactAnalysis'
import { Badge, DetailGrid, Dialog, EcrHeader, EcrLink, Empty, ErrorBox, Field, Loading, Panel, Table, button, date, ecrHref, ecrStageStyle, human, input, linkStyle, number, primary, resourcePath } from './ui'
import type { Column } from './ui'

const tabs = {
  overview: 'Overview', readiness: 'Data Readiness', constraints: 'Constraints', impact: 'Impact Analysis',
  report: 'Resource Report', decision: 'Planner Decision',
} as const
type Tab = keyof typeof tabs

export function AnalysisList({ overview, jobs }: { overview: Overview; jobs: Record<number, AnalysisJob> }) {
  const [query, setQuery] = useState('')
  const rows = overview.items.filter(item => `ECR-${item.id} ${item.title} ${item.oldPart} ${item.newPart}`.toLowerCase().includes(query.toLowerCase()))
  const columns: Column<WorkItem>[] = [
    { id: 'id', label: 'ECR ID', value: x => x.id, render: x => <EcrLink id={x.id} tab="impact" /> },
    { id: 'title', label: 'Change title', value: x => x.title },
    { id: 'exposure', label: 'Stock exposure', numeric: true, value: x => x.review.analysis?.exposure.old_obsolete_quantity },
    { id: 'shortage', label: 'Projected shortage', numeric: true, value: x => x.review.analysis?.new_shortage_quantity },
    { id: 'lead', label: 'Lead-time feasibility', value: x => x.review.analysis ? x.review.analysis.conflicts.some(c => c.rule_id === 'LEAD_TIME_EXCEEDS_EFFECTIVITY') ? 'Conflict detected' : 'No conflict detected' : 'Pending' },
    { id: 'conflicts', label: 'Constraint conflicts', numeric: true, value: x => x.review.analysis?.conflicts.length },
    { id: 'status', label: 'Analysis status', value: x => analysisStatus(x, overview, jobs[x.id]), render: x => <Badge value={analysisStatus(x, overview, jobs[x.id])} /> },
    { id: 'date', label: 'Last analyzed', value: x => x.review.analysis?.created_at, render: x => date(x.review.analysis?.created_at, true) },
    { id: 'open', label: 'Action', fixed: true, value: x => x.id, render: x => <Link className={linkStyle} to={ecrHref(x.id, 'impact')}>View details</Link> },
  ]
  return <Panel><div className="mb-3 max-w-sm"><Field label="Search analysis"><input className={input} value={query}
    onChange={event => setQuery(event.target.value)} placeholder="ECR, title, or part number" /></Field></div>
    <Table rows={rows} columns={columns} getKey={x => x.id} empty="No analysis candidates match this search." /></Panel>
}

function conflictDetails(conflict: Conflict, analysis: Analysis): { title: string; context?: string } {
  switch (conflict.rule_id) {
    case 'DATE_BLACKOUT':
      return { title: 'Blackout window', context: `Proposed cutover is ${date(analysis.proposed_effective_date)}.` }
    case 'CONTRADICTORY_CHANGE':
      return { title: 'Overlapping ECR', context: `Both requests affect ${analysis.old_part}.` }
    case 'NEW_PART_SHORTAGE':
      return { title: 'Replacement part shortage', context: `Peak projected shortage for ${analysis.new_part} is ${number(analysis.new_shortage_quantity)} units.` }
    case 'LEAD_TIME_EXCEEDS_EFFECTIVITY': {
      const days = (Date.parse(analysis.proposed_effective_date) - Date.parse(analysis.as_of)) / 86_400_000
      return { title: 'Supplier lead time', context: days < 0
        ? `The proposed cutover of ${date(analysis.proposed_effective_date)} has passed as of the analysis date.`
        : `There ${days === 1 ? 'is 1 day' : `are ${number(days)} days`} from the analysis date to the proposed cutover.` }
    }
    case 'SUPPLIER_ON_TIME_BELOW_80':
      return { title: 'Supplier delivery reliability', context: `This supplier is linked to ${analysis.new_part}.` }
    default:
      return { title: human(conflict.rule_id.toLowerCase()) }
  }
}

export function EcrWorkspace({ overview, subject, jobs, setJob, refresh, onReport, onReviewStarted }: {
  overview: Overview; subject: string; jobs: Record<number, AnalysisJob>; setJob: (id: number, job?: AnalysisJob) => void
  refresh: () => void; onReport: (report: Report) => void
  onReviewStarted: (id: number, revision: number, startedAt: string) => void
}) {
  const { id, tab: routeTab = 'overview' } = useParams()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const location = useLocation()
  const activePage = useRef<string | null>(null)
  const item = overview.items.find(row => row.id === Number(id))
  const stage = item && queueStage(item)
  const showDecisionTab = stage === 'submitted-to-planner' || stage === 'completed'
  const selectedDecision = params.get('decision')
  const hasSelectedDecision = item?.review.decisions.some(decision => String(decision.id) === selectedDecision)
  const tab: Tab = Object.prototype.hasOwnProperty.call(tabs, routeTab) ? routeTab as Tab : 'overview'
  const [readiness, setReadiness] = useState<Readiness | null>(null)
  const [restrictions, setRestrictions] = useState<Row[]>([])
  const [error, setError] = useState('')
  const [dataError, setDataError] = useState('')
  const [reload, setReload] = useState(0)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [reviewToastKey, setReviewToastKey] = useState('')
  const [reachedReportKey, setReachedReportKey] = useState('')
  const [query, setQuery] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<'ready' | 'analysis' | null>(null)

  useEffect(() => {
    if (!reviewToastKey) return
    const timeout = window.setTimeout(() => setReviewToastKey(''), 5000)
    return () => window.clearTimeout(timeout)
  }, [reviewToastKey])

  const oldId = item?.old_part_id
  const newId = item?.new_part_id
  const revision = item?.revision
  const pageKey = `${location.key}:${revision}`
  useEffect(() => {
    activePage.current = pageKey
    return () => { activePage.current = null }
  }, [pageKey])

  useEffect(() => {
    if (!oldId || !newId || !revision) return
    const controller = new AbortController()
    setReadiness(null); setDataError('')
    const signal = controller.signal
    const fail = (failure: unknown) => { if (!signal.aborted) setDataError(errorMessage(failure)) }
    if (!overview.demo) {
      resource.readiness({ old_part_id: oldId, new_part_id: newId }, signal)
        .then(value => { if (!signal.aborted) setReadiness(value) }, fail)
      if (tab === 'impact' || tab === 'constraints') {
        resource.restrictions(signal).then(value => { if (!signal.aborted) setRestrictions(value) }, fail)
      }
    }
    return () => controller.abort()
  }, [oldId, newId, revision, reload, overview.demo, tab])

  if (!item) return <Empty action={<Link className={linkStyle} to={resourcePath + '/queue/all'}>Return to ECR queue</Link>}>
    This ECR is unavailable in the Resource queue.
  </Empty>

  // missing values read as a hint instead of the default em dash
  const show = (value: unknown, fallback: string) => {
    const text = String(value ?? '').trim()
    return text && text !== '-' ? text : <span className="italic text-slate-400">{fallback}</span>
  }
  const partLabel = (id: number | null, ref: string) =>
    id == null ? '' : (overview.parts.find(part => part.id === id)?.name ?? ref)

  const status = analysisStatus(item, overview, jobs[item.id])
  const analysis = item.review.analysis
  const reportRevision = Number(params.get('revision'))
  const constraints = overview.constraints.filter(rule => rule.active !== false &&
    (rule.part_id == null || [item.old_part_id, item.new_part_id].includes(rule.part_id))
    && (!rule.effective_from || rule.effective_from <= item.proposed_effective_date)
    && (!rule.effective_until || rule.effective_until >= item.proposed_effective_date))
  const related = restrictions.filter(rule => rule.part_number === item.oldPart || rule.part_number === item.newPart)
  const allowed = !overview.demo && !busy
  const returned = item.status === 'returned'
  const submitted = item.report?.status === 'submitted'
  const canEdit = !returned && !submitted && stage !== 'completed' && !overview.demo
  const canAdvanceFromReadiness = submitted || (canEdit && allowed && readiness?.can_mark_ready)
  const canAdvanceFromImpact = Boolean(analysis && (submitted || (canEdit && allowed && status === 'Completed')))
  const progressKey = `ecm:report-reached:${JSON.stringify([subject, item.id, item.revision])}`
  let reachedReport = reachedReportKey === progressKey
  try { reachedReport ||= sessionStorage.getItem(progressKey) === '1' } catch { /* Keep progress in this view if storage is unavailable. */ }
  const canSubmitFromOverview = reachedReport && stage !== 'pending-review' && canAdvanceFromImpact
  async function perform(action: 'review' | 'ready' | 'analysis', target: WorkItem) {
    if (!allowed) return
    setBusy(true); setError(''); setNotice(''); setConfirm(null)
    try {
      if (action === 'review') {
        const result = await resource.startReview(target)
        onReviewStarted(target.id, target.revision, result.resource_review_started_at)
        setReviewToastKey(`${target.id}:${target.revision}`)
        if (activePage.current === pageKey) navigate(ecrHref(target.id, 'readiness'))
      } else if (action === 'ready') {
        onReport(await resource.ready(target))
        setNotice('Revision marked ready for analysis.')
        if (activePage.current === pageKey) navigate(ecrHref(target.id, 'constraints'))
      } else {
        setJob(target.id, 'Processing')
        await resource.analyze(target)
        setJob(target.id)
        setNotice('Analysis completed.')
        refresh()
      }
    } catch (failure) {
      if (action === 'analysis') setJob(target.id, 'Failed')
      setError(errorMessage(failure))
    } finally { setBusy(false) }
  }

  if (tab === 'decision' && !showDecisionTab && !hasSelectedDecision) {
    return <Navigate to={ecrHref(item.id)} replace />
  }

  return <div className="space-y-4">
    <div role="status" className="pointer-events-none fixed right-4 top-4 z-50 max-w-[calc(100%-2rem)]">
      {reviewToastKey === `${item.id}:${item.revision}` && <p className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 shadow-lg">
        Review started. This ECR is now In Progress.
      </p>}
    </div>
    <EcrHeader id={item.id} revision={item.revision} title={item.title} priority={item.priority} status={item.status}
      oldPart={item.oldPart} newPart={item.newPart} effectiveDate={item.proposed_effective_date} requester={item.requester}>
      {Object.entries(tabs).filter(([key]) => key !== 'decision' || showDecisionTab).map(([key, label]) => <NavLink key={key} to={ecrHref(item.id, key)}
        className={ecrStageStyle(key === tab)}>{label}</NavLink>)}
    </EcrHeader>
    {notice && <p role="status" className="rounded-md bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
    {error && <ErrorBox text={error} />}
    {dataError && <ErrorBox text={dataError} retry={() => setReload(value => value + 1)} />}
    {tab === 'overview' && <>
      <Panel title="Change details">
        <div className="space-y-4">
          <DetailGrid columns="sm:grid-cols-2" pairs={[
            ['Reason for change', show(item.reason, 'No reason provided.')],
            ['Change type', show(item.change_type, 'Not specified.')],
          ]} />
          <DetailGrid columns="sm:grid-cols-2" pairs={[
            ['Description', show(item.description, 'No description provided.')],
            ['Priority', item.priority ? <Badge value={item.priority} /> : show('', 'Not specified.')],
          ]} />
          <DetailGrid columns="sm:grid-cols-2" pairs={[
            ['Old part', show(partLabel(item.old_part_id, item.oldPart), 'Not specified.')],
            ['New part', show(partLabel(item.new_part_id, item.newPart), 'Not specified.')],
          ]} />
          <DetailGrid columns="sm:grid-cols-2" pairs={[
            ['Risk notes', show(item.risk_notes, 'No risk notes provided.')],
            ['Attachments', item.attachments?.length
              ? <span className="flex flex-col gap-1">{item.attachments.map((name, index) =>
                  <a key={index} className="text-brand-600 underline" target="_blank" rel="noreferrer"
                    href={`${API_BASE}/change-control/ecrs/${item.id}/attachments/${index}`}>{name.split('/').pop()}</a>)}</span>
              : show('', 'No attachments uploaded.')],
          ]} />
        </div>
        {item.engineering_reply && <p className="mt-4 break-words text-sm">Engineering reply: {item.engineering_reply}</p>}
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-200 pt-4">
          <div className="ml-auto flex flex-wrap justify-end gap-2">
            {canEdit && <button type="button" className={button} disabled={!canSubmitFromOverview}
              title={!reachedReport ? 'Reach the Resource Report through Next stage in Impact Analysis to enable submission' : undefined}
              onClick={() => navigate(ecrHref(item.id, 'report') + '?submit=1')}>Submit to Planner</button>}
            {!returned && <button type="button" className={primary} disabled={busy || (overview.demo && stage === 'pending-review')}
                onClick={() => stage === 'pending-review' ? void perform('review', item) : navigate(ecrHref(item.id, 'readiness'))}>Next stage</button>}
          </div>
        </div>
      </Panel>
    </>}
    {tab === 'readiness' && <Panel title="Dataset checklist">
      {!readiness && !overview.demo && !dataError && <Loading label="Checking both affected parts" />}
      <p className="mb-3 text-sm text-slate-600">Inventory and demand for both replacement parts are required by the backend. Other datasets add context to the analysis.</p>
      <div className="overflow-x-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden"><table className="w-full text-left text-sm">
        <thead className="border-b bg-slate-50 text-xs"><tr>{['Dataset', 'Affected records', 'Last successful upload', 'Resolve'].map(label => <th className="p-2" key={label}>{label}</th>)}</tr></thead>
        <tbody className="divide-y">{Object.entries(datasets).map(([key, label]) => {
          const kind = key as Dataset
          const missing = readiness?.missing.filter(issue => issue.field === kind) ?? []
          const confirmed = readiness?.mandatory_datasets.includes(kind)
          const update = uploadHistory(overview.activities, kind).find(event => event.action === 'resource.uploaded')
          return <tr key={kind}><td className="p-2 font-medium">{label}</td><td className="p-2"><Badge value={missing.length ? 'Missing data' : confirmed ? 'Ready' : overview.counts[kind] ? 'Loaded' : 'Optional'} />
            {missing.length > 0 && <span className="ml-2 text-xs text-red-800">{missing.map(issue => issue.part_number).join(', ')}</span>}</td>
            <td className="p-2">{date(update?.created_at, true)}{update ? ` · ${update.actor}` : ''}</td>
            <td className="p-2"><Link className={linkStyle} to={`${resourcePath}/data/${kind}?ecr=${item.id}&q=${encodeURIComponent(missing[0]?.part_number ?? '')}`}>Open dataset</Link></td></tr>
        })}</tbody>
      </table></div>
      <div className="mt-4 flex justify-end border-t border-slate-200 pt-4">
        <button type="button" className={primary} disabled={!canAdvanceFromReadiness}
          title={!canAdvanceFromReadiness ? 'Complete the required data checks before continuing' : undefined}
          onClick={() => submitted || item.report?.ready_for_analysis ? navigate(ecrHref(item.id, 'constraints')) : setConfirm('ready')}>Next stage</button>
      </div>
    </Panel>}
    {tab === 'constraints' && <>
      <Panel title="Applicable planning constraints"><Table rows={constraints} settings={false}
        getKey={rule => rule.constraint_type + rule.name + rule.part_id}
        columns={[
          { id: 'name', label: 'Constraint', value: x => x.name }, { id: 'type', label: 'Type', value: x => human(x.constraint_type) },
          { id: 'value', label: 'Limit or window', value: x => x.value }, { id: 'scope', label: 'Scope', value: x => x.part_number ?? (x.part_id ? String(x.part_id) : 'All materials') },
          { id: 'reason', label: 'Reason', value: x => x.reason },
        ]} empty="No active constraints apply to these parts on the proposed date." /></Panel>
      <Panel title="Supplier restrictions"><Table rows={related} settings={false} getKey={row => String(row.supplier_code) + row.part_number}
        columns={[
          { id: 'supplier', label: 'Supplier', value: x => String(x.supplier_code) }, { id: 'part', label: 'Material', value: x => String(x.part_number) },
          { id: 'reason', label: 'Restriction reason', value: x => String(x.reason) },
        ]} empty="No restrictions recorded for the replacement parts." /></Panel>
      <Panel title="Constraint conflicts" action={<Badge value={status} />}>
        {analysis?.conflicts.length ? <ul className="divide-y">{analysis.conflicts.map((conflict, index) => {
          const { title, context } = conflictDetails(conflict, analysis)
          return <li key={index} className="space-y-1 py-3 text-sm">
            <div className="flex items-start gap-2"><Badge value={conflict.severity} /><h3 className="font-semibold">{title}</h3></div>
            <p>{conflict.message} {context}</p>
            <p className="text-slate-600"><strong className="font-medium">Next step</strong> · {conflict.recommendation}</p>
          </li>
        })}</ul> : <Empty>{analysis ? 'No conflicts recorded for this run.' : 'Run impact analysis to check for conflicts.'}</Empty>}
      </Panel>
      <div className="flex justify-end">
        <button type="button" className={primary} onClick={() => navigate(ecrHref(item.id, 'impact'))}>Next stage</button>
      </div>
    </>}
    {tab === 'impact' && <>
      {analysis ? <ImpactAnalysis key={analysis.run_id} id={item.id} revision={item.revision}
        runId={submitted ? item.report?.analysis_reference?.run_id : analysis.run_id} refresh={refresh} />
        : <Panel title="Impact analysis" action={<Badge value={status} />}>
          <Empty action={<Link className={linkStyle} to={ecrHref(item.id, 'readiness')}>Review data readiness</Link>}>
            {status === 'Ready for analysis' ? 'The revision is ready. Run analysis to continue.'
              : status === 'Processing' ? 'The analysis module is processing this revision.' : 'This revision has no stored analysis run.'}
          </Empty>
        </Panel>}
      <div className="flex flex-wrap justify-end gap-2">
        {canEdit && item.report?.ready_for_analysis && status !== 'Completed' &&
          <button type="button" className={button} disabled={!allowed || status === 'Processing'} onClick={() => setConfirm('analysis')}>
            {status === 'Processing' ? 'Analysis processing…' : analysis ? 'Re-run analysis' : 'Run analysis'}
          </button>}
        <button type="button" className={primary} disabled={!canAdvanceFromImpact}
          title={!canAdvanceFromImpact ? 'Complete impact analysis before continuing' : undefined}
          onClick={() => {
            if (canEdit) {
              setReachedReportKey(progressKey)
              try { sessionStorage.setItem(progressKey, '1') } catch { /* Keep progress in this view if storage is unavailable. */ }
            }
            navigate(ecrHref(item.id, 'report'))
          }}>Next stage</button>
      </div>
    </>}
    {tab === 'report' && (reportRevision > 0 && reportRevision !== item.revision
      ? <HistoricalReport key={`${item.id}-${reportRevision}`} id={item.id} revision={reportRevision} />
      : <ReportEditor key={`${item.id}-${item.revision}`} item={item} subject={subject} demo={overview.demo} onSaved={onReport} />)}
    {tab === 'decision' && <DecisionView key={`${item.id}-${selectedDecision ?? item.review.decisions[0]?.id}`}
      item={item} subject={subject} selected={selectedDecision} />}
    {confirm && <Dialog title={confirm === 'ready' ? 'Mark revision ready' : 'Run impact analysis'} close={() => setConfirm(null)}>
      <p className="mb-4 text-sm">{confirm === 'ready' ? 'Confirm that Resource Planning has reviewed the required data for both parts.'
        : 'The Analysis module will evaluate this ECR revision against the current planning data.'}</p>
      <button className={primary} onClick={() => void perform(confirm, item)}>Confirm</button>
      <button className={`${button} ml-2`} onClick={() => setConfirm(null)}>Cancel</button>
    </Dialog>}
  </div>
}
