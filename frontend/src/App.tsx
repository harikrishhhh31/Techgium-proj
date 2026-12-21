import { useEffect, useState } from 'react'
import { Link, Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom'
import { api, ApiError } from './api/client'
import type { WorkspaceRole } from './api/client'
import Dashboard from './pages/Dashboard'
import ChangeControl from './pages/ChangeControl'
import DraftRequests from './pages/DraftRequests'
import FeedbackDecisions from './pages/FeedbackDecisions'
import MaterialPlanning from './pages/MaterialPlanning'
import ResourcePlanning from './pages/ResourcePlanning'
import ECRDetail from './pages/ECRDetail'
import DecisionLog from './pages/DecisionLog'
import WorkspaceDashboard, { workspaces } from './pages/WorkspaceDashboard'
import { ReadOnlyDatasets } from './pages/resource/Datasets'
import ResourceWorkspace from './pages/resource/ResourceWorkspace'
import PlannerWorkspace from './pages/planner/PlannerWorkspace'
import ResourceManagerDocs from './pages/docs/ResourceManagerDocs'
import { Icon, workspaceTypography } from './pages/resource/ui'

const docsMode = typeof window !== 'undefined' && (window.location.hostname.startsWith('docs.') || window.location.pathname.startsWith('/docs'))

const nav = [
  { to: '/dashboard', label: 'Executive Dashboard', icon: 'dashboard' },
  { to: '/change-control', label: 'Change Control', icon: 'plus' },
  { to: '/material-planning', label: 'Material Planning', icon: 'data' },
  { to: '/resource-planning', label: 'Resource Planning', icon: 'factory' },
  { to: '/decisions', label: 'Decision Log', icon: 'history' },
]

function DocsRoutes() {
  return <Routes>
    <Route path="/" element={<ResourceManagerDocs />} />
    <Route path="/docs" element={<ResourceManagerDocs />} />
    <Route path="/docs/resource-manager" element={<ResourceManagerDocs />} />
    <Route path="*" element={<Navigate to="/" replace />} />
  </Routes>
}

function MainApp() {
  const [sessionState, setSessionState] = useState<'checking' | 'allowed' | 'denied' | 'unavailable'>('checking')
  const [workspace, setWorkspace] = useState<WorkspaceRole | null>(null)
  const [subject, setSubject] = useState('')
  const [collapsed, setCollapsed] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    api.session(controller.signal).then(
      session => {
        if (!controller.signal.aborted) {
          const role = session.roles[0]
          setWorkspace(session.workspace_role ?? (session.roles.length === 1 && (role === 'resource_manager' || role === 'change_manager')
            ? role : null))
          setSubject(session.sub)
          setSessionState(session.roles.length ? 'allowed' : 'denied')
        }
      },
      error => {
        if (controller.signal.aborted || (error instanceof ApiError && error.status === 401)) return
        setSessionState(error instanceof ApiError && error.status === 403 ? 'denied' : 'unavailable')
      },
    )
    return () => controller.abort()
  }, [])

  if (sessionState !== 'allowed') {
    return (
      <main className="min-h-screen bg-slate-100 p-6 text-sm text-slate-900">
        {sessionState === 'checking' && <p role="status">Checking your session…</p>}
        {sessionState === 'denied' && <p role="alert">Your account cannot access this workspace.</p>}
        {sessionState === 'unavailable' && <p role="alert">Sign-in is unavailable. Try reloading the page.</p>}
      </main>
    )
  }

  if (workspace === 'resource_manager') {
    return <Routes>
      <Route path="/" element={<Navigate to="/resource-planning" replace />} />
      <Route path="/resource-planning/*" element={<ResourceWorkspace subject={subject} />} />
      <Route path="/dashboard" element={<Dashboard />} />
      <Route path="/change-control" element={<ChangeControl />} />
      <Route path="/material-planning" element={<MaterialPlanning />} />
      <Route path="/ecr/:id" element={<ECRDetail />} />
      <Route path="/decisions" element={<DecisionLog />} />
      <Route path="*" element={<Navigate to="/resource-planning" replace />} />
    </Routes>
  }

  if (workspace === 'planner') {
    return <Routes>
      <Route path="/" element={<Navigate to="/planner" replace />} />
      <Route path="/planner/*" element={<PlannerWorkspace subject={subject} />} />
      <Route path="/dashboard" element={<Dashboard />} />
      <Route path="/change-control" element={<ChangeControl />} />
      <Route path="/material-planning" element={<MaterialPlanning />} />
      <Route path="/resource-planning" element={<ResourcePlanning />} />
      <Route path="/ecr/:id" element={<ECRDetail />} />
      <Route path="/decisions" element={<DecisionLog />} />
      <Route path="*" element={<Navigate to="/planner" replace />} />
    </Routes>
  }

  const visibleNav = workspace === 'change_manager'
    ? [
        { to: '/change-control', label: 'New ECR', icon: 'plus' },
        { to: '/my-ecrs', label: 'My ECRs', icon: 'file' },
        { to: '/feedback-decisions', label: 'Feedback & Decisions', icon: 'feedback' },
      ]
    : nav

  const navItems = workspace ? [{ to: '/', label: workspaces[workspace].title, icon: 'dashboard' }, ...visibleNav] : visibleNav
  const location = useLocation()
  const fromPath = (location.pathname.split('/').filter(Boolean).pop() ?? '').replace(/-/g, ' ')
    .replace(/\b\w/g, letter => letter.toUpperCase())
  const pageTitle = navItems.find(item => item.to === location.pathname)?.label
    ?? (location.pathname.startsWith('/ecr/') ? 'ECR details' : fromPath || 'Dashboard')
  const rootLabel = workspace ? workspaces[workspace].title : 'Home'

  return (
    <div className={`flex h-screen min-h-0 bg-slate-100 text-slate-900 ${workspaceTypography.body}`}>
      <aside aria-label="Main sidebar" className={`flex shrink-0 flex-col bg-brand-900 text-white ${collapsed ? 'w-14' : 'w-52 xl:w-64'}`}>
        <div className={`flex items-center border-b border-white/10 ${collapsed ? 'justify-center p-3' : 'justify-between gap-3 px-4 py-4'}`}>
          <div className="flex items-center gap-3">
            {collapsed ? (
              <button type="button" aria-label="Expand sidebar" onClick={() => setCollapsed(false)}
                className="rounded-md hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white"><Icon name="menu" className="h-5 w-5" /></button>
            ) : (
              <>
                <span><Icon name="dashboard" className="h-5 w-5" /></span>
                <div><div className="text-base font-semibold">ECM Platform</div><div className="text-xs text-blue-100">Change Management</div></div>
              </>
            )}
          </div>
          {!collapsed && (
            <button type="button" aria-label="Collapse sidebar" onClick={() => setCollapsed(true)}
              className="rounded-md p-2 text-white hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white"><Icon name="menu" className="h-4 w-4" /></button>
          )}
        </div>
        <nav aria-label="Main navigation" className="min-h-0 flex-1 overflow-y-auto p-2 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
          {navItems.map(n => (
            <NavLink key={n.to} to={n.to} end={n.to === '/'} title={collapsed ? n.label : undefined} aria-label={n.label}
              className={({isActive}) => `flex min-h-9 items-center gap-2 rounded-md px-2.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white ${isActive ? 'bg-white/15 font-medium text-white' : 'text-blue-100 hover:bg-white/10'}`}>
              <Icon name={n.icon} className="h-4 w-4 shrink-0" />
              {!collapsed && n.label}
            </NavLink>
          ))}
        </nav>
        <div className="border-t border-white/10 p-2">
          <button
            type="button"
            aria-label="Sign out"
            title={collapsed ? 'Sign out' : undefined}
            className="flex min-h-10 w-full items-center gap-2 rounded-md px-2.5 text-blue-100 hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            onClick={() => { setSessionState('checking'); api.logout().catch(() => setSessionState('unavailable')) }}
          >
            <Icon name="logout" className="h-4 w-4 shrink-0" />
            {!collapsed && 'Sign out'}
          </button>
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col overflow-y-auto">
        <header className="sticky top-0 z-10 shrink-0 border-b border-slate-200 bg-white px-4 py-3 lg:px-6">
          {pageTitle !== rootLabel && (
            <nav aria-label="Breadcrumb" className={`flex flex-wrap items-center gap-1 text-slate-500 ${workspaceTypography.breadcrumb}`}>
              <Link to="/" className="hover:text-brand-700">{rootLabel}</Link>
              <Icon name="chevron" className="h-3 w-3" /><span>{pageTitle}</span>
            </nav>
          )}
          <h1 className={`truncate ${workspaceTypography.title}`}>{pageTitle}</h1>
        </header>
        <main className="flex-1 p-4 lg:p-6">
          <Routes>
            <Route path="/" element={workspace ? <WorkspaceDashboard role={workspace} /> : <Dashboard />} />
            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/change-control" element={<ChangeControl />} />
            <Route path="/my-ecrs" element={<DraftRequests />} />
            <Route path="/feedback-decisions" element={<FeedbackDecisions />} />
            <Route path="/material-planning" element={<MaterialPlanning />} />
            <Route path="/resource-planning" element={<ResourcePlanning />} />
            {workspace === 'change_manager' && <Route path="/resource-planning/data/:kind?" element={<ReadOnlyDatasets />} />}
            <Route path="/ecr/:id" element={<ECRDetail />} />
            <Route path="/decisions" element={<DecisionLog />} />
          </Routes>
        </main>
      </div>
    </div>
  )
}

export default function App() {
  if (docsMode) return <DocsRoutes />
  return <MainApp />
}

