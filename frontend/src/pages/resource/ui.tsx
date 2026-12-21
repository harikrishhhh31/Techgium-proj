import { useEffect, useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'

export const workspaceTypography = {
  body: 'text-sm',
  title: 'text-xl font-semibold',
  breadcrumb: 'text-xs',
}

export const input = 'w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500'
export const button = 'inline-flex items-center justify-center gap-2 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:cursor-not-allowed disabled:opacity-50'
export const primary = 'inline-flex items-center justify-center gap-2 rounded-md bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:cursor-not-allowed disabled:opacity-50'
export const linkStyle = 'font-medium text-brand-700 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500'
export const resourcePath = '/resource-planning'
export const ecrHref = (id: number, tab = 'overview') => `${resourcePath}/ecrs/${id}/${tab}`
export const display = (value: unknown): string => value === null || value === undefined || value === '' ? '—' : String(value)
export function detailValue(value: string | null | undefined, fallback: string) {
  const text = value?.trim()
  return text && text !== '-' && text !== '—' ? text : <span className="italic text-slate-400">{fallback}</span>
}
export const human = (value: string) => value.replace(/[_.-]+/g, ' ').replace(/^./, first => first.toUpperCase())
export const number = (value: number | null | undefined) => value == null ? '—' : new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(value)
export const money = (value: number | null | undefined) => value == null ? 'Awaiting finance input' : number(value)
export function date(value?: string | null, time = false) {
  if (!value) return '—'
  const parsed = new Date(value.length === 10 ? `${value}T12:00:00` : value)
  return Number.isNaN(parsed.getTime()) ? value : new Intl.DateTimeFormat(undefined, time
    ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'medium' }).format(parsed)
}
export function dateBounds(values: unknown[]) {
  const dates = values.map(value => String(value ?? '').slice(0, 10)).filter(Boolean).sort()
  return { first: dates[0] ?? '', last: dates[dates.length - 1] ?? '' }
}

const icons: Record<string, string> = {
  factory: 'M3 21V9l6 4V9l6 4V3h4l2 18H3M7 17h2m3 0h2m3 0h2', dashboard: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  queue: 'M8 5h13M8 12h13M8 19h13M3 5h1M3 12h1M3 19h1',
  data: 'M3 7c0-2 4-4 9-4s9 2 9 4-4 4-9 4-9-2-9-4v10c0 2 4 4 9 4s9-2 9-4V7M3 12c0 2 4 4 9 4s9-2 9-4',
  rules: 'M4 7h16M4 17h16M8 4v6m8 4v6', analysis: 'M4 4v16h16M8 15l4-5 4 2 4-6',
  report: 'M6 3h8l4 4v14H6zM14 3v5h4M9 12h6m-6 4h6',
  decision: 'M12 3v18M5 6h14M3 9l2-3 2 3m10 0 2-3 2 3M8 21h8',
  history: 'M3 12a9 9 0 1 1 3 7M3 5v7h7m2-5v5l3 2',
  logout: 'M10 4H4v16h6m-1-8h12m-4-4 4 4-4 4',
  menu: 'M3 5h18M3 12h18M3 19h18', search: 'M15 15l5 5m-3-9a6 6 0 1 1-12 0 6 6 0 0 1 12 0',
  chevron: 'm9 6 6 6-6 6', upload: 'M12 16V4m-5 5 5-5 5 5M4 20h16',
  plus: 'M12 5v14M5 12h14', file: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M16 13H8M16 17H8',
  feedback: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2zM9 10h6M9 14h3',
  inbox: 'M22 12h-6l-2 3h-4l-2-3H2M5.45 5.11 2 12v5a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-5l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z',
}
export function Icon({ name, className = 'h-4 w-4' }: { name: string; className?: string }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6}
    strokeLinecap="round" strokeLinejoin="round" className={className}><path d={icons[name] ?? icons.report} /></svg>
}

export function Badge({ value }: { value: string }) {
  const key = value.toLowerCase().replace(/ /g, '_')
  const style = /failed|critical|rejected|missing|high/.test(key) ? 'bg-red-50 text-red-800 ring-red-200'
    : /completed|ready|approved|validated|success|loaded/.test(key) ? 'bg-emerald-50 text-emerald-800 ring-emerald-200'
    : /pending|held|returned|medium|outdated|waiting/.test(key) ? 'bg-amber-50 text-amber-900 ring-amber-200'
    : /submitted|review|processing|progress/.test(key) ? 'bg-brand-50 text-brand-700 ring-brand-100'
    : 'bg-slate-100 text-slate-700 ring-slate-200'
  return <span className={`inline-block whitespace-nowrap rounded px-2 py-1 text-xs font-medium ring-1 ring-inset ${style}`}>{human(value)}</span>
}

export function Panel({ title, subtitle, children, action, className = '' }: { title?: string; subtitle?: string; children: ReactNode; action?: ReactNode; className?: string }) {
  return <section className={`min-w-0 rounded-lg border border-slate-200 bg-white ${className}`}>
    {(title || action) && <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
      {title && <div><h2 className="text-lg font-semibold">{title}</h2>
        {subtitle && <p className="text-sm text-slate-500">{subtitle}</p>}</div>}{action}
    </div>}
    <div className="p-4">{children}</div>
  </section>
}

export const ecrStageStyle = (active: boolean) =>
  `whitespace-nowrap border-b-2 px-3 py-3 text-sm font-medium focus-visible:ring-2 focus-visible:ring-brand-500 ${active ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-600 hover:text-brand-700'}`

export function EcrHeader({ id, revision, title, priority, status, oldPart, newPart, effectiveDate, requester, children }: {
  id: number; revision: number; title: string; priority?: string | null; status: string;
  oldPart: string; newPart: string; effectiveDate: string; requester: string; children: ReactNode
}) {
  return <div className="rounded-lg border border-slate-200 bg-white shadow-sm">
    <div className="p-4">
      <div className="flex flex-wrap items-center gap-2">
        <strong className="text-xs text-brand-700">ECR-{id} · Revision {revision}</strong>
        {priority && <Badge value={priority} />}<Badge value={status} />
      </div>
      <h2 className="mt-2 break-words text-base font-semibold">{title}</h2>
      <p className="mt-1 flex flex-wrap gap-x-4 text-sm text-slate-600">
        <span>{oldPart} → {newPart}</span><span>Effective {date(effectiveDate)}</span><span>Requester: {requester}</span>
      </p>
    </div>
    <nav aria-label="ECR workspace" className="flex overflow-x-auto border-t border-slate-200 px-2 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
      {children}
    </nav>
  </div>
}

export function Empty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return <div className="rounded-md border border-dashed border-slate-300 bg-slate-50 p-5 text-sm text-slate-600">
    <p>{children}</p>{action && <div className="mt-3">{action}</div>}
  </div>
}

export function Loading({ label = 'Loading records' }: { label?: string }) {
  return <div aria-busy="true" role="status" className="rounded-lg border bg-white p-4">
    <p className="mb-3 text-sm text-slate-600">{label}…</p>
    {[1, 2, 3].map(row => <div key={row} className="mb-2 h-5 rounded bg-slate-100" />)}
  </div>
}

export function ErrorBox({ text, retry }: { text: string; retry?: () => void }) {
  return <div role="alert" className="flex flex-wrap items-center gap-3 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-900">
    <span>{text}</span>{retry && <button type="button" className={button} onClick={retry}>Retry</button>}
  </div>
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="flex min-w-0 flex-col gap-1 text-sm font-medium text-slate-700">{label}{children}</label>
}

export function Dialog({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])
  return <dialog ref={ref} aria-labelledby={id} onCancel={event => { event.preventDefault(); close() }}
    className="w-[min(52rem,calc(100%-2rem))] max-h-[90vh] rounded-lg border border-slate-200 bg-white p-0 text-slate-900 shadow-xl backdrop:bg-slate-900/45">
    <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b bg-white px-5 py-3">
      <h2 id={id} className="text-lg font-semibold">{title}</h2>
      <button type="button" className={button} onClick={close}>Close</button>
    </div>
    <div className="p-5">{children}</div>
  </dialog>
}

export type Column<T> = {
  id: string; label: string; value: (row: T) => string | number | null | undefined
  render?: (row: T) => ReactNode; numeric?: boolean; fixed?: boolean
}

export function downloadCsv(name: string, rows: unknown[][]) {
  const content = rows.map(row => row.map(value => {
    const cell = String(value ?? '')
    const safe = typeof value === 'string' && /^[\s]*[=+\-@]|^[\t\r\n]/.test(value) ? "'" + cell : cell
    return '"' + safe.replace(/"/g, '""') + '"'
  }).join(',')).join('\r\n')
  const url = URL.createObjectURL(new Blob(['\ufeff', content], { type: 'text/csv;charset=utf-8' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function Table<T>({ rows, columns, getKey, empty = 'No records match the current filters.', exportName, details, settings = true, initiallyHidden = [] }:
  { rows: T[]; columns: Column<T>[]; getKey: (row: T) => string | number; empty?: ReactNode; exportName?: string;
    details?: (row: T) => ReactNode; settings?: boolean; initiallyHidden?: string[] }) {
  const [sort, setSort] = useState<{ id: string; desc: boolean } | null>(null)
  const [page, setPage] = useState(0)
  const [size, setSize] = useState(15)
  const [hidden, setHidden] = useState<string[]>(initiallyHidden)
  const [expanded, setExpanded] = useState<string | number | null>(null)
  const columnsMenu = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    const menu = columnsMenu.current
    if (!settings || !menu) return
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (menu.open && event.target instanceof Node && !menu.contains(event.target)) menu.open = false
    }
    document.addEventListener('pointerdown', closeOnOutsideClick, true)
    return () => document.removeEventListener('pointerdown', closeOnOutsideClick, true)
  }, [settings])
  const column = columns.find(c => c.id === sort?.id)
  const sorted = column && sort ? [...rows].sort((a, b) => {
    const av = column.value(a)
    const bv = column.value(b)
    const comp = typeof av === 'number' && typeof bv === 'number' ? av - bv
      : String(av ?? '').localeCompare(String(bv ?? ''), undefined, { numeric: true })
    return sort.desc ? -comp : comp
  }) : rows
  const selected = columns.filter(c => !hidden.includes(c.id))
  const pages = Math.max(1, Math.ceil(sorted.length / size))
  const current = Math.min(page, pages - 1)
  return <div className="min-w-0 space-y-3">
    {(settings || exportName) && <div className="flex flex-wrap justify-end gap-2">
      {settings && <details ref={columnsMenu} className="relative" onKeyDown={event => {
        const menu = event.currentTarget
        if (event.key !== 'Escape' || !menu.open) return
        event.preventDefault()
        event.stopPropagation()
        menu.open = false
        menu.querySelector('summary')?.focus()
      }}>
        <summary className={button + ' cursor-pointer'}>Columns</summary>
        <div className="absolute right-0 z-20 mt-1 grid min-w-44 gap-1 rounded-md border bg-white p-2 shadow">
          {columns.filter(c => !c.fixed).map(c => <label key={c.id} className="flex items-center gap-2 px-1 py-1 text-sm">
            <input type="checkbox" checked={!hidden.includes(c.id)} onChange={() => setHidden(previous =>
              previous.includes(c.id) ? previous.filter(id => id !== c.id) : [...previous, c.id])} />{c.label}
          </label>)}
        </div>
      </details>}
      {exportName && <button type="button" className={button} disabled={!rows.length}
        onClick={() => downloadCsv(exportName, [selected.map(c => c.label), ...sorted.map(row => selected.map(c => c.value(row)))])}>
        Export CSV
      </button>}
    </div>}
    {!rows.length ? (typeof empty === 'string' ? <Empty>{empty}</Empty> : empty) : <>
      <div className="max-h-[65vh] overflow-auto rounded-md border border-slate-200">
        <table className="w-full text-left text-sm">
          <thead className="sticky top-0 z-10 bg-slate-50 text-xs font-semibold text-slate-700">
            <tr>{selected.map(c => <th scope="col" key={c.id}
              aria-sort={sort?.id === c.id ? sort.desc ? 'descending' : 'ascending' : undefined}
              className={`whitespace-nowrap border-b px-3 py-2.5 ${c.numeric ? 'text-right' : ''}`}>
              {c.fixed ? c.label : <button type="button" className="hover:text-brand-700 focus-visible:ring-2 focus-visible:ring-brand-500"
                onClick={() => { setSort({ id: c.id, desc: sort?.id === c.id ? !sort.desc : false }); setPage(0) }}>
                {c.label}{sort?.id === c.id && <span aria-hidden="true">{sort.desc ? ' ↓' : ' ↑'}</span>}
              </button>}
            </th>)}</tr>
          </thead>
          {sorted.slice(current * size, (current + 1) * size).map(row => {
            const key = getKey(row)
            return <tbody key={key} className="divide-y border-b last:border-0">
              <tr className="hover:bg-slate-50">{selected.map((c, i) => <td key={c.id}
                className={`max-w-96 px-3 py-2 align-top ${c.numeric ? 'text-right tabular-nums' : ''}`}>
                {i === 0 && details && <button type="button" className="mr-2 inline-flex p-0.5 text-brand-700 focus-visible:ring-2 focus-visible:ring-brand-500"
                  aria-expanded={expanded === key} aria-label={`Toggle details for ${display(c.value(row))}`}
                  onClick={() => setExpanded(expanded === key ? null : key)}><Icon name="chevron" className={`h-4 w-4 ${expanded === key ? 'rotate-90' : ''}`} /></button>}
                {c.render ? c.render(row) : c.numeric && typeof c.value(row) === 'number' ? number(c.value(row) as number) : display(c.value(row))}
              </td>)}</tr>
              {details && expanded === key && <tr><td colSpan={selected.length} className="bg-slate-50 p-3">{details(row)}</td></tr>}
            </tbody>
          })}
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-slate-600">
        <span>{current * size + 1}–{Math.min((current + 1) * size, rows.length)} of {number(rows.length)}</span>
        <div className="flex items-center gap-2">
          <select aria-label="Rows per page" className={button} value={size} onChange={event => { setSize(Number(event.target.value)); setPage(0) }}>
            {[15, 30, 60].map(option => <option key={option} value={option}>{option} / page</option>)}
          </select>
          <button type="button" disabled={!current} className={button} onClick={() => setPage(current - 1)}>Previous</button>
          <button type="button" disabled={current + 1 >= pages} className={button} onClick={() => setPage(current + 1)}>Next</button>
        </div>
      </div>
    </>}
  </div>
}

export function EcrLink({ id, tab }: { id: number; tab?: string }) {
  return <Link className={linkStyle} to={ecrHref(id, tab)}>ECR-{id}</Link>
}

export function DetailGrid({ pairs, columns = 'sm:grid-cols-2 xl:grid-cols-3' }: { pairs: [string, ReactNode][]; columns?: string }) {
  return <dl className={`grid gap-x-4 gap-y-3 ${columns}`}>
    {pairs.map(([key, value]) => <div key={key} className="min-w-0 break-words"><dt className="text-xs font-medium text-slate-500">{key}</dt>
      <dd className="mt-1 whitespace-pre-wrap text-sm">{value ?? '—'}</dd></div>)}
  </dl>
}
