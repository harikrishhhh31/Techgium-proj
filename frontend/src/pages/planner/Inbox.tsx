import { useEffect, useMemo, useState } from "react"
import { plannerApi } from "./api"
import type { PlannerInboxItem } from "./types"
import { fmtDate, label, severityRank } from "./types"

const sevStyle: Record<string, string> = {
  critical: "bg-red-100 text-red-800 border-red-200",
  high: "bg-red-50 text-red-700 border-red-200",
  medium: "bg-amber-50 text-amber-800 border-amber-200",
  low: "bg-slate-100 text-slate-700 border-slate-200",
}

export function SeverityBadge({ value }: { value: string }) {
  const k = value?.toLowerCase() ?? ""
  return <span className={`inline-block rounded border px-2 py-0.5 text-xs font-medium ${sevStyle[k] ?? "bg-slate-100 text-slate-700 border-slate-200"}`}>{label(value)}</span>
}

export function StatusBadge({ value }: { value: string }) {
  const k = value?.toLowerCase() ?? ""
  const cls = /approved|completed/.test(k) ? "bg-green-100 text-green-800" : /reject|failed|critical/.test(k) ? "bg-red-100 text-red-800"
    : /hold|return|pending|draft|medium/.test(k) ? "bg-amber-100 text-amber-800" : /review|submitted|progress/.test(k) ? "bg-blue-100 text-blue-800"
    : "bg-slate-100 text-slate-700"
  return <span className={`inline-block rounded px-2 py-0.5 text-xs font-medium ${cls}`}>{label(value)}</span>
}

export default function Inbox({ onOpen }: { onOpen: (ecrId: number) => void }) {
  const [items, setItems] = useState<PlannerInboxItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [q, setQ] = useState("")
  const [sev, setSev] = useState("")

  const load = () => {
    const c = new AbortController()
    setLoading(true); setError(null)
    plannerApi.inbox(c.signal).then(setItems, e => { if (!c.signal.aborted) setError(e.message) }).finally(() => { if (!c.signal.aborted) setLoading(false) })
    return () => c.abort()
  }
  useEffect(() => { return load() }, [])

  const rows = useMemo(() => items.filter(i => {
    const hay = `ECR-${i.ecr_id} ${i.title} ${i.owner} ${i.status}`.toLowerCase()
    if (q && !hay.includes(q.toLowerCase())) return false
    if (sev) {
      const max = i.active_conflicts.reduce((m, c) => Math.max(m, severityRank[c.severity] ?? 0), 0)
      if ((severityRank[sev] ?? 0) !== max && !(sev === "none" && max === 0)) return false
    }
    return true
  }), [items, q, sev])

  return <div className="space-y-4">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 className="text-xl font-semibold">Planner Inbox</h2>
        <p className="text-sm text-slate-500">Changes waiting for review, sorted by severity then proposed effectivity. Conflicts are flagged.</p>
      </div>
      <button className="rounded border px-3 py-2 text-sm hover:bg-slate-50" onClick={() => load()}>Refresh</button>
    </div>
    {error && <div role="alert" className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
    <div className="grid gap-3 sm:grid-cols-3">
      <label className="text-sm">Search<input className="mt-1 w-full rounded border px-3 py-2" value={q} onChange={e => setQ(e.target.value)} placeholder="ECR, title, owner" /></label>
      <label className="text-sm">Highest severity
        <select className="mt-1 w-full rounded border px-3 py-2" value={sev} onChange={e => setSev(e.target.value)}>
          <option value="">All</option><option value="critical">Critical</option><option value="high">High</option>
          <option value="medium">Medium</option><option value="low">Low</option><option value="none">No conflicts</option>
        </select>
      </label>
      <div className="text-sm">
        <span>Waiting for review</span>
        <div className="mt-1 w-full rounded border bg-white px-3 py-2 text-base font-semibold tabular-nums" aria-live="polite">{items.length}</div>
      </div>
    </div>
    <div className="rounded-lg border bg-white">
      {loading ? <div className="p-4 text-sm text-slate-500">Loading inbox…</div> :
        rows.length === 0 ? <div className="p-6 text-sm text-slate-600">No ECRs are waiting for review.</div> :
        <div className="overflow-auto">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs text-slate-600">
              <tr>{["ECR","Title","Owner","Proposed effectivity","Status","Conflicts","Action"].map(h => <th key={h} className="px-3 py-2 font-semibold">{h}</th>)}</tr>
            </thead>
            <tbody className="divide-y">
              {rows.map(item => {
                const top = [...item.active_conflicts].sort((a,b)=>(severityRank[b.severity]??0)-(severityRank[a.severity]??0))[0]
                return <tr key={item.ecr_id} className="hover:bg-slate-50">
                  <td className="px-3 py-2 font-medium">ECR-{item.ecr_id}</td>
                  <td className="px-3 py-2 min-w-[14rem]"><div>{item.title}</div><div className="text-xs text-slate-500">Rev {item.revision}</div></td>
                  <td className="px-3 py-2">{item.owner}</td>
                  <td className="px-3 py-2">{fmtDate(item.effective_date)}</td>
                  <td className="px-3 py-2"><StatusBadge value={item.status} /></td>
                  <td className="px-3 py-2">
                    {item.active_conflicts.length === 0 ? <span className="text-slate-500">None</span> :
                      <div className="space-y-1">
                        <div className="flex items-center gap-2"><SeverityBadge value={top.severity} /><span className="text-xs text-slate-600">{item.active_conflicts.length} total</span></div>
                        <div className="text-xs text-slate-600 max-w-xs truncate" title={top.message}>{top.message}</div>
                      </div>}
                  </td>
                  <td className="px-3 py-2">
                    <button className="rounded bg-brand-600 px-3 py-1.5 text-white hover:bg-brand-700" onClick={() => onOpen(item.ecr_id)}>Review</button>
                  </td>
                </tr>
              })}
            </tbody>
          </table>
        </div>}
    </div>
  </div>
}
