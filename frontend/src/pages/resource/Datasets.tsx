import noDataImage from '../../assets/no-dataset-records-no-bg.png'
import { useEffect, useRef, useState } from 'react'
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { datasets, errorMessage, issues, resource } from '../../api/resource'
import type { Dataset, Issue, Row } from '../../api/resource'
import { previewTemplates } from '../../api/resourcePreview'
import { Badge, Dialog, Empty, ErrorBox, Field, Icon, Loading, Panel, Table, button, date, dateBounds, downloadCsv, human, input, linkStyle, number, primary, resourcePath } from './ui'
import type { Column } from './ui'

const labels: Record<string, string> = {
  parent_part: 'Parent part number', component_part: 'Component part number', quantity: 'Quantity',
  on_hand: 'On hand', reserved: 'Reserved', safety_stock: 'Safety stock', part_number: 'Part number',
  due_date: 'Expected delivery', period_start: 'Period start', unit_price: 'Unit price',
  on_time_rate: 'On-time rate', received_quantity: 'Received quantity', open_quantity: 'Outstanding quantity',
}
const descriptions: Record<Dataset, string> = {
  'part-master': 'Import part numbers and names before uploading BOM or inventory. Reimport a part number to update its name.',
  bom: 'Review parent and component relationships used in the impact analysis.',
  inventory: 'Review stock balances, reservations, and location-level availability.',
  po: 'Review purchase orders and their individual delivery schedules.',
  demand: 'Review recorded demand by part and planning period.',
  'planned-builds': 'Import one total per assembly and build date.',
  supplier: 'Review supplier lead times, delivery performance, and associated parts.',
  price: 'Review uploaded material unit prices. Currency and pricing units are unavailable from this dataset.',
}
const numeric = new Set(['quantity', 'on_hand', 'reserved', 'safety_stock', 'received_quantity', 'open_quantity', 'lead_time_days', 'schedule_line', 'unit_price', 'available'])

const previewRowLimit = 10

function csvPreview(text: string): string[][] {
  const result: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length && result.length <= previewRowLimit; i++) {
    const char = text[i]
    if (char === '"' && quoted && text[i + 1] === '"') { cell += char; i++ }
    else if (char === '"') quoted = !quoted
    else if (!quoted && char === ',') { row.push(cell); cell = '' }
    else if (!quoted && (char === '\r' || char === '\n')) {
      if (char === '\r' && text[i + 1] === '\n') i++
      result.push([...row, cell]); row = []; cell = ''
    } else cell += char
  }
  if ((row.length || cell) && result.length <= previewRowLimit) result.push([...row, cell])
  return result
}

function rowColumns(keys: string[]): Column<Row>[] {
  return keys.map(key => ({
    id: key, label: labels[key] ?? human(key), value: row => typeof row[key] === 'boolean' ? String(row[key]) : row[key] as string | number | null,
    numeric: numeric.has(key),
    render: ['due_date', 'order_date', 'period_start', 'uploaded_at'].includes(key) ? row => date(String(row[key] ?? ''), key === 'uploaded_at')
      : key === 'on_time_rate' ? row => typeof row[key] === 'number' ? new Intl.NumberFormat(undefined, { style: 'percent' }).format(row[key]) : '—'
      : key === 'status' ? row => <Badge value={String(row[key] ?? 'Unknown')} />
      : key === 'available' ? row => <span className={Number(row[key]) <= 0 ? 'font-semibold text-red-800' : Number(row[key]) < Number(row.safety_stock) ? 'font-semibold text-amber-800' : ''}>{number(Number(row[key]))}</span>
      : key === 'unit_price' ? row => row[key] == null ? 'Awaiting finance input' : number(Number(row[key])) : undefined,
  }))
}

const bomAliases: Record<string, string> = {
  parent_part: 'parent_part_number',
  component_part: 'component_part_number',
  quantity: 'quantity_per_assembly',
}

function Upload({ kind, required, demo, close, done, onValidated }: { kind: Dataset; required: string[]; demo: boolean; close: () => void; done: () => void; onValidated: () => void }) {
  const [file, setFile] = useState<File | null>(null)
  const [sample, setSample] = useState<string[][]>([])
  const [validation, setValidation] = useState<{ row_count: number; preview: Row[] } | null>(null)
  const [failures, setFailures] = useState<Issue[]>([])
  const issuesHeading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (failures.length) issuesHeading.current?.focus()
  }, [failures])
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [success, setSuccess] = useState<number | null>(null)
  const [mapping, setMapping] = useState<Record<string, string>>({})
  const sources = sample[0] ?? []
  const selected = required.map(field => mapping[field])
  const complete = required.length > 0 && selected.every(source => sources.includes(source)) && new Set(selected).size === required.length
  const unused = sources.filter(source => !selected.includes(source))
  const previewFile = useRef<File | null>(null)
  const choose = (next?: File) => {
    if (!next || busy) return
    setFile(next); setValidation(null); setFailures([]); setMessage(''); setSuccess(null)
    previewFile.current = next
    setSample([])
    setMapping({})
    if (next.size > 5 * 1024 * 1024) {
      setMessage('CSV is larger than 5 MiB')
      return
    }
    void next.text().then(text => {
      if (previewFile.current !== next) return
      const rows = csvPreview(text.replace(/^\ufeff/, ''))
      const header = rows[0] ?? []
      if (!header.length || header.some(name => !name.trim()) || new Set(header).size !== header.length) {
        setMessage('The CSV needs a header with a unique, non-empty name for each column.')
        return
      }
      setSample(rows)
      setMapping(Object.fromEntries(required.map(field => {
        const alias = kind === 'bom' ? bomAliases[field] : undefined
        return [field, header.includes(field) ? field : alias && header.includes(alias) ? alias : '']
      })))
    }).catch(() => {
      if (previewFile.current === next) setMessage('The file preview could not be read.')
    })
  }
  const run = async (importFile: boolean) => {
    if (!file || busy || !complete || (importFile && !validation)) return
    setBusy(true); setFailures([]); setMessage('')
    try {
      if (importFile) {
        const result = await resource.upload(kind, file, mapping)
        setSuccess(result.row_count); setValidation(null); done()
      } else {
        setValidation(await resource.validate(kind, file, mapping)); onValidated()
      }
    } catch (error) {
      setValidation(null)
      const found = issues(error)
      setFailures(found)
      if (!found.length) setMessage(errorMessage(error))
      onValidated()
    } finally { setBusy(false) }
  }
  const errors = failures.map((issue, index) => ({ ...issue, index }))
  return <Dialog title={`Upload CSV · ${datasets[kind]}`} close={() => { if (!busy) close() }}>
    <div className="space-y-4">
      {demo ? <Empty>Uploads require a connected Resource backend. This dataset is a read-only preview.</Empty> : !file && <label
        className="block cursor-pointer rounded-lg border-2 border-dashed border-slate-300 bg-slate-50 p-6 text-center hover:border-brand-500"
        onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); choose(event.dataTransfer.files[0]) }}>
        <span className="mb-2 flex items-center justify-center gap-2 text-sm font-medium"><Icon name="upload" />Drop a CSV here or choose a file</span>
        <input aria-label="CSV file" type="file" accept=".csv,text/csv" disabled={busy} onChange={event => choose(event.target.files?.[0])}
          className="max-w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-brand-100 file:px-3 file:py-1.5 file:text-brand-700" />
      </label>}
      {file && <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="break-words text-sm text-slate-700"><strong>{file.name}</strong> · {number(Math.ceil(file.size / 1024))} KB</p>
        <label className={button + ' relative cursor-pointer focus-within:ring-2 focus-within:ring-brand-500'}>
          Change file
          <input aria-label="Change CSV file" type="file" accept=".csv,text/csv" disabled={busy}
            className="absolute inset-0 w-full cursor-pointer opacity-0" onChange={event => {
              choose(event.target.files?.[0])
              event.target.value = ''
            }} />
        </label>
      </div>}
      {message && <ErrorBox text={message} />}
      {errors.length > 0 && <section aria-label="CSV corrections" className="space-y-3 rounded-md border border-red-200 bg-red-50 p-3">
        <h3 ref={issuesHeading} tabIndex={-1} className="scroll-mt-20 font-semibold text-red-900">
          Fix {number(errors.length)} {errors.length === 1 ? 'issue' : 'issues'} before importing
        </h3>
        <div className="flex flex-wrap gap-3">
          {failures.some(issue => issue.code === 'unknown_supplier') &&
            <Link className={linkStyle} to={resourcePath + '/data/supplier'} target="_blank" rel="noopener noreferrer">Open Suppliers in a new tab</Link>}
          {failures.some(issue => issue.code === 'unknown_part') &&
            <Link className={linkStyle} to={resourcePath + '/data/part-master'}>Open Part Master</Link>}
        </div>
        <Table rows={errors} getKey={issue => issue.index} settings={false} exportName={`${kind}-validation-errors.csv`}
          columns={[
            { id: 'row', label: 'CSV row', value: x => x.row, numeric: true },
            { id: 'field', label: 'CSV column', value: x => x.field },
            { id: 'value', label: 'Value in file', value: x => x.value,
              render: x => x.value == null ? '—' : <span className="break-all">{String(x.value).trim() ? x.value : '(blank)'}</span> },
            { id: 'message', label: 'What to fix', value: x => x.message },
            { id: 'expected', label: 'Expected', value: x => {
              const target = required.find(field => mapping[field] === x.field)
              return x.expected ?? (target && ['build_date', 'due_date', 'order_date', 'period_start'].includes(target) ? 'YYYY-MM-DD' : undefined)
            } },
          ]} />
      </section>}
      {sources.length > 0 && <fieldset disabled={busy || success !== null} className="space-y-3">
        <legend className="font-semibold">Map columns</legend>
        <p className="text-sm text-slate-600">Select the CSV column to use for each required field.</p>
        <div className="grid gap-3 sm:grid-cols-2">{required.map(field => {
          const source = mapping[field]
          return <Field key={field} label={labels[field] ?? human(field)}>
              <select className={input} value={source ?? ''} onChange={event => {
                setMapping({ ...mapping, [field]: event.target.value })
                setValidation(null); setFailures([]); setMessage('')
              }}>
                <option value="">Select a CSV column</option>
                {sources.map(name => <option key={name} value={name} disabled={source !== name && (selected.includes(name) || (required.includes(name) && name !== field))}>{name}</option>)}
              </select>
            </Field>
        })}</div>
        {unused.length > 0 && <p className="break-words text-sm text-slate-600">Excluded from import: {unused.join(', ')}</p>}
      </fieldset>}
      {sources.length > 0 && <section aria-label="CSV file preview" className="space-y-2">
        <h3 className="font-semibold">CSV file preview</h3>
        <p className="text-sm text-slate-600">Showing up to {previewRowLimit} records from the selected file, including unmapped columns.</p>
        {sample.length === 1 ? <Empty>This file contains column headers only.</Empty> :
          <div tabIndex={0} aria-label="Scrollable CSV sample" role="region"
            className="max-h-72 overflow-auto rounded-md border border-slate-200 focus-visible:ring-2 focus-visible:ring-brand-500">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-slate-50 text-xs text-slate-700">
                <tr>{sources.map(name => <th key={name} scope="col" className="whitespace-nowrap border-b px-3 py-2">{name}</th>)}</tr>
              </thead>
              <tbody className="divide-y">{sample.slice(1).map((row, index) => <tr key={index}>
                {sources.map((name, column) => <td key={name} className="min-w-20 max-w-96 whitespace-pre-wrap break-words px-3 py-2 align-top">{row[column]}</td>)}
              </tr>)}</tbody>
            </table>
          </div>}
      </section>}
      {validation && <div className="space-y-2"><h3 className="font-semibold">Validated import preview</h3>
        <Table rows={validation.preview.map((row, index) => ({ ...row, index }))} getKey={row => row.index}
          columns={rowColumns(required)} settings={false} />
        <p role="status" className="rounded-md bg-emerald-50 p-3 text-sm text-emerald-800">
        {number(validation.row_count)} rows passed validation. Confirm import to update the dataset.</p></div>}
      {success !== null && <p role="status" className="rounded-md bg-emerald-50 p-3 text-sm text-emerald-800">{number(success)} rows imported.</p>}
      {!demo && <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className={button} disabled={!complete || busy || success !== null} onClick={() => void run(false)}>Validate file</button>
        <button type="button" className={primary} title={!validation ? 'Validate the selected file first' : undefined}
          disabled={!validation || busy} onClick={() => void run(true)}>{busy ? 'Working…' : 'Confirm import'}</button>
      </div>}
    </div>
  </Dialog>
}

function BomTree({ rows }: { rows: Row[] }) {
  const [root, setRoot] = useState('')
  const parents = [...new Set(rows.map(row => String(row.parent_part)))].sort()
  const selected = parents.includes(root) ? root : parents[0]
  function branch(parent: string, seen: string[]) {
    if (seen.includes(parent)) return <span className="text-red-800">Cyclic BOM relationship</span>
    return <ul className="ml-4 space-y-1 border-l border-slate-300 pl-3">{rows.filter(row => row.parent_part === parent).map(row =>
      <li key={String(row.component_part)}><span className="font-medium">{row.component_part}</span> · {row.quantity}
        {parents.includes(String(row.component_part)) && (seen.length >= 10 ? <span> · View this component as a parent to continue</span>
          : branch(String(row.component_part), [...seen, parent]))}</li>)}</ul>
  }
  return selected ? <div className="space-y-3 text-sm">
    <Field label="Parent assembly"><select className={input} value={selected} onChange={event => setRoot(event.target.value)}>
      {parents.map(value => <option key={value}>{value}</option>)}
    </select></Field>{branch(selected, [])}
  </div> : <Empty>Upload BOM relationships to inspect the assembly hierarchy.</Empty>
}

export function ReadOnlyDatasets() {
  const { kind = '' } = useParams()
  const navigate = useNavigate()
  const path = resourcePath + '/data/'
  if (!Object.prototype.hasOwnProperty.call(datasets, kind)) return <Navigate replace to={path + 'part-master'} />
  return <section className="space-y-4">
    <Panel title="Data Management" action={<span className="text-sm text-slate-600">Read only</span>}>
      <Field label="Dataset"><select className={input} value={kind} onChange={event => navigate(path + event.target.value)}>
        {Object.entries(datasets).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></Field>
    </Panel>
    <DatasetPage key={kind} kind={kind as Dataset} />
  </section>
}

export default function DatasetPage({ kind, demo = false, refresh }: { kind: Dataset; demo?: boolean; refresh?: () => void }) {
  const purpose: Record<Dataset, string> = {
    'part-master': 'Identifies the old and replacement parts across planning records.',
    bom: 'Identifies assemblies using a component and the quantity required per build.',
    inventory: 'Shows what can be used now after subtracting reserved stock.',
    po: 'Shows which outstanding receipts can cover demand and when they arrive.',
    demand: 'Shows how many units are needed in each planning period.',
    'planned-builds': 'Traces component requirements back to scheduled assemblies.',
    supplier: 'Helps assess whether a supplier can deliver before the change date.',
    price: 'Values the inventory exposed by the change when unit prices are available.',
  }
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const [rows, setRows] = useState<Row[] | null>(null)
  const [orders, setOrders] = useState<Row[]>([])
  const [headers, setHeaders] = useState<string[] | null>(null)
  const [failure, setFailure] = useState('')
  const [retry, setRetry] = useState(0)
  const [field, setField] = useState('')
  const [value, setValue] = useState('')
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const upload = params.get('upload') === '1'
  const query = params.get('q') ?? ''
  useEffect(() => {
    const controller = new AbortController()
    setFailure(''); setRows(null)
    const template = demo ? Promise.resolve(previewTemplates) : resource.templates(controller.signal)
    Promise.all([resource.dataset(kind, demo, controller.signal), template,
      kind === 'supplier' ? resource.dataset('po', demo, controller.signal) : Promise.resolve([]),
    ]).then(([loaded, templates, po]) => {
      if (controller.signal.aborted) return
      setRows(loaded); setHeaders(templates[kind]); setOrders(po)
    }, error => { if (!controller.signal.aborted) setFailure(errorMessage(error)) })
    return () => controller.abort()
  }, [kind, retry, demo])
  const setParam = (name: string, next: string) => {
    const updated = new URLSearchParams(params)
    if (next) updated.set(name, next); else updated.delete(name)
    setParams(updated, { replace: true })
  }
  const source = (rows ?? []).map(row => kind === 'inventory' ? { ...row, available: Number(row.on_hand) - Number(row.reserved) } : row)
  const bounds = dateBounds(source.map(row => row.period_start ?? row.due_date ?? row.uploaded_at))
  const filtered = source.filter(row =>
    (!query || Object.values(row).some(item => String(item ?? '').toLowerCase().includes(query.toLowerCase())))
    && (!field || !value || String(row[field] ?? '').toLowerCase().includes(value.toLowerCase()))
    && (!start || String(row.period_start ?? row.due_date ?? row.uploaded_at ?? '') >= start)
    && (!end || String(row.period_start ?? row.due_date ?? row.uploaded_at ?? '').slice(0, 10) <= end))
  const columns = rowColumns([...(headers ?? previewTemplates[kind]), ...(kind === 'inventory' ? ['available'] : ['po'].includes(kind) ? ['open_quantity'] : [])])
  const demandByDate = filtered.reduce<Record<string, number>>((all, row) => {
    const key = String(row.period_start)
    all[key] = (all[key] ?? 0) + Number(row.quantity)
    return all
  }, {})
  const poRows = kind === 'po' ? [...new Map(filtered.map(row => [row.po_number, row])).values()] : []
  return <div className="space-y-4">
    <details className="rounded-md bg-white p-3"><summary className="cursor-pointer font-medium" aria-label={`Why collect ${datasets[kind]} data?`}>{datasets[kind]} <span aria-hidden="true">ⓘ</span></summary><p className="mt-2">{purpose[kind]}</p></details>
    {/^[1-9]\d*$/.test(params.get('ecr') ?? '') && <Link className={linkStyle} to={`${resourcePath}/ecrs/${params.get('ecr')}/readiness`}>Return to ECR-{params.get('ecr')} readiness</Link>}
    {failure ? <ErrorBox text={failure} retry={() => setRetry(value => value + 1)} /> : !rows ? <Loading label="Loading dataset" />
      : !rows.length ? <Panel><figure className="space-y-4 py-8 text-center">
        <img src={noDataImage} alt="" className="mx-auto max-h-96 w-auto max-w-full" />
        <figcaption className="text-sm text-slate-600">No records have been imported into {datasets[kind]} yet.</figcaption>
      </figure></Panel> : <Panel title="Dataset records">
      <div className="mb-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <Field label="Search records"><input className={input} value={query} onChange={event => setParam('q', event.target.value)} placeholder="Part, order, location, or supplier" /></Field>
        <Field label="Filter column"><select className={input} value={field} onChange={event => setField(event.target.value)}><option value="">Any column</option>
          {(headers ?? []).map(key => <option key={key} value={key}>{labels[key] ?? human(key)}</option>)}</select></Field>
        <Field label="Column contains"><input className={input} disabled={!field} value={value} onChange={event => setValue(event.target.value)} /></Field>
        {kind !== 'part-master' && <><Field label="From date"><input className={input} type="date" value={start || bounds.first} onChange={event => setStart(event.target.value)} /></Field>
        <Field label="Through date"><input className={input} type="date" min={start || undefined} value={end || bounds.last} onChange={event => setEnd(event.target.value)} /></Field></>}
      </div>
      {kind === 'po' ? <>
        <Table rows={poRows} columns={rowColumns(['po_number', 'part_number', 'supplier_code', 'order_date', 'status'])}
          getKey={row => String(row.po_number)} details={row =>
            <Table rows={filtered.filter(line => line.po_number === row.po_number)} settings={false} getKey={line => Number(line.schedule_line)}
              columns={rowColumns(['schedule_line', 'quantity', 'received_quantity', 'open_quantity', 'due_date'])} />}
          empty="No purchase orders match these filters." />
        <div className="mt-2 text-right"><button className={button} disabled={!filtered.length}
          onClick={() => downloadCsv('po-schedule-lines.csv', [columns.map(c => c.label), ...filtered.map(row => columns.map(c => c.value(row)))])}>Export schedule lines CSV</button></div>
      </> : <Table rows={filtered} columns={columns} exportName={`${kind}-records.csv`}
        getKey={row => (headers ?? []).map(key => row[key]).join('|')}
        details={kind === 'supplier' ? row => {
          const materials = [...new Set(orders.filter(order => order.supplier_code === row.supplier_code).map(order => order.part_number))]
          return <p className="text-sm">Associated materials in purchase orders: {materials.length ? materials.join(', ') : 'None recorded.'}</p>
        } : undefined} empty={refresh ? 'No records found. Upload a CSV or adjust the filters.' : 'No records match these filters.'} />}
    </Panel>}
    {kind === 'bom' && rows && rows.length > 0 && <Panel title="Assembly hierarchy"><BomTree rows={filtered} /></Panel>}
    {kind === 'demand' && filtered.length > 0 && <Panel title="Demand by period">
      <div className="h-52"><ResponsiveContainer width="100%" height="100%"><BarChart data={Object.entries(demandByDate).sort().map(([period, quantity]) => ({ period, quantity }))}>
        <CartesianGrid vertical={false} stroke="#e2e8f0" /><XAxis dataKey="period" tick={{ fontSize: 11 }} /><YAxis /><Tooltip />
        <Bar dataKey="quantity" name="Demand" fill="#2f6fed" isAnimationActive={false} />
      </BarChart></ResponsiveContainer></div>
    </Panel>}
    {refresh && <div className="group fixed bottom-6 right-6 z-30 flex flex-col items-end gap-2">
      <div className="pointer-events-none flex translate-y-1 flex-col items-end gap-2 opacity-0 transition group-hover:pointer-events-auto group-hover:translate-y-0 group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:translate-y-0 group-focus-within:opacity-100">
        <button type="button" className={button + ' shadow-md'} disabled={!headers} title={!headers ? 'Waiting for the template endpoint' : undefined}
          onClick={() => headers && downloadCsv(`${kind}-template.csv`, [headers])}>Download CSV template</button>
        <button type="button" className={primary + ' shadow-md'} disabled={!headers} onClick={() => setParam('upload', '1')}>
          <Icon name="upload" />{kind === 'part-master' ? 'Import parts CSV' : 'Upload CSV'}
        </button>
      </div>
      <button type="button" aria-label="CSV actions" title="CSV actions"
        className={primary + ' h-12 w-12 rounded-full p-0 shadow-lg'}>
        <Icon name="upload" className="h-5 w-5" />
      </button>
    </div>}
    {refresh && upload && headers && <Upload key={kind} kind={kind} required={headers} demo={demo} close={() => setParam('upload', '')}
      done={() => {
        refresh()
        const ecr = params.get('ecr')
        if (ecr && /^[1-9]\d*$/.test(ecr)) navigate(`${resourcePath}/ecrs/${ecr}/readiness`)
        else setRetry(value => value + 1)
      }} onValidated={refresh} />}
  </div>
}
