import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom'
import { api } from '../../api/client'
import { constraintTypes, datasets, errorMessage, resource } from '../../api/resource'
import type { ConstraintKind, Dataset, Overview, Report, Row } from '../../api/resource'
import Constraints from './Constraints'
import DatasetPage from './Datasets'
import { AnalysisList, EcrWorkspace } from './EcrWorkspace'
import { ActivityHistory, PlannerDecisions } from './History'
import { Dashboard, Queue, queueFilters } from './QueueDashboard'
import type { AnalysisJob } from './QueueDashboard'
import { ReportList } from './Reports'
import { Empty, ErrorBox, Icon, Loading, button, ecrHref, input, resourcePath, workspaceTypography } from './ui'

const showDashboard = false
const workspaceHome = showDashboard ? resourcePath : resourcePath + '/queue/all'

const navigation = [
  { label: 'Dashboard', icon: 'dashboard', to: '' },
  { label: 'ECR Queue', icon: 'queue', children: Object.entries(queueFilters).map(([key, label]) => ({ label, to: `/queue/${key}` })) },
  { label: 'Data Management', icon: 'data', children: Object.entries(datasets).map(([key, label]) => ({ label, to: `/data/${key}` })) },
  { label: 'Planning Constraints', icon: 'rules', children: Object.entries(constraintTypes).map(([key, label]) => ({ label, to: `/constraints/${key}` })) },
  { label: 'Impact Analysis', icon: 'analysis', to: '/impact-analysis' },
  { label: 'Resource Reports', icon: 'report', children: [{ label: 'All Reports', to: '/reports/all' }, { label: 'Draft Reports', to: '/reports/draft' }, { label: 'Submitted Reports', to: '/reports/submitted' }] },
  { label: 'Planner Decisions', icon: 'decision', to: '/planner-decisions' },
  { label: 'Activity History', icon: 'history', to: '/activity-history' },
].filter(item => showDashboard || item.to !== '')

const menuClasses = ({ isActive }: { isActive: boolean }) => `flex min-h-9 items-center gap-2 rounded-md px-2.5 text-sm
  focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white ${isActive ? 'bg-white/15 font-medium text-white' : 'text-blue-100 hover:bg-white/10'}`

function Search({ overview }: { overview: Overview | null }) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [po, setPo] = useState<Row[] | null>(null)
  const navigate = useNavigate()
  const q = query.trim().toLowerCase()
  const items = overview?.items.filter(item => `ecr-${item.id} ecr ${item.id} ${item.title} ${item.oldPart} ${item.newPart}`.toLowerCase().includes(q)) ?? []
  const parts = overview?.parts.filter(part => `${part.part_number} ${part.name}`.toLowerCase().includes(q)) ?? []
  const matchingOrders = [...new Set((po ?? []).map(line => String(line.po_number)))].filter(order => order.toLowerCase().includes(q))
  const results = q ? [
    ...items.slice(0, 4).map(item => ({ label: `ECR-${item.id} · ${item.title}`, to: ecrHref(item.id), kind: 'ECR' })),
    ...parts.slice(0, 3).map(part => ({ label: `${part.part_number} · ${part.name}`, to: `${resourcePath}/data/part-master?q=${encodeURIComponent(part.part_number)}`, kind: 'Part' })),
    ...matchingOrders.slice(0, 3).map(order => ({ label: order, to: `${resourcePath}/data/po?q=${encodeURIComponent(order)}`, kind: 'PO' })),
  ] : []
  function submit(event: FormEvent) {
    event.preventDefault()
    if (!q) return
    const fallback = q.startsWith('po') ? '/data/po' : '/queue/all'
    navigate(results[0]?.to ?? `${resourcePath}${fallback}?q=${encodeURIComponent(query.trim())}`)
    setOpen(false); setQuery('')
  }
  return <form role="search" onSubmit={submit} className="relative w-full min-w-0 sm:max-w-72 lg:max-w-96"
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false) }}
    onKeyDown={event => { if (event.key === 'Escape') setOpen(false) }}>
    <label className="sr-only" htmlFor="resource-global-search">Search ECRs, parts, or purchase orders</label>
    <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
    <input id="resource-global-search" autoComplete="off" className={`${input} pl-9`} placeholder="Search ECR, part, or PO" value={query}
      onChange={event => { setQuery(event.target.value); setOpen(true) }} onFocus={() => {
        setOpen(true)
        if (po === null && overview) void resource.dataset('po', overview.demo).then(setPo, () => setPo([]))
      }} />
    {open && q && <ul className="absolute right-0 top-full z-40 mt-1 max-h-72 w-full overflow-auto rounded-lg border border-slate-200 bg-white p-1 shadow-lg">
      {results.length ? results.map(result => <li key={result.to}><Link to={result.to} className="flex items-center gap-3 rounded px-2 py-2 text-sm hover:bg-brand-50 focus-visible:ring-2 focus-visible:ring-brand-500"
        onClick={() => { setQuery(''); setOpen(false) }}><span className="min-w-8 text-xs font-semibold text-brand-700">{result.kind}</span>
        <span className="truncate">{result.label}</span></Link></li>)
        : <li className="px-3 py-2 text-sm text-slate-600">Press Enter to search the full list.</li>}
    </ul>}
  </form>
}

function useNavigationTitle(path: string) {
  const relative = path.slice(resourcePath.length).replace(/\/$/, '')
  if (relative.startsWith('/ecrs/')) {
    const id = relative.split('/')[2]
    return { title: `ECR-${id}`, group: 'ECR Queue', trail: '/queue/all' }
  }
  for (const item of navigation) {
    if (item.to === relative) return { title: item.label, group: '', trail: '' }
    const child = item.children?.find(child => child.to === relative)
    if (child) return { title: child.label, group: item.label, trail: item.children?.[0]?.to ?? '' }
  }
  return { title: 'Resource Planning', group: '', trail: '' }
}

function QueueRoute({ overview, jobs }: { overview: Overview; jobs: Record<number, AnalysisJob> }) {
  const { filter = 'all' } = useParams()
  return filter in queueFilters ? <Queue key={filter} overview={overview} filter={filter} jobs={jobs} /> : <Navigate to="../all" replace />
}
function DatasetRoute({ overview, refresh }: { overview: Overview; refresh: () => void }) {
  const { kind = '' } = useParams()
  return Object.prototype.hasOwnProperty.call(datasets, kind)
    ? <DatasetPage key={kind} kind={kind as Dataset} demo={overview.demo} refresh={refresh} />
    : <Navigate to={resourcePath + '/data/bom'} replace />
}
function ConstraintRoute({ overview, refresh }: { overview: Overview; refresh: () => void }) {
  const { kind = '' } = useParams()
  return Object.prototype.hasOwnProperty.call(constraintTypes, kind)
    ? <Constraints key={kind} kind={kind as ConstraintKind} overview={overview} refresh={refresh} />
    : <Navigate to={resourcePath + '/constraints/blackout_window'} replace />
}
function ReportRoute({ overview }: { overview: Overview }) {
  const { status } = useParams()
  return status === 'all' || status === 'draft' || status === 'submitted' ? <ReportList key={status} overview={overview} status={status} />
    : <Navigate to={resourcePath + '/reports/draft'} replace />
}

export default function ResourceWorkspace({ subject }: { subject: string }) {
  const [collapsed, setCollapsed] = useState(false)
  const [folded, setFolded] = useState<Record<string, boolean>>({})
  const [overview, setOverview] = useState<Overview | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const [refreshing, setRefreshing] = useState(true)
  const [failure, setFailure] = useState('')
  const [jobs, setJobs] = useState<Record<number, AnalysisJob>>({})
  const [signingOut, setSigningOut] = useState(false)
  const location = useLocation()
  const workspaceScroll = useRef<HTMLDivElement>(null)
  const header = useNavigationTitle(location.pathname)
  const refresh = () => setRefreshKey(value => value + 1)
  useEffect(() => {
    if (location.pathname.startsWith(resourcePath + '/ecrs/')) workspaceScroll.current?.scrollTo(0, 0)
  }, [location.pathname])
  useEffect(() => {
    const controller = new AbortController()
    setFailure('')
    setRefreshing(true)
    resource.overview(controller.signal).then(value => {
      if (!controller.signal.aborted) setOverview(value)
    }, error => {
      if (!controller.signal.aborted) setFailure(errorMessage(error))
    }).finally(() => {
      if (!controller.signal.aborted) setRefreshing(false)
    })
    return () => controller.abort()
  }, [refreshKey])

  function rememberReport(report: Report) {
    setOverview(previous => previous ? {
      ...previous,
      reports: [report, ...previous.reports.filter(row => row.ecr_id !== report.ecr_id || row.revision !== report.revision)],
      items: previous.items.map(item => item.id === report.ecr_id && item.revision === report.revision ? { ...item, report } : item),
    } : null)
    refresh()
  }
  function rememberReviewStart(id: number, revision: number, startedAt: string) {
    setOverview(previous => previous && {
      ...previous,
      items: previous.items.map(item => item.id === id && item.revision === revision
        ? { ...item, resource_review_started_at: startedAt } : item),
    })
    refresh()
  }
  function setJob(id: number, job?: AnalysisJob) {
    setJobs(previous => {
      const next = { ...previous }
      if (job) next[id] = job
      else delete next[id]
      return next
    })
  }
  async function logout() {
    setSigningOut(true)
    try { await api.logout() } catch (error) { setFailure(errorMessage(error)); setSigningOut(false) }
  }
  return <div className={`flex h-screen min-h-0 bg-slate-100 text-slate-900 ${workspaceTypography.body}`}>
    <aside aria-label="Resource Planning sidebar" className={`flex shrink-0 flex-col bg-brand-900 text-white ${collapsed ? 'w-14' : 'w-52 xl:w-64'}`}>
      <div className={`flex items-center border-b border-white/10 ${collapsed ? 'justify-center p-3' : 'justify-between gap-3 px-4 py-4'}`}>
        <div className="flex items-center gap-3">
          {collapsed ? (
            <button type="button" aria-label="Expand sidebar" onClick={() => setCollapsed(!collapsed)}
              className="rounded-md hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white"><Icon name="menu" className="h-5 w-5" /></button>
          ) : (
            <>
              <span><Icon name="factory" className="h-5 w-5" /></span>
              <div><div className="text-base font-semibold">ECM Platform</div><div className="text-xs text-blue-100">Resource Manager</div></div>
            </>
          )}
        </div>
        {!collapsed && (
          <button type="button" aria-label="Collapse sidebar" onClick={() => setCollapsed(!collapsed)}
            className="rounded-md p-2 text-white hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white"><Icon name="menu" className="h-4 w-4" /></button>
        )}
      </div>
      <nav aria-label="Resource Planning navigation" className="min-h-0 flex-1 overflow-y-auto p-2 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
        {navigation.map(item => item.children ? <div key={item.label} className="mb-1">
          <button type="button" title={collapsed ? item.label : undefined} aria-label={item.label}
            aria-expanded={!collapsed && !(folded[item.label] ?? false)}
            className={`flex min-h-9 w-full items-center gap-2 rounded-md px-2.5 font-medium text-white hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white ${header.group === item.label ? 'bg-white/10' : ''}`}
            onClick={() => { if (collapsed) setCollapsed(false); setFolded(state => ({ ...state, [item.label]: collapsed ? false : !state[item.label] })) }}>
            <Icon name={item.icon} />{!collapsed && <><span className="flex-1 text-left">{item.label}</span>
              <Icon name="chevron" className={`h-3 w-3 ${folded[item.label] ? '' : 'rotate-90'}`} /></>}
          </button>
          {!collapsed && !folded[item.label] && <div className="ml-4 border-l border-white/20 pl-1.5">
            {item.children.map(child => <NavLink end key={child.to} to={resourcePath + child.to} className={menuClasses}>{child.label}</NavLink>)}
          </div>}
        </div> : <NavLink end key={item.label} title={collapsed ? item.label : undefined} aria-label={item.label}
          to={resourcePath + item.to} className={menuClasses}><Icon name={item.icon} />{!collapsed && item.label}</NavLink>)}
      </nav>
      <div className="border-t border-white/10 p-2">
        <button type="button" aria-label="Logout" title={collapsed ? 'Logout' : undefined} disabled={signingOut}
          className="flex min-h-10 w-full items-center gap-2 rounded-md px-2.5 text-blue-100 hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white"
          onClick={() => void logout()}><Icon name="logout" />{!collapsed && (signingOut ? 'Signing out…' : 'Logout')}</button>
      </div>
    </aside>
    <div ref={workspaceScroll} className="flex min-w-0 flex-1 flex-col overflow-y-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 lg:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <div className="min-w-0">
            <nav aria-label="Breadcrumb" className={`flex flex-wrap items-center gap-1 text-slate-500 ${workspaceTypography.breadcrumb}`}>
              <Link to={workspaceHome} className="hover:text-brand-700">Resource Planning</Link>
              {header.group && <><Icon name="chevron" className="h-3 w-3" /><Link to={resourcePath + header.trail} className="hover:text-brand-700">{header.group}</Link></>}
            </nav>
            <h1 className={`truncate ${workspaceTypography.title}`}>{header.title}</h1>
          </div>
        </div>
        <div className="ml-auto flex w-full min-w-0 items-center justify-end gap-2 sm:w-96 lg:w-[30rem]">
          <button type="button" className={`${button} shrink-0`} onClick={refresh} disabled={refreshing} aria-busy={refreshing}>
            {refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
          <Search overview={overview} />
        </div>
      </header>
      <main id="resource-content" className="flex-1 p-4 lg:p-6">
        <div className="space-y-4">
          {failure && <ErrorBox text={failure} retry={refresh} />}
          {!overview && !failure && <Loading label="Loading Resource Planning" />}
          {overview?.demo && <div role="status" className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            Preview data. The Resource workspace API is unavailable. Changes are disabled.
          </div>}
          {overview && <Routes>
            <Route index element={showDashboard ? <Dashboard overview={overview} /> : <Navigate to={workspaceHome} replace />} />
            <Route path="queue/:filter" element={<QueueRoute overview={overview} jobs={jobs} />} />
            <Route path="data/:kind" element={<DatasetRoute overview={overview} refresh={refresh} />} />
            <Route path="constraints/:kind" element={<ConstraintRoute overview={overview} refresh={refresh} />} />
            <Route path="impact-analysis" element={<AnalysisList overview={overview} jobs={jobs} />} />
            <Route path="reports/:status" element={<ReportRoute overview={overview} />} />
            <Route path="planner-decisions" element={<PlannerDecisions overview={overview} />} />
            <Route path="activity-history" element={<ActivityHistory activities={overview.activities} />} />
            <Route path="ecrs/:id/:tab" element={<EcrWorkspace overview={overview} subject={subject} jobs={jobs}
              setJob={setJob} refresh={refresh} onReport={rememberReport} onReviewStarted={rememberReviewStart} />} />
            <Route path="ecrs/:id" element={<Navigate to="overview" replace />} />
            <Route path="*" element={<Empty action={<Link to={workspaceHome} className="text-brand-700 underline">{showDashboard ? 'Return to Dashboard' : 'Return to ECR Queue'}</Link>}>
              This Resource Planning page is unavailable.</Empty>} />
          </Routes>}
        </div>
      </main>
    </div>
  </div>
}
