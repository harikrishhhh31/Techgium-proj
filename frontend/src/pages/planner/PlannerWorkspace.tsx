import { useState } from "react"
import Inbox from "./Inbox"
import ChangeReview from "./ChangeReview"
import { api } from "../../api/client"
import { Icon, button, input, workspaceTypography } from "../resource/ui"

export default function PlannerWorkspace({ subject }: { subject?: string }) {
  const [selectedEcr, setSelectedEcr] = useState<number | null>(null)
  const [query, setQuery] = useState("")
  const [refreshKey, setRefreshKey] = useState(0)
  const backToInbox = () => setSelectedEcr(null)

  return <div className={`flex h-screen min-h-0 flex-col bg-slate-100 text-slate-900 ${workspaceTypography.body}`}>
    <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-white/10 bg-brand-900 px-4 py-3 text-white lg:px-6">
      <div className="min-w-0">
        <h1 className={workspaceTypography.title}>{selectedEcr === null ? "Planner Inbox" : "Change Review"}</h1>
      </div>
      <div className="ml-auto flex w-full min-w-0 items-center justify-end gap-2 sm:w-auto">
        {selectedEcr === null && <>
          <button type="button" className={button} onClick={() => setRefreshKey(key => key + 1)}>Refresh</button>
          <input type="search" className={`${input} text-slate-900 sm:w-64`} aria-label="Search ECRs" placeholder="Search by ID, title, or owner"
            value={query} onChange={event => setQuery(event.target.value)} />
        </>}
        <button type="button" className={`${button} shrink-0`} onClick={() => { api.logout().catch(() => {}) }}>
          <Icon name="logout" /> Sign out
        </button>
      </div>
    </header>
    <main className="min-w-0 flex-1 overflow-y-auto p-4 lg:p-6">
      {selectedEcr === null
        ? <Inbox onOpen={setSelectedEcr} query={query} clearQuery={() => setQuery("")} refreshKey={refreshKey} />
        : <ChangeReview key={selectedEcr} ecrId={selectedEcr} onBack={backToInbox} />}
    </main>
  </div>
}
