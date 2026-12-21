import { useState } from "react"
import Inbox from "./Inbox"
import ChangeReview from "./ChangeReview"
import MaterialPlanningView from "./MaterialPlanningView"
<<<<<<< HEAD
import DocumentExtract from "./DocumentExtract"
=======
import { api } from "../../api/client"
import { Icon } from "../resource/ui"
>>>>>>> 4dc1764056e44b46a949a66013e95392ec3047f7

type Screen = "inbox" | "review" | "materials" | "extract"

const nav = [
  { id: "inbox" as const, label: "Planner Inbox", icon: "queue" },
  { id: "review" as const, label: "Change Review", icon: "analysis" },
  { id: "materials" as const, label: "Material Planning", icon: "data" },
]

export default function PlannerWorkspace({ subject }: { subject?: string }) {
  const [screen, setScreen] = useState<Screen>("inbox")
  const [selectedEcr, setSelectedEcr] = useState<number | null>(null)

  const openReview = (id: number) => { setSelectedEcr(id); setScreen("review") }
<<<<<<< HEAD
  const nav = [
    { id: "inbox" as const, label: "Planner Inbox" },
    { id: "review" as const, label: "Change Review" },
    { id: "extract" as const, label: "Document Extract" },
    { id: "materials" as const, label: "Material Planning" },
  ]
=======
>>>>>>> 4dc1764056e44b46a949a66013e95392ec3047f7

  return <div className="min-h-screen flex bg-slate-100 text-slate-900">
    <aside className="sticky top-0 h-screen w-64 shrink-0 bg-brand-900 text-white flex flex-col">
      <div className="px-5 py-5 border-b border-white/10">
        <div className="text-xs uppercase tracking-widest text-blue-200">TECHgium</div>
        <div className="text-lg font-semibold leading-tight mt-1">ECM Platform</div>
        <div className="text-xs text-blue-200 mt-2">Planner Workspace</div>
      </div>
<<<<<<< HEAD
      {subject && <div className="text-sm text-slate-500">Signed in as {subject}</div>}
    </div>
    <nav aria-label="Planner screens" className="flex flex-wrap gap-2 border-b pb-3">
      {nav.map(n => <button key={n.id} type="button" onClick={() => setScreen(n.id)}
        className={`rounded-md px-3 py-2 text-sm font-medium ${screen === n.id ? "bg-brand-600 text-white" : "border bg-white text-slate-700 hover:bg-slate-50"}`}
        aria-current={screen === n.id ? "page" : undefined}>
        {n.label}{n.id === "review" && selectedEcr ? ` (ECR-${selectedEcr})` : ""}
      </button>)}
    </nav>

    {screen === "inbox" && <Inbox onOpen={openReview} />}
    {screen === "review" && (selectedEcr
      ? <ChangeReview ecrId={selectedEcr} onBack={() => setScreen("inbox")} />
      : <div className="rounded-lg border bg-white p-6 text-sm text-slate-600">Select an ECR from the inbox to review. <button className="text-brand-700 underline" onClick={() => setScreen("inbox")}>Go to inbox</button></div>)}
    {screen === "extract" && <DocumentExtract />}
    {screen === "materials" && <MaterialPlanningView />}
=======
      <nav aria-label="Planner screens" className="p-3 space-y-1 flex-1 overflow-y-auto">
        {nav.map(n => <button key={n.id} type="button" onClick={() => setScreen(n.id)}
          className={`flex w-full items-center gap-3 px-3 py-2 rounded-md text-sm text-left ${screen === n.id ? "bg-white/15 text-white" : "text-blue-100 hover:bg-white/10"}`}
          aria-current={screen === n.id ? "page" : undefined}>
          <Icon name={n.icon} className="h-4 w-4 shrink-0" />
          {n.label}{n.id === "review" && selectedEcr ? ` (ECR-${selectedEcr})` : ""}
        </button>)}
      </nav>
      <div className="p-3 border-t border-white/10">
        <button type="button" onClick={() => { api.logout().catch(() => {}) }}
          className="flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm text-blue-100 hover:bg-white/10">
          <Icon name="logout" className="h-4 w-4 shrink-0" />
          Sign out
        </button>
      </div>
    </aside>
    <main className="flex-1 min-w-0">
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
>>>>>>> 4dc1764056e44b46a949a66013e95392ec3047f7
  </div>
}
