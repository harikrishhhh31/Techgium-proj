import { useState } from "react"
import Inbox from "./Inbox"
import ChangeReview from "./ChangeReview"
import MaterialPlanningView from "./MaterialPlanningView"
import DocumentExtract from "./DocumentExtract"

type Screen = "inbox" | "review" | "materials" | "extract"

export default function PlannerWorkspace({ subject }: { subject?: string }) {
  const [screen, setScreen] = useState<Screen>("inbox")
  const [selectedEcr, setSelectedEcr] = useState<number | null>(null)

  const openReview = (id: number) => { setSelectedEcr(id); setScreen("review") }
  const nav = [
    { id: "inbox" as const, label: "Planner Inbox" },
    { id: "review" as const, label: "Change Review" },
    { id: "extract" as const, label: "Document Extract" },
    { id: "materials" as const, label: "Material Planning" },
  ]

  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <div className="text-xs uppercase tracking-wide text-slate-500">Planner module</div>
        <h1 className="text-2xl font-semibold">Planning Decisions</h1>
      </div>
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
  </div>
}
