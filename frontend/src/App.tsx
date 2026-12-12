import { NavLink, Route, Routes, useLocation } from 'react-router-dom'
import { LayoutDashboard, GitPullRequestArrow, Boxes, Factory, ClipboardCheck, ShieldAlert } from 'lucide-react'
import Dashboard from './pages/Dashboard'
import ChangeControl from './pages/ChangeControl'
import MaterialPlanning from './pages/MaterialPlanning'
import ResourcePlanning from './pages/ResourcePlanning'
import ECRDetail from './pages/ECRDetail'
import DecisionLog from './pages/DecisionLog'

const nav = [
  { to: '/', label: 'Command Center', icon: LayoutDashboard, desc: 'Operational overview' },
  { to: '/change-control', label: 'Change Control', icon: GitPullRequestArrow, desc: 'ECR intake & tracking' },
  { to: '/material-planning', label: 'Material Planning', icon: Boxes, desc: 'Inventory & demand' },
  { to: '/resource-planning', label: 'Resource Planning', icon: Factory, desc: 'Capacity & suppliers' },
  { to: '/decisions', label: 'Decision Log', icon: ClipboardCheck, desc: 'Audit & outcomes' },
]

function titleFor(pathname: string) {
  if (pathname === '/') return 'Command Center'
  if (pathname.startsWith('/change-control')) return 'Change Control'
  if (pathname.startsWith('/material-planning')) return 'Material Planning'
  if (pathname.startsWith('/resource-planning')) return 'Resource Planning'
  if (pathname.startsWith('/decisions')) return 'Decision Log'
  if (pathname.startsWith('/ecr/')) return 'ECR Impact & Decision Workspace'
  return 'TECHgium'
}

export default function App() {
  const location = useLocation()
  return (
    <div className="min-h-screen flex bg-[#eef2f7] text-slate-900">
      <aside className="hidden md:flex md:w-[280px] bg-steel-950 text-white flex-col border-r border-white/5 shrink-0">
        <div className="px-5 py-5 border-b border-white/10">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-lg bg-brand-600 flex items-center justify-center shadow-lg shadow-brand-900/30">
              <ShieldAlert size={20} className="text-white" />
            </div>
            <div>
              <div className="text-[11px] uppercase tracking-[0.22em] text-slate-400">TECHgium</div>
              <div className="text-sm font-semibold leading-tight mt-0.5 text-white">Engineering Change Control</div>
            </div>
          </div>
          <div className="mt-4 text-xs text-slate-400 leading-relaxed">
            Industrial Intelligence Control Tower for material, sourcing, and change-impact decisions.
          </div>
        </div>

        <nav className="p-3 space-y-1 flex-1">
          <div className="px-3 py-2 text-[11px] uppercase tracking-[0.18em] text-slate-500">Workspaces</div>
          {nav.map(n => {
            const Icon = n.icon
            return (
              <NavLink key={n.to} to={n.to} end={n.to === '/'}
                className={({ isActive }) => `flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-colors ${isActive ? 'bg-white/10 text-white ring-1 ring-white/10' : 'text-slate-300 hover:bg-white/5 hover:text-white'}`}>
                <Icon size={17} className="shrink-0 opacity-90" />
                <div>
                  <div className="font-medium">{n.label}</div>
                  <div className="text-[11px] text-slate-400">{n.desc}</div>
                </div>
              </NavLink>
            )
          })}
        </nav>

        <div className="p-4 border-t border-white/10 space-y-2">
          <div className="text-[11px] uppercase tracking-[0.16em] text-slate-500">Environment</div>
          <div className="text-xs text-slate-300">Local Docker / Dev stack</div>
          <div className="text-[11px] text-slate-500 leading-relaxed">Demo data is synthetic and labeled. Financials shown in INR with stored FX metadata.</div>
        </div>
      </aside>

      <main className="flex-1 min-w-0">
        <div className="md:hidden bg-steel-950 text-white">
          <div className="flex items-center gap-2 px-4 py-3">
            <div className="h-8 w-8 rounded-md bg-brand-600 flex items-center justify-center">
              <ShieldAlert size={16} />
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-[0.22em] text-slate-400">TECHgium</div>
              <div className="text-sm font-semibold leading-tight">Engineering Change Control</div>
            </div>
          </div>
          <nav className="flex gap-1 px-2 pb-2 overflow-x-auto">
            {nav.map(n => (
              <NavLink key={n.to} to={n.to} end={n.to === '/'}
                className={({ isActive }) => `whitespace-nowrap px-3 py-2 rounded-md text-xs font-medium ${isActive ? 'bg-white/15 text-white' : 'text-slate-300 hover:bg-white/10'}`}>
                {n.label}
              </NavLink>
            ))}
          </nav>
        </div>
        <header className="bg-white/90 backdrop-blur border-b border-slate-200 px-4 md:px-6 py-4 flex items-center justify-between sticky top-0 z-10">
          <div>
            <div className="text-xs text-slate-500 uppercase tracking-[0.16em]">TECHgium Platform</div>
            <h1 className="text-lg font-semibold text-slate-900 mt-0.5">{titleFor(location.pathname)}</h1>
          </div>
          <div className="flex items-center gap-4">
            <div className="text-right hidden sm:block">
              <div className="text-xs text-slate-500">Decision principle</div>
              <div className="text-xs font-medium text-slate-700">Deterministic engines + human approval</div>
            </div>
            <div className="h-8 w-px bg-slate-200 hidden sm:block" />
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <span className="inline-block h-2 w-2 rounded-full bg-emerald-500"></span>
              API /api
            </div>
          </div>
        </header>

        <div className="p-4 md:p-6 max-w-[1800px]">
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/change-control" element={<ChangeControl />} />
            <Route path="/material-planning" element={<MaterialPlanning />} />
            <Route path="/resource-planning" element={<ResourcePlanning />} />
            <Route path="/ecr/:id" element={<ECRDetail />} />
            <Route path="/decisions" element={<DecisionLog />} />
          </Routes>
        </div>
      </main>
    </div>
  )
}