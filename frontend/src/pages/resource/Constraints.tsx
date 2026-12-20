import { useState } from 'react'
import type { FormEvent } from 'react'
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { constraintTypes, errorMessage, resource } from '../../api/resource'
import type { Constraint, ConstraintKind, Overview } from '../../api/resource'
import { Badge, DetailGrid, Dialog, Empty, ErrorBox, Field, Panel, Table, button, date, downloadCsv, human, input, linkStyle, primary } from './ui'
import type { Column } from './ui'
import noConstraintsImage from '../../assets/no-constraints-no-bg.png'

const templateColumns: Record<ConstraintKind, string[]> = {
  blackout_window: ['name', 'part_number', 'blackout_start', 'blackout_end', 'active', 'reason', 'effective_from', 'effective_until'],
  weekly_capacity: ['name', 'part_number', 'value', 'active', 'reason', 'effective_from', 'effective_until'],
  min_validation_days: ['name', 'part_number', 'value', 'active', 'reason', 'effective_from', 'effective_until'],
  max_expedite_days: ['name', 'part_number', 'value', 'active', 'reason', 'effective_from', 'effective_until'],
}

function parseCsv(text: string) {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (char === '"' && quoted && text[i + 1] === '"') { cell += '"'; i++ }
    else if (char === '"') quoted = !quoted
    else if (!quoted && char === ',') { row.push(cell); cell = '' }
    else if (!quoted && (char === '\r' || char === '\n')) {
      if (char === '\r' && text[i + 1] === '\n') i++
      if (row.length || cell) rows.push([...row, cell])
      row = []; cell = ''
    } else cell += char
  }
  if (row.length || cell) rows.push([...row, cell])
  return rows
}

function BlackoutCalendar({ rows, open }: { rows: Constraint[]; open: (rule: Constraint) => void }) {
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7))
  const first = new Date(month + '-01T12:00:00')
  const days = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate()
  return <div className="space-y-3">
    <div className="max-w-56"><Field label="Month"><input className={input} type="month" value={month} onChange={e => { if (e.target.value) setMonth(e.target.value) }} /></Field></div>
    <div className="grid grid-cols-7 gap-px rounded border bg-slate-200 text-xs">
      {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(day => <div className="bg-slate-50 p-2 text-center font-semibold" key={day}>{day}</div>)}
      {Array.from({ length: first.getDay() }, (_, index) => <div className="bg-slate-50" key={`gap-${index}`} />)}
      {Array.from({ length: days }, (_, index) => {
        const day = index + 1
        const iso = `${month}-${String(day).padStart(2, '0')}`
        const events = rows.filter(rule => {
          const [start, end] = rule.value.split(':')
          return rule.active !== false && start <= iso && end >= iso
            && (!rule.effective_from || rule.effective_from <= iso) && (!rule.effective_until || rule.effective_until >= iso)
        })
        return <div className="min-h-16 min-w-0 bg-white p-1.5" key={iso} aria-label={date(iso)}>
          <b>{day}</b>{events.map(event => <button key={event.name + event.part_id} className="mt-1 block w-full truncate rounded bg-amber-50 px-1 text-left text-amber-900 focus-visible:ring-2 focus-visible:ring-brand-500" title={event.name} onClick={() => open(event)}>{event.name}</button>)}
        </div>
      })}
    </div>
  </div>
}

function ConstraintEditor({ kind, initial, overview, close, saved }: {
  kind: ConstraintKind; initial?: Constraint; overview: Overview; close: () => void; saved: (message: string) => void
}) {
  const [name, setName] = useState(initial?.name ?? '')
  const [scope, setScope] = useState(initial?.part_number ?? '')
  const [value, setValue] = useState(initial?.value ?? '')
  const [blackoutStart, setBlackoutStart] = useState(initial?.value.split(':')[0] ?? '')
  const [blackoutEnd, setBlackoutEnd] = useState(initial?.value.split(':')[1] ?? '')
  const [active, setActive] = useState(initial?.active !== false)
  const [reason, setReason] = useState(initial?.reason ?? '')
  const [start, setStart] = useState(initial?.effective_from ?? '')
  const [end, setEnd] = useState(initial?.effective_until ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [uploading, setUploading] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy || overview.demo) return
    setBusy(true); setError('')
    try {
      await resource.saveConstraint({
        name, constraint_type: kind, part_number: scope || null,
        value: kind === 'blackout_window' ? `${blackoutStart}:${blackoutEnd}` : value,
        active, reason: reason.trim() || null, effective_from: start || null, effective_until: end || null,
      })
      saved(initial ? 'Constraint updated.' : 'Constraint created.')
    } catch (failure) { setError(errorMessage(failure)) } finally { setBusy(false) }
  }

  async function uploadCsv(file: File) {
    if (busy || overview.demo) return
    setUploading(true); setError('')
    try {
      const rows = parseCsv((await file.text()).replace(/^\ufeff/, ''))
      const [header = [], ...body] = rows.filter(row => row.some(cell => cell.trim() !== ''))
      const cols = templateColumns[kind]
      const missing = cols.filter(col => !header.includes(col))
      if (missing.length) throw new Error(`Missing columns: ${missing.join(', ')}`)
      const index = Object.fromEntries(header.map((col, i) => [col, i]))
      const records = body.map((row, rowIndex) => {
        const get = (col: string) => (row[index[col]] ?? '').trim()
        const val = kind === 'blackout_window' ? `${get('blackout_start')}:${get('blackout_end')}` : get('value')
        const activeRaw = get('active').toLowerCase()
        return {
          row: rowIndex + 2,
          payload: {
            name: get('name'),
            constraint_type: kind,
            part_number: get('part_number') || null,
            value: val,
            active: !activeRaw || ['true', '1', 'yes', 'active'].includes(activeRaw),
            reason: get('reason') || null,
            effective_from: get('effective_from') || null,
            effective_until: get('effective_until') || null,
          },
        }
      }).filter(record => Object.values(record.payload).some(v => v !== null && v !== ''))
      if (!records.length) throw new Error('No constraint rows found in the CSV.')
      for (const record of records) {
        try {
          await resource.saveConstraint(record.payload as any)
        } catch (failure) {
          throw new Error(`Row ${record.row}: ${errorMessage(failure)}`)
        }
      }
      saved(`${records.length} constraint${records.length === 1 ? '' : 's'} imported.`)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : errorMessage(failure))
    } finally { setUploading(false) }
  }

  return <Dialog title={initial ? 'Edit constraint' : 'Create constraint'} close={() => { if (!busy && !uploading) close() }}>
    <form onSubmit={submit} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Constraint name"><input className={input} required maxLength={120} disabled={Boolean(initial)} value={name} onChange={e => setName(e.target.value)} /></Field>
        <Field label="Applicable material"><select className={input} disabled={Boolean(initial)} value={scope} onChange={e => setScope(e.target.value)}>
          <option value="">All materials</option>{overview.parts.map(part => <option key={part.id}>{part.part_number}</option>)}
        </select></Field>
        {kind === 'blackout_window' ? <>
          <Field label="Blackout start"><input className={input} type="date" required value={blackoutStart} onChange={e => setBlackoutStart(e.target.value)} /></Field>
          <Field label="Blackout end"><input className={input} type="date" min={blackoutStart} required value={blackoutEnd} onChange={e => setBlackoutEnd(e.target.value)} /></Field>
        </> : <Field label={kind === 'weekly_capacity' ? 'Maximum weekly capacity (units)' : kind === 'min_validation_days' ? 'Minimum validation (calendar days)' : 'Maximum expedite days'}>
          <input className={input} required type="number" min="0" step="1" value={value} onChange={e => setValue(e.target.value)} /></Field>}
        <Field label="Effective from"><input className={input} type="date" value={start} onChange={e => setStart(e.target.value)} /></Field>
        <Field label="Effective through"><input className={input} type="date" value={end} min={start || undefined} onChange={e => setEnd(e.target.value)} /></Field>
        <Field label="Status"><select className={input} value={active ? 'active' : 'inactive'} onChange={e => setActive(e.target.value === 'active')}>
          <option value="active">Active</option><option value="inactive">Inactive</option>
        </select></Field>
      </div>
      <Field label="Reason"><textarea rows={3} maxLength={10000} className={input} value={reason} onChange={e => setReason(e.target.value)} /></Field>
      <p className="text-sm text-slate-600">Plant, supplier, and production-line scope depend on additional backend rules.</p>
      {error && <ErrorBox text={error} />}
      <div className="flex justify-end"><button className={primary} disabled={busy || uploading || overview.demo}>{busy ? 'Saving…' : 'Save constraint'}</button></div>
    </form>
    {!initial && <div className="mt-4 space-y-3 border-t border-slate-200 pt-4">
      <p className="text-sm font-medium text-slate-700">Bulk import constraints</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} onClick={() => downloadCsv(`${kind}-constraints-template.csv`, [templateColumns[kind]])}>Download template</button>
        <label className={`${button} cursor-pointer ${overview.demo || uploading ? 'pointer-events-none opacity-50' : ''}`}>
          {uploading ? 'Uploading…' : 'Upload CSV'}
          <input type="file" accept=".csv,text/csv" className="hidden" disabled={overview.demo || uploading}
            onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void uploadCsv(file) }} />
        </label>
      </div>
    </div>}
  </Dialog>
}

export default function Constraints({ kind, overview, refresh }: { kind: ConstraintKind; overview: Overview; refresh: () => void }) {
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('')
  const [view, setView] = useState('table')
  const [current, setCurrent] = useState<Constraint | null>(null)
  const [editor, setEditor] = useState<{ rule?: Constraint } | null>(null)
  const [notice, setNotice] = useState('')
  const kindRows = overview.constraints.filter(rule => rule.constraint_type === kind || (kind === 'weekly_capacity' && rule.constraint_type === 'capacity_units_per_week'))
  const rows = kindRows.filter(rule => (!status || (rule.active === false ? 'inactive' : 'active') === status)
    && (!query || [rule.name, rule.part_number, rule.reason].some(field => field?.toLowerCase().includes(query.toLowerCase()))))
  const hasAny = kindRows.length > 0
  const scope = (rule: Constraint) => rule.part_number ?? overview.parts.find(part => part.id === rule.part_id)?.part_number ?? 'All materials'
  const columns: Column<Constraint>[] = [
    { id: 'name', label: 'Constraint name', value: rule => rule.name, render: rule => <button className={linkStyle} onClick={() => setCurrent(rule)}>{rule.name}</button> },
    { id: 'scope', label: 'Applicable material', value: scope },
    { id: 'value', label: kind === 'blackout_window' ? 'Blackout window' : 'Limit', value: rule => rule.value,
      render: rule => kind === 'blackout_window' ? rule.value.split(':').map(value => date(value)).join(' – ') : rule.value + (kind === 'weekly_capacity' ? ' units / week' : ' calendar days') },
    { id: 'from', label: 'Effective from', value: rule => rule.effective_from, render: rule => date(rule.effective_from) },
    { id: 'until', label: 'Effective through', value: rule => rule.effective_until, render: rule => date(rule.effective_until) },
    { id: 'reason', label: 'Reason', value: rule => rule.reason },
    { id: 'status', label: 'Status', value: rule => rule.active === false ? 'Inactive' : 'Active', render: rule => <Badge value={rule.active === false ? 'Inactive' : 'Active'} /> },
    { id: 'edit', label: 'Action', fixed: true, value: () => '', render: rule => <button className={button}
      disabled={overview.demo || !rule.uploaded_at} title={!rule.uploaded_at ? 'Legacy rules are read-only here' : undefined}
      onClick={() => setEditor({ rule })}>Edit</button> },
  ]
  const history = current ? overview.activities.filter(event => event.target === `constraint:${current.name}`
    && event.details.constraint_type === current.constraint_type && event.details.part_id === current.part_id) : []
  return <div className="space-y-4">
    {notice && <p role="status" className="rounded-md bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
    <Panel title={constraintTypes[kind]} action={<button className={primary} disabled={overview.demo}
      title={overview.demo ? 'Preview data is read-only' : undefined} onClick={() => setEditor({})}>Create constraint</button>}>
      {hasAny ? <>
        <div className="mb-4 flex flex-wrap items-end gap-3">
          <Field label="Search constraints"><input className={input} value={query} onChange={e => setQuery(e.target.value)} placeholder="Name, part, or reason" /></Field>
          <Field label="Status"><select className={input} value={status} onChange={e => setStatus(e.target.value)}><option value="">All statuses</option>
            <option value="active">Active</option><option value="inactive">Inactive</option></select></Field>
          {kind === 'blackout_window' && <button className={button} onClick={() => setView(view === 'table' ? 'calendar' : 'table')}>
            {view === 'table' ? 'Calendar view' : 'Table view'}</button>}
        </div>
        {kind === 'blackout_window' && view === 'calendar' ? <BlackoutCalendar rows={rows} open={setCurrent} />
          : <Table rows={rows} columns={columns} getKey={rule => `${rule.constraint_type}:${rule.name}:${rule.part_id}`}
            empty={<figure className="space-y-4 py-8 text-center">
              <img src={noConstraintsImage} alt="" className="mx-auto max-h-96 w-auto max-w-full" />
              <figcaption className="text-sm text-slate-600">No constraints match your filters.</figcaption>
            </figure>} />}
      </> : <figure className="space-y-4 py-8 text-center">
        <img src={noConstraintsImage} alt="" className="mx-auto max-h-96 w-auto max-w-full" />
        <figcaption className="text-sm text-slate-600">No constraints have been added to {constraintTypes[kind]} yet.</figcaption>
      </figure>}
    </Panel>
    {kind === 'weekly_capacity' && hasAny && <Panel title="Weekly capacity limits">
      <p className="mb-2 text-sm text-slate-600">Allocation and remaining capacity are unavailable from the backend.</p>
      {rows.length ? <div className="h-60"><ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows.map(rule => ({ name: rule.name, limit: Number(rule.value) }))}><XAxis dataKey="name" tick={{ fontSize: 10 }} /><YAxis /><Tooltip />
          <Bar name="Capacity limit" dataKey="limit" fill="#2f6fed" isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer></div> : <Empty>Add weekly capacity limits to populate the chart.</Empty>}
    </Panel>}
    {current && <Dialog title={current.name} close={() => setCurrent(null)}>
      <DetailGrid pairs={[
        ['Scope', scope(current)], ['Limit or window', current.value], ['Status', current.active === false ? 'Inactive' : 'Active'],
        ['Reason', current.reason], ['Effective from', date(current.effective_from)], ['Effective through', date(current.effective_until)],
      ]} />
      <div className="mt-4"><h3 className="mb-2 font-semibold">Modification history</h3>
        {history.length ? <ul className="divide-y text-sm">{history.map(event => <li className="py-2" key={event.id}>{date(event.created_at, true)} · {event.actor} · {human(event.action.split('.')[1])}</li>)}</ul>
          : <Empty>No audited modifications to this constraint.</Empty>}
      </div>
    </Dialog>}
    {editor && <ConstraintEditor kind={kind} initial={editor.rule} overview={overview} close={() => setEditor(null)}
      saved={message => { setNotice(message); setEditor(null); refresh() }} />}
  </div>
}
