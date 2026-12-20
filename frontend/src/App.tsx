import { useEffect, useState } from 'react'
import { Navigate, NavLink, Route, Routes } from 'react-router-dom'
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
import { Icon } from './pages/resource/ui'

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
        { to: '/resource-planning/data', label: 'Data Management', icon: 'database' },
      ]
    : nav

  return (
    <div className="min-h-screen flex bg-slate-100 text-slate-900">
      <aside className="sticky top-0 h-screen w-64 shrink-0 bg-brand-900 text-white flex flex-col">
        <div className="px-5 py-5 border-b border-white/10">
          <div className="text-xs uppercase tracking-widest text-blue-200">TECHgium</div>
          <div className="text-lg font-semibold leading-tight mt-1">Engineering Change Management</div>
          <div className="text-xs text-blue-200 mt-2">AI-driven material & sourcing decisions</div>
        </div>
        <nav className="p-3 space-y-1 flex-1 overflow-y-auto">
          {(workspace ? [{ to: '/', label: workspaces[workspace].title, icon: 'dashboard' }, ...visibleNav] : visibleNav).map(n => (
            <NavLink key={n.to} to={n.to} end={n.to === '/'}
              className={({isActive}) => `flex items-center gap-3 px-3 py-2 rounded-md text-sm ${isActive ? 'bg-white/15 text-white' : 'text-blue-100 hover:bg-white/10'}`}>
              <Icon name={n.icon} className="h-4 w-4 shrink-0" />
              {n.label}
            </NavLink>
          ))}
        </nav>
        <div className="p-3 border-t border-white/10">
          <button
            type="button"
            className="flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm text-blue-100 hover:bg-white/10"
            onClick={() => { setSessionState('checking'); api.logout().catch(() => setSessionState('unavailable')) }}
          >
            <Icon name="logout" className="h-4 w-4 shrink-0" />
            Sign out
          </button>
        </div>
      </aside>
      <main className="flex-1 min-w-0">
        <header className="bg-white border-b px-6 py-4">
          <div>
            <h1 className="text-xl font-semibold">Resilient Material & Sourcing Decisions</h1>
            <p className="text-sm text-slate-500">Change Control - Material Planning - Resource Planning</p>
          </div>
        </header>
        <div className="p-6">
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
        </div>
      </main>
    </div>
  )
}

export default function App() {
  if (docsMode) return <DocsRoutes />
  return <MainApp />
}

