import { NavLink, Route, Routes } from 'react-router-dom'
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

export default function App() {
  return (
    <div className="min-h-screen flex bg-[#eef2f7] text-slate-900">
      <aside className="hidden md:flex md:w-[264px] bg-steel-950 text-white flex-col border-r border-white/5 shrink-0">
        <div className="px-4 pt-5 pb-4 border-b border-white/10">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-md bg-brand-600 flex items-center justify-center shadow-lg shadow-brand-950/40">
              <ShieldAlert size={18} className="text-white" />
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-[0.24em] text-slate-400">TECHgium</div>
              <div className="text-[13px] font-semibold leading-tight mt-0.5 text-white">Engineering Change Control</div>
            </div>
          </div>
        </div>

        <nav className="px-2 py-3 space-y-0.5 flex-1">
          <div className="px-3 pb-2 text-[10px] uppercase tracking-[0.18em] text-slate-500">Workspaces</div>
          {nav.map(n => {
            const Icon = n.icon
            return (
              <NavLink key={n.to} to={n.to} end={n.to === '/'}
                className={({ isActive }) => `group flex items-center gap-2.5 pl-2.5 pr-2 py-2 rounded-md border-l-2 transition-colors ${isActive ? 'border-brand-400 bg-white/[0.07] text-white' : 'border-transparent text-slate-300 hover:bg-white/[0.04] hover:text-white'}`}>
                {({ isActive }) => (
                  <>
                    <Icon size={16} className={`shrink-0 ${isActive ? 'text-brand-300' : 'text-slate-500 group-hover:text-slate-300'}`} />
                    <div className="min-w-0">
                      <div className={`text-[13px] leading-tight ${isActive ? 'font-semibold' : 'font-medium'}`}>{n.label}</div>
                      <div className="text-[10.5px] text-slate-500 leading-tight mt-0.5 truncate">{n.desc}</div>
                    </div>
                  </>
                )}
              </NavLink>
            )
          })}
        </nav>

        <div className="px-4 py-3 border-t border-white/10 space-y-1">
          <div className="text-[10px] uppercase tracking-[0.16em] text-slate-500">Environment</div>
          <div className="text-[11px] text-slate-300">Local Docker / Dev stack</div>
          <div className="text-[10.5px] text-slate-500 leading-snug">Synthetic demo data. INR display with stored FX metadata.</div>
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
                className={({ isActive }) => `whitespace-nowrap px-3 py-1.5 rounded-md text-xs font-medium ${isActive ? 'bg-white/15 text-white' : 'text-slate-300 hover:bg-white/10'}`}>
                {n.label}
              </NavLink>
            ))}
          </nav>
        </div>

        <header className="bg-white/90 backdrop-blur border-b border-slate-200 px-4 md:px-6 py-3 flex items-center justify-between sticky top-0 z-10">
          <div className="min-w-0">
            <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-400">TECHgium Platform</div>
            <div className="text-[13px] font-medium text-slate-700 leading-tight mt-0.5 truncate">Engineering change decision support</div>
          </div>
          <div className="flex items-center gap-3">
            <div className="text-[11px] text-slate-500 hidden lg:block">Deterministic engines · human approval</div>
            <div className="h-5 w-px bg-slate-200 hidden lg:block" />
            <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
              <span className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-500"></span>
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