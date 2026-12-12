import { NavLink, Route, Routes } from 'react-router-dom'
import Dashboard from './pages/Dashboard'
import ChangeControl from './pages/ChangeControl'
import MaterialPlanning from './pages/MaterialPlanning'
import ResourcePlanning from './pages/ResourcePlanning'
import ECRDetail from './pages/ECRDetail'
import DecisionLog from './pages/DecisionLog'

const nav = [
  { to: '/', label: 'Executive Dashboard' },
  { to: '/change-control', label: 'Change Control' },
  { to: '/material-planning', label: 'Material Planning' },
  { to: '/resource-planning', label: 'Resource Planning' },
  { to: '/decisions', label: 'Decision Log' },
]

export default function App() {
  return (
    <div className="min-h-screen flex bg-slate-100 text-slate-900">
      <aside className="w-64 bg-brand-900 text-white flex flex-col">
        <div className="px-5 py-5 border-b border-white/10">
          <div className="text-xs uppercase tracking-widest text-blue-200">TECHgium</div>
          <div className="text-lg font-semibold leading-tight mt-1">Engineering Change Management</div>
          <div className="text-xs text-blue-200 mt-2">AI-driven material & sourcing decisions</div>
        </div>
        <nav className="p-3 space-y-1 flex-1">
          {nav.map(n => (
            <NavLink key={n.to} to={n.to} end={n.to === '/'}
              className={({isActive}) => `block px-3 py-2 rounded-md text-sm ${isActive ? 'bg-white/15 text-white' : 'text-blue-100 hover:bg-white/10'}`}>
              {n.label}
            </NavLink>
          ))}
        </nav>
        <div className="p-4 text-xs text-blue-200 border-t border-white/10">
          Synthetic demo data. Deterministic engines + AI explanations.
        </div>
      </aside>
      <main className="flex-1 min-w-0">
        <header className="bg-white border-b px-6 py-4 flex items-center justify-between">
          <div>
            <h1 className="text-xl font-semibold">Resilient Material & Sourcing Decisions</h1>
            <p className="text-sm text-slate-500">Change Control - Material Planning - Resource Planning</p>
          </div>
          <div className="text-xs text-slate-500">API: /api</div>
        </header>
        <div className="p-6">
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

