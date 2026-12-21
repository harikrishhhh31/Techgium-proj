import { useState } from "react"
import Inbox from "./Inbox"
import ChangeReview from "./ChangeReview"
import MaterialPlanningView from "./MaterialPlanningView"
import { api } from "../../api/client"
import { Icon } from "../resource/ui"

type Screen = "inbox" | "review" | "materials"

const nav = [
  { id: "inbox" as const, label: "Planner Inbox", icon: "queue" },
  { id: "review" as const, label: "Change Review", icon: "analysis" },
  { id: "materials" as const, label: "Material Planning", icon: "data" },
]

export default function PlannerWorkspace({ subject }: { subject?: string }) {
  const [screen, setScreen] = useState<Screen>("inbox")
  const [selectedEcr, setSelectedEcr] = useState<number | null>(null)
  const [collapsed, setCollapsed] = useState(false)

  const openReview = (id: number) => { setSelectedEcr(id); setScreen("review") }

  return <div className="flex h-screen min-h-0 bg-slate-100 text-sm text-slate-900">
    <aside aria-label="Planner sidebar" className={`flex shrink-0 flex-col bg-brand-900 text-white ${collapsed ? 'w-14' : 'w-52 xl:w-64'}`}>
      <div className={`flex items-center border-b border-white/10 ${collapsed ? 'justify-center p-3' : 'justify-between gap-3 px-4 py-4'}`}>
        <div className="flex items-center gap-3">
          {collapsed ? (
            <button type="button" aria-label="Expand sidebar" onClick={() => setCollapsed(false)}
              className="rounded-md hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white"><Icon name="menu" className="h-5 w-5" /></button>
          ) : (
            <>
              <span><Icon name="analysis" className="h-5 w-5" /></span>
              <div><div className="text-base font-semibold">ECM Platform</div><div className="text-xs text-blue-100">Planner Workspace</div></div>
            </>
          )}
        </div>
        {!collapsed && (
          <button type="button" aria-label="Collapse sidebar" onClick={() => setCollapsed(true)}
            className="rounded-md p-2 text-white hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white"><Icon name="menu" className="h-4 w-4" /></button>
        )}
      </div>
      <nav aria-label="Planner screens" className="min-h-0 flex-1 overflow-y-auto p-2 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
        {nav.map(n => <button key={n.id} type="button" onClick={() => setScreen(n.id)}
          title={collapsed ? n.label : undefined} aria-label={n.label}
          className={`flex min-h-9 w-full items-center gap-2 rounded-md px-2.5 text-sm text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white ${screen === n.id ? 'bg-white/15 font-medium text-white' : 'text-blue-100 hover:bg-white/10'}`}
          aria-current={screen === n.id ? "page" : undefined}>
          <Icon name={n.icon} className="h-4 w-4 shrink-0" />
          {!collapsed && <>{n.label}{n.id === "review" && selectedEcr ? ` (ECR-${selectedEcr})` : ""}</>}
        </button>)}
      </nav>
      <div className="border-t border-white/10 p-2">
        <button type="button" aria-label="Sign out" title={collapsed ? 'Sign out' : undefined}
          onClick={() => { api.logout().catch(() => {}) }}
          className="flex min-h-10 w-full items-center gap-2 rounded-md px-2.5 text-blue-100 hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">
          <Icon name="logout" className="h-4 w-4 shrink-0" />
          {!collapsed && 'Sign out'}
        </button>
      </div>
    </aside>
    <main className="flex-1 min-w-0 overflow-y-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
      <header className="bg-white border-b px-6 py-4">
        <h1 className="text-xl font-semibold">Planning Decisions</h1>
        <p className="text-sm text-slate-500">Planner module{subject ? ` · Signed in as ${subject}` : ""}</p>
      </header>
      <div className="p-6 space-y-4">
        {screen === "inbox" && <Inbox onOpen={openReview} />}
        {screen === "review" && (selectedEcr
          ? <ChangeReview ecrId={selectedEcr} onBack={() => setScreen("inbox")} />
          : <div className="rounded-lg border bg-white p-6 text-sm text-slate-600">Select an ECR from the inbox to review. <button className="text-brand-700 underline" onClick={() => setScreen("inbox")}>Go to inbox</button></div>)}
        {screen === "materials" && <MaterialPlanningView />}
      </div>
    </main>
  </div>
}
