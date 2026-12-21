import { useEffect, useRef, useState } from 'react'
import { Link, Navigate, NavLink, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { datasets, errorMessage, resource, uploadHistory } from '../../api/resource'
import type { Analysis, Assessment, Conflict, Dataset, Overview, Readiness, Report, Row, WorkItem } from '../../api/resource'
import { API_BASE } from '../../api/client'
import { analysisStatus, queueStage } from './QueueDashboard'
import type { AnalysisJob } from './QueueDashboard'
import { DecisionView } from './History'
import { HistoricalReport, ReportEditor } from './Reports'
import { DatedStockEvidence } from './AssessmentEvidence'
import { Badge, DetailGrid, Dialog, EcrLink, Empty, ErrorBox, Field, Loading, Panel, Table, button, date, ecrHref, human, input, linkStyle, money, number, primary, resourcePath } from './ui'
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

function ImpactStockPanel({ id, revision, analysis, status, refresh }: {
  id: number; revision: number; analysis: Analysis; status: string; refresh: () => void
}) {
  const [evidence, setEvidence] = useState<Assessment | null>(null)
  const [failure, setFailure] = useState('')
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    setEvidence(null)
    setFailure('')
    resource.assessment(id, revision, controller.signal).then(value => {
      if (!controller.signal.aborted) setEvidence(value)
    }, error => {
      if (!controller.signal.aborted) setFailure(errorMessage(error))
    })
    return () => controller.abort()
  }, [id, revision, retry])

  const ready = !failure && evidence && evidence.analysis && evidence.analysis.run_id === analysis.run_id
  return <div className="space-y-4">
    <Panel title="Usable stock after dated receipts and demand">
      <p className="mb-2 text-sm text-slate-600">Run {analysis.run_id} · {date(analysis.created_at, true)} · Effective {date(analysis.proposed_effective_date)}</p>
      {/* <p className="mb-3 text-sm text-slate-600">Uses recorded demand and open PO receipts on their scheduled dates.</p> */}
      {failure ? <ErrorBox text={failure} retry={() => setRetry(value => value + 1)} />
        : !evidence ? <Loading label="Loading dated stock evidence" />
        : !evidence.analysis ? <Empty>No dated stock evidence is available for this run.</Empty>
        : evidence.analysis.run_id !== analysis.run_id ? <ErrorBox text="The dated stock evidence is for a different analysis run. Refresh the analysis to continue."
          retry={() => { setRetry(value => value + 1); refresh() }} />
        : <DatedStockEvidence evidence={evidence} section="chart" />}
    </Panel>
    {ready && <Panel><DatedStockEvidence evidence={evidence} section="table" /></Panel>}
  </div>
}

function Impact({ analysis, item, prices, stock, schedules, status, refresh }: {
  analysis: Analysis | null; item: WorkItem; prices: Row[]; stock: { on_hand: number; reserved: number }[];
  schedules: Row[]; status: string; refresh: () => void
}) {
  if (!analysis) return <Panel title="Impact analysis" action={<Badge value={status} />}>
    <Empty action={<Link className={linkStyle} to={ecrHref(item.id, 'readiness')}>Review data readiness</Link>}>
      {status === 'Ready for analysis' ? 'The revision is ready. Run analysis to continue.'
        : status === 'Processing' ? 'The analysis module is processing this revision.' : 'This revision has no stored analysis run.'}
    </Empty>
  </Panel>
  const oldPrice = prices.find(row => row.part_number === item.oldPart)?.unit_price
  const newPrice = prices.find(row => row.part_number === item.newPart)?.unit_price
  const firstShortage = analysis.projection.find(period => (period.new_shortage ?? -(period.new_min_stock ?? 0)) > 0)
  const cutover = analysis.effective_date_check
  return <div className="space-y-4">
    <ImpactStockPanel key={analysis.run_id} id={item.id} revision={item.revision} analysis={analysis} status={status} refresh={refresh} />
    <Panel title="Effective date check" action={cutover && <Badge value={cutover.new_shortage > 0 ? 'Cutover supply issue' : 'Cutover demand covered'} />}>
      {cutover ? <DetailGrid pairs={[
        ['Effective date', date(cutover.date)],
        ['Old-part closing balance', number(cutover.old_closing)],
        ['New-part opening balance', number(cutover.new_opening)],
        ['New-part PO receipts at cutover', number(cutover.new_po_receipts)],
        ['New-part demand at cutover', number(cutover.new_demand)],
        ['New-part closing balance', number(cutover.new_closing)],
        ['New-part shortage at cutover', cutover.new_shortage > 0
          ? <strong className="text-red-800">{number(cutover.new_shortage)}</strong> : number(0)],
        ['Next new-part PO', cutover.next_po
          ? `${date(cutover.next_po.due_date)} · ${number(cutover.next_po.open_quantity)} open units` : 'No open PO after cutover'],
      ]} /> : <Empty>Effective-date balances are unavailable for this analysis run.</Empty>}
    </Panel>
    <div className="grid gap-4 xl:grid-cols-2">
      <Panel title="Stock exposure"><DetailGrid pairs={[
        ['Current old-part inventory', number(stock[0]?.on_hand)], ['Current reserved', number(stock[0]?.reserved)],
        ['Projected old-part PO receipts', number(analysis.projection.reduce((sum, row) => sum + row.old_po_receipts, 0))],
        ['Projected old-part consumption', number(analysis.projection.reduce((sum, row) => sum + row.old_demand, 0))],
        ['Potential obsolete stock', number(analysis.exposure.old_obsolete_quantity)], ['Value at risk', money(analysis.exposure.old_obsolete_value)],
      ]} /></Panel>
      <Panel title="Shortage risk"><DetailGrid pairs={[
        ['Current new-part stock', number(stock[1]?.on_hand)], ['Projected requirement', number(analysis.projection.reduce((sum, row) => sum + row.new_demand, 0))],
        ['Projected incoming supply', number(analysis.projection.reduce((sum, row) => sum + row.new_po_receipts, 0))],
        ['Peak projected shortage', number(analysis.new_shortage_quantity)],
        ['First shortage week', firstShortage ? date(firstShortage.starts) : analysis.new_shortage_quantity > 0 ? 'Unavailable' : 'None'],
        ['Shortage probability', new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 }).format(analysis.new_shortage_probability)],
      ]} /></Panel>
      <Panel title="Lead-time check"><DetailGrid pairs={[
        ['Required delivery date', date(item.proposed_effective_date)],
        ['First open PO delivery', date(schedules.filter(row => row.part_number === item.newPart && row.status === 'open' && Number(row.open_quantity) > 0)
          .map(row => String(row.due_date)).sort()[0])],
        ['Supplier lead-time feasibility', analysis.conflicts.find(row => row.rule_id === 'LEAD_TIME_EXCEEDS_EFFECTIVITY')?.message ?? 'No lead-time conflict recorded'],
      ]} /></Panel>
      <Panel title="Cost impact"><DetailGrid pairs={[
        ['Old-part unit price', typeof oldPrice === 'number' ? money(oldPrice) : 'Awaiting finance input'],
        ['New-part unit price', typeof newPrice === 'number' ? money(newPrice) : 'Awaiting finance input'],
        ['New-part excess value', money(analysis.exposure.new_excess_value)],
        ['Percentage difference', typeof oldPrice === 'number' && oldPrice > 0 && typeof newPrice === 'number'
          ? `${number((newPrice - oldPrice) / oldPrice * 100)}%` : 'Awaiting finance input'],
        ['Material value at risk', money(analysis.exposure.old_obsolete_value)],
      ]} /></Panel>
    </div>
  </div>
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
  const [prices, setPrices] = useState<Row[]>([])
  const [orders, setOrders] = useState<Row[]>([])
  const [restrictions, setRestrictions] = useState<Row[]>([])
  const [stock, setStock] = useState<{ on_hand: number; reserved: number }[]>([])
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
        Promise.all([resource.stock(oldId, signal), resource.stock(newId, signal)])
          .then(values => { if (!signal.aborted) setStock(values) }, fail)
        resource.restrictions(signal).then(value => { if (!signal.aborted) setRestrictions(value) }, fail)
      }
    }
    if (tab === 'impact' || tab === 'report') resource.dataset('price', overview.demo, signal)
      .then(value => { if (!signal.aborted) setPrices(value) }, fail)
    if (tab === 'impact') resource.dataset('po', overview.demo, signal)
      .then(value => { if (!signal.aborted) setOrders(value) }, fail)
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
    <div className="rounded-lg border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-start gap-3 p-4 sm:flex-nowrap">
        <div className="min-w-0 basis-full sm:flex-1">
          <div className="flex flex-wrap items-center gap-2"><strong className="text-xs text-brand-700">ECR-{item.id} · Revision {item.revision}</strong>
            <Badge value={item.priority} /><Badge value={item.status} /></div>
          <h2 className="mt-2 break-words text-base font-semibold">{item.title}</h2>
          <p className="mt-1 flex flex-wrap gap-x-4 text-sm text-slate-600"><span>{item.oldPart} → {item.newPart}</span>
            <span>Effective {date(item.proposed_effective_date)}</span><span>Requester: {item.requester}</span></p>
        </div>
      </div>
      <nav aria-label="ECR workspace" className="flex overflow-x-auto border-t border-slate-200 px-2 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
        {Object.entries(tabs).filter(([key]) => key !== 'decision' || showDecisionTab).map(([key, label]) => <NavLink key={key} to={ecrHref(item.id, key)}
          className={`whitespace-nowrap border-b-2 px-3 py-3 text-sm font-medium focus-visible:ring-2 focus-visible:ring-brand-500 ${key === tab ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-600 hover:text-brand-700'}`}>{label}</NavLink>)}
      </nav>
    </div>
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
      <Impact analysis={analysis} item={item} prices={prices} stock={stock} schedules={orders} status={status} refresh={refresh} />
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
