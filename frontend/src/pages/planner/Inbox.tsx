import { useEffect, useRef, useState } from "react"
import { plannerApi } from "./api"
import type { PlannerInboxItem } from "./types"
import { highestSeverity, label, severityRank } from "./types"
import { DetailGrid, ErrorBox, Field, Icon, Loading, Panel, button, date, downloadCsv, input, linkStyle, number, primary } from "../resource/ui"
import noEcrQueueImage from "../../assets/no-ecr-queue.webp"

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

const stages = {
  all: "All ECRs", submitted: "Pending Review", under_review: "In Review", held: "On Hold", completed: "Review Completed",
} as const

const completedStatuses = new Set(["approved", "approved_with_conditions", "returned", "rejected"])
const queueStage = (item: PlannerInboxItem) => completedStatuses.has(item.status) ? "completed" : item.status

export default function Inbox({ onOpen, query, clearQuery, refreshKey }: {
  onOpen: (ecrId: number) => void; query: string; clearQuery: () => void; refreshKey: number
}) {
  const [items, setItems] = useState<PlannerInboxItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [retry, setRetry] = useState(0)
  const [stage, setStage] = useState<keyof typeof stages>("all")
  const [severity, setSeverity] = useState("")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const seeded = useRef(false)

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    plannerApi.inbox(controller.signal).then(value => {
      if (!controller.signal.aborted) {
        setItems(value)
        // seed the date filters with the range of the loaded data, once
        if (!seeded.current) {
          seeded.current = true
          const dates = value.map(item => item.effective_date).filter(Boolean).sort()
          if (dates.length) { setFrom(dates[0]); setTo(dates[dates.length - 1]) }
        }
      }
    }, failure => {
      if (!controller.signal.aborted) setError(failure.message)
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false)
    })
    return () => controller.abort()
  }, [refreshKey, retry])

  const search = query.trim().toLowerCase()
  const hasFilters = Boolean(search || severity || from || to)
  const stageItems = stage === "all" ? items : items.filter(item => queueStage(item) === stage)
  const rows = stageItems.filter(item =>
    (!search || `ECR-${item.ecr_id} ${item.title} ${item.owner} ${item.status}`.toLowerCase().includes(search))
    && (!severity || highestSeverity(item.active_conflicts) === (severityRank[severity] ?? 0))
    && (!from || item.effective_date >= from)
    && (!to || item.effective_date <= to))
  return <div className="space-y-4">
    <nav aria-label="Queue stages" className="grid grid-cols-2 gap-2 lg:grid-cols-5">
      {(Object.keys(stages) as (keyof typeof stages)[]).map(key => <button key={key} type="button"
        aria-pressed={stage === key} onClick={() => setStage(key)}
        className={`rounded-lg border px-4 py-3 text-left focus-visible:ring-2 focus-visible:ring-brand-500 ${stage === key
          ? "border-brand-900 bg-brand-900 text-white" : "border-slate-200 bg-white text-slate-800 hover:border-brand-500"}`}>
        <span className="block">{stages[key]}</span>
        <strong className="text-xl tabular-nums">{number(key === "all" ? items.length : items.filter(item => queueStage(item) === key).length)}</strong>
      </button>)}
    </nav>
    {error && <ErrorBox text={error} retry={() => setRetry(value => value + 1)} />}
    {loading ? <Loading label="Loading Planner inbox" /> : (!error || items.length > 0) && <>
      {stageItems.length > 0 && <Panel>
        <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <Field label="Highest severity">
            <select className={input} value={severity} onChange={event => setSeverity(event.target.value)}>
              <option value="">All severities</option><option value="critical">Critical</option><option value="high">High</option>
              <option value="medium">Medium</option><option value="low">Low</option><option value="none">No conflicts</option>
            </select>
          </Field>
          <Field label="Effective from"><input className={input} type="date" value={from} max={to || undefined} onChange={event => setFrom(event.target.value)} /></Field>
          <Field label="Effective to"><input className={input} type="date" value={to} min={from || undefined} onChange={event => setTo(event.target.value)} /></Field>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">{rows.length} {rows.length === 1 ? "request" : "requests"}{hasFilters ? " matching filters" : ""}</h2>
          <div className="flex flex-wrap items-center gap-3">
            {hasFilters && <button type="button" className={linkStyle} onClick={() => { clearQuery(); setSeverity(""); setFrom(""); setTo("") }}>Clear all filters</button>}
            {rows.length > 0 && <button type="button" className={button} onClick={() => downloadCsv("planner-ecr-queue.csv", [
              ["ECR ID", "Change title", "Requester", "Proposed effectivity", "Status", "Conflicts"],
              ...rows.map(item => [item.ecr_id, item.title, item.owner, item.effective_date, label(item.status), item.active_conflicts.length]),
            ])}>Export CSV</button>}
          </div>
        </div>
      </Panel>}
      {rows.length ? <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {rows.map(item => {
          const reviewLabel = queueStage(item) === "completed" ? "View review" : "Open for review"
          const highest = highestSeverity(item.active_conflicts)
          const top = item.active_conflicts.find(conflict => severityRank[conflict.severity] === highest) ?? item.active_conflicts[0]
          return <article key={item.ecr_id} aria-labelledby={`planner-ecr-${item.ecr_id}`}
            className="flex min-w-0 flex-col gap-3 rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-brand-700">ECR-{item.ecr_id} · Revision {item.revision}</span>
              {item.status !== "submitted" && item.status !== "under_review" && <StatusBadge value={item.status} />}
            </div>
            <h3 id={`planner-ecr-${item.ecr_id}`} className="break-words text-base font-semibold">{item.title}</h3>
            <DetailGrid columns="grid-cols-2" pairs={[
              ["Requester", item.owner], ["Proposed effectivity", date(item.effective_date)],
            ]} />
            <div className="mt-auto space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
                {top ? <><SeverityBadge value={top.severity} /><span>{item.active_conflicts.length} {item.active_conflicts.length === 1 ? "conflict" : "conflicts"}</span></> : "No conflicts"}
              </div>
              {top && <p className="break-words text-xs text-slate-600">{top.message}</p>}
            </div>
            <div className="flex justify-end border-t border-slate-200 pt-3">
              <button type="button" className={primary} aria-label={`${reviewLabel}: ECR-${item.ecr_id}`}
                onClick={() => onOpen(item.ecr_id)}>{reviewLabel} <Icon name="chevron" /></button>
            </div>
          </article>
        })}
      </div> : <Panel>
        <figure className="space-y-4 text-center">
          <img src={noEcrQueueImage} alt="" className="mx-auto h-auto w-full max-w-lg" />
          <figcaption className="text-sm text-slate-600">{stageItems.length ? "No requests match your filters." : "No ECRs in this queue stage."}</figcaption>
        </figure>
      </Panel>}
    </>}
  </div>
}
