import { useState } from 'react'
import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { Assessment, Row } from '../../api/resource'
import { Badge, DetailGrid, Empty, Table, date, human, input, number } from './ui'

export const assessmentTabs = ['BOM Impact', 'Purchase Orders',
  'Supplier & Lead Time', 'Cost Impact', 'Summary'] as const
export type AssessmentTab = typeof assessmentTabs[number]
export const finance = 'Awaiting finance input'
const unavailable = 'Unavailable'

const dayMs = 86400000

function Rows({ rows, fields, detail }: { rows: Row[]; fields: string[]; detail?: (row: Row) => React.ReactNode }) {
  return <Table<{ row: Row; index: number }> rows={rows.map((row, index) => ({ row, index }))} getKey={entry => entry.index} settings={false}
    columns={fields.map(field => ({ id: field, label: human(field), value: entry => {
      const value = entry.row[field]
      return typeof value === 'boolean' ? (value ? 'Yes' : 'No') : value
    }, numeric: rows.some(row => typeof row[field] === 'number'),
      render: field === 'risk_severity'
        ? entry => <Badge value={String(entry.row[field] ?? unavailable)} /> : undefined }))} details={detail && (entry => detail(entry.row))} />
}

function assessmentMoney(value: number | null | undefined, currency: Assessment['currency']) {
  if (value == null) return finance
  return currency && /^[A-Z]{3}$/.test(currency)
    ? new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(value)
    : new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(value)
}

function inventoryTotals(inventory: Row[], part: string) {
  const rows = inventory.filter(row => row.part_number === part)
  if (!rows.length) return null
  const total = (field: string) => rows.reduce((sum, row) => sum + Number(row[field]), 0)
  const reserved = total('reserved')
  return { reserved, available: total('on_hand') - reserved, safety: total('safety_stock') }
}

export function DatedStockEvidence({ evidence, section = 'all' }: { evidence: Assessment; section?: 'all' | 'chart' | 'table' }) {
  const [side, setSide] = useState('all')
  const [hoveredSeries, setHoveredSeries] = useState<string | null>(null)
  const { analysis, dated_balances: balances, ecr, inventory, parts } = evidence
  const partNumbers = parts.map(part => String(part?.part_number ?? ''))
  const stock = partNumbers.map(part => inventoryTotals(inventory, part))
  const projection = analysis?.projection ?? []
  const weeks = projection.flatMap(week => (['old', 'new'] as const).map((part, index) => {
    const shortage = week[`${part}_shortage`]
    const minimum = week[`${part}_min_stock`]
    const safety = stock[index]?.safety
    return { side: String(index), period_start: week.starts, part_number: partNumbers[index],
      opening_available: week[`${part}_opening`] ?? null, incoming_supply: week[`${part}_po_receipts`],
      expected_demand: week[`${part}_demand`], projected_closing: week[`${part}_stock`],
      shortage_quantity: shortage ?? null,
      safety_stock_violation: minimum == null || safety == null ? null : minimum < safety,
      risk_severity: shortage == null ? unavailable : shortage > 0 ? 'High' : minimum != null && safety != null && minimum < safety ? 'Medium' : 'Low' }
  })).filter(row => side === 'all' || row.side === side)
  return <div className="space-y-4">
    {section !== 'table' && (balances?.length ? <>
      <div className="h-56" role="img" aria-label="Stock balances by receipt and demand date. The values are available below.">
        <ResponsiveContainer><LineChart data={balances.map(point => ({ ...point, day: Date.parse(point.date) }))}>
          <CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="day" type="number" domain={['dataMin', 'dataMax']} tickFormatter={value => { const iso = new Date(Number(value)).toISOString().slice(0, 10); return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` }} />
          <YAxis /><Tooltip labelFormatter={value => { const iso = new Date(Number(value)).toISOString().slice(0, 10); return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` }} />
          <Legend onMouseEnter={entry => setHoveredSeries(entry.dataKey ? String(entry.dataKey) : null)} onMouseLeave={() => setHoveredSeries(null)} />
          <ReferenceLine y={0} /><ReferenceLine x={Date.parse(ecr.proposed_effective_date)} label="Cutover" />
          {[
            ['old_balance', `${parts[0]?.part_number ?? 'Old part'} stock`, '#475569', undefined],
            ['new_balance', `${parts[1]?.part_number ?? 'New part'} stock`, '#2563eb', undefined],
            ['old_demand', `${parts[0]?.part_number ?? 'Old part'} demand`, '#ea580c', '6 3'],
            ['new_demand', `${parts[1]?.part_number ?? 'New part'} demand`, '#dc2626', '6 3'],
            ['old_supply', `${parts[0]?.part_number ?? 'Old part'} PO supply`, '#0f766e', '2 3'],
            ['new_supply', `${parts[1]?.part_number ?? 'New part'} PO supply`, '#7c3aed', '2 3'],
          ].map(([key, name, color, dash]) => (
            <Line key={key} type="monotone" dataKey={key} name={name} stroke={color} strokeDasharray={dash}
              strokeWidth={hoveredSeries === key ? 3.5 : 2}
              strokeOpacity={!hoveredSeries || hoveredSeries === key ? 1 : 0.2}
              dot={false} />
          ))}
        </LineChart></ResponsiveContainer>
      </div>
    </> : <Empty>No dated stock balances are available for this run.</Empty>)}
    {section !== 'chart' && <div className="space-y-3">
      <div className="flex flex-nowrap items-center justify-between gap-2">
        <h4 className="text-lg font-semibold">Demand &amp; shortage forecast</h4>
        <select className="w-32 shrink-0 rounded-md border border-slate-300 bg-white px-2 py-1 text-sm" aria-label="Filter demand and shortage by part" value={side} onChange={ev => setSide(ev.target.value)}>
          <option value="all">Both parts</option><option value="0">Old part</option><option value="1">New part</option>
        </select>
      </div>
      <Rows rows={weeks} fields={['period_start', 'part_number', 'opening_available', 'incoming_supply', 'expected_demand',
        'projected_closing', 'shortage_quantity', 'safety_stock_violation', 'risk_severity']} />
    </div>}
  </div>
}

export function AssessmentEvidence({ evidence, tab, interactive = true }: {
  evidence: Assessment; tab: AssessmentTab; interactive?: boolean
}) {
  const [search, setSearch] = useState('')
  const [side, setSide] = useState('all')
  const { analysis: run, ecr, parts, inventory, orders, suppliers, constraints, restrictions } = evidence
  const partNumbers = parts.map(part => String(part?.part_number ?? ''))
  const prices = partNumbers.map(part => evidence.prices.find(row => row.part_number === part)?.unit_price)
    .map(value => typeof value === 'number' ? value : null)
  const formatMoney = (value: number | null | undefined) => assessmentMoney(value, evidence.currency)
  const stock = partNumbers.map(part => inventoryTotals(inventory, part))
  const projection = run?.projection ?? []
  const final = projection[projection.length - 1]
  const demand = (column: 'old_demand' | 'new_demand') => projection.length
    ? projection.reduce((total, week) => total + week[column], 0) : null
  const oldOpenPo = evidence.has_planning_data && partNumbers[0]
    ? orders.filter(row => row.part_number === partNumbers[0] && row.status === 'open')
      .reduce((sum, row) => sum + Number(row.open_quantity), 0) : null
  const forecastEffectivity = projection.find(row => row.effectivity)?.starts
  const oldExposure = run?.exposure.old_obsolete_quantity
  const exposureValue = run?.exposure.old_obsolete_value

  if (tab === 'BOM Impact') {
    const rows: Row[] = evidence.bom.map(row => ({ ...row, parent_name: evidence.part_names[String(row.parent_part)],
      component_name: evidence.part_names[String(row.component_part)] }))
    const assemblies = run?.affected_assemblies ?? []
    const products = ecr.affected_products ?? []
    const tree = (parent: string, seen: string[]): React.ReactNode => rows.filter(row => row.parent_part === parent)
      .map(row => {
        const child = String(row.component_part)
        const hasChildren = !seen.includes(child) && seen.length < 30 && rows.some(line => line.parent_part === child)
        return <li key={child} className="relative pl-4 before:absolute before:left-0 before:top-3 before:h-px before:w-3 before:bg-slate-300">
          <div className="flex flex-wrap items-center gap-2 py-1 text-sm">
            <span className="font-mono font-medium text-slate-900">{child}</span>
            {evidence.part_names[child] && <span className="text-slate-500">{evidence.part_names[child]}</span>}
            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs font-medium text-slate-700">× {String(row.quantity)}</span>
          </div>
          {hasChildren && <details className="ml-2 mt-1 border-l border-slate-200 pl-2">
            <summary className="cursor-pointer text-xs font-medium text-brand-700 hover:underline">Components</summary>
            <ul className="mt-1 space-y-0.5 border-l border-slate-200">{tree(child, [...seen, child])}</ul>
          </details>}
        </li>
      })
    return <div className="space-y-3">
      <DetailGrid pairs={[[ 'Affected assemblies', number(run?.affected_assemblies.length)],
        ['Affected products in ECR', products.length ? `${products.length} · ${products.join(', ')}` : 'None listed'],
        ['Replacement', <span className="inline-flex flex-wrap items-center gap-1.5">
          <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs font-medium text-slate-700">{partNumbers[0] || 'Old part'}</span>
          <span className="text-slate-400">→</span>
          <span className="rounded bg-blue-50 px-2 py-0.5 font-mono text-xs font-medium text-blue-700">{partNumbers[1] || 'New part'}</span>
        </span>],
        ['Replacement quantity', 'Not specified']]} />
      {interactive && <input className={input} aria-label="Search affected assemblies" placeholder="Search by part or assembly"
        value={search} onChange={event => setSearch(event.target.value)} />}
      {!!evidence.build_requirements?.length && <div><h4>Planned build requirements</h4><p>Assumes one replacement per old component. These quantities explain demand.</p>
        <Rows rows={evidence.build_requirements} fields={['assembly_part', 'build_date', 'build_quantity', 'old_required', 'new_required', 'issue']} /></div>}
      <Rows rows={rows.filter(row => !interactive || Object.values(row).join(' ').toLowerCase().includes(search.toLowerCase()))}
        fields={['parent_part', 'parent_name', 'component_part', 'component_name', 'quantity']} />
      {assemblies.length > 0 && <div className="space-y-2">
        <h4 className="font-semibold text-slate-900">Assembly hierarchy</h4>
        <div className="space-y-2">{assemblies.map(assembly =>
          <details key={assembly} className="group rounded-lg border border-slate-200 bg-white">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2.5 text-sm font-medium text-slate-900 hover:bg-slate-50">
              <span><span className="font-mono text-brand-700">{assembly}</span>{evidence.part_names[assembly] ? <span className="ml-2 font-normal text-slate-600">{evidence.part_names[assembly]}</span> : null}</span>
              <span className="text-xs text-slate-400 group-open:rotate-90 transition-transform">▸</span>
            </summary>
            <ul className="border-t border-slate-100 px-3 py-2 ml-3 border-l border-l-slate-200 space-y-0.5">{tree(assembly, [assembly])}</ul>
          </details>)}</div>
      </div>}
    </div>
  }
  if (tab === 'Purchase Orders') {
    const arrival = (row: Row) => row.status !== 'open' ? 'Not applicable' :
      String(row.due_date) > ecr.proposed_effective_date ? 'After effectivity' : 'On or before effectivity'
    const rows: Row[] = orders.filter(row => !interactive || side === 'all' || row.part_number === partNumbers[Number(side)])
      .map(row => ({ ...row, delivery_feasibility: arrival(row),
        supplier_name: suppliers.find(supplier => supplier.supplier_code === row.supplier_code)?.name ?? null }))
    return <div className="space-y-3">
      {interactive && <select className={input} aria-label="Filter purchase orders by part" value={side} onChange={ev => setSide(ev.target.value)}>
        <option value="all">Both parts</option><option value="0">Old part</option><option value="1">New part</option>
      </select>}
      <Rows rows={[...new Map(rows.map(row => [row.po_number, row])).values()]}
        fields={['po_number', 'part_number', 'supplier_code', 'supplier_name', 'order_date', 'status']}
        detail={order => <Rows rows={rows.filter(row => row.po_number === order.po_number)}
          fields={['schedule_line', 'due_date', 'quantity', 'received_quantity', 'open_quantity', 'delivery_feasibility']} />} />
      <h4 className="font-semibold">Incoming delivery timeline</h4>
      <Rows rows={rows.filter(row => row.status === 'open' && Number(row.open_quantity) > 0)
        .sort((a, b) => String(a.due_date).localeCompare(String(b.due_date)))}
        fields={['due_date', 'po_number', 'schedule_line', 'part_number', 'open_quantity', 'delivery_feasibility']} />
      <p className="text-sm text-slate-600">Use the PO comments to record recommended cancellation, deferral, or expedite actions.</p>
    </div>
  }
  if (tab === 'Supplier & Lead Time') {
    const rows = suppliers.flatMap(supplier => Object.entries(evidence.part_suppliers)
      .filter(([, codes]) => codes.includes(String(supplier.supplier_code))).map(([part, _codes]) => {
        const matching = orders.filter(po => po.part_number === part && po.supplier_code === supplier.supplier_code &&
          po.status === 'open' && Number(po.open_quantity) > 0)
        const expected = matching.map(po => String(po.due_date)).sort()[0]
        const required = ecr.proposed_effective_date
        const gap = expected ? (Date.parse(expected) - Date.parse(required)) / dayMs : null
        const partId = parts.find(material => material?.part_number === part)?.id
        const limits = constraints.filter(rule => rule.constraint_type === 'max_expedite_days' &&
          (rule.part_id == null || rule.part_id === partId) &&
          (!rule.effective_from || required >= rule.effective_from) && (!rule.effective_until || required <= rule.effective_until))
          .map(rule => Number(rule.value)).filter(Number.isFinite)
        return {
          ...supplier, associated_material: part, on_time_delivery: typeof supplier.on_time_rate === 'number'
            ? new Intl.NumberFormat(undefined, { style: 'percent' }).format(supplier.on_time_rate) : null,
          required_delivery: required, earliest_scheduled_delivery: expected ?? null, lead_time_gap_days: gap,
          required_expedite_days: gap === null ? null : Math.max(0, gap),
          maximum_expedite_days: limits.length ? Math.min(...limits) : null,
          delivery_feasibility: gap === null ? unavailable : gap <= 0 ? 'First schedule on time' : 'First schedule late',
        }
      }))
    return <div className="space-y-3">
      <Rows rows={rows} fields={['supplier_code', 'name', 'associated_material', 'lead_time_days', 'on_time_delivery',
        'required_delivery', 'earliest_scheduled_delivery', 'lead_time_gap_days', 'required_expedite_days',
        'maximum_expedite_days', 'delivery_feasibility']} />
      <h4 className="font-semibold">Supplier restrictions</h4>
      <Rows rows={restrictions} fields={['supplier_code', 'part_number', 'reason']} />
    </div>
  }
  if (tab === 'Cost Impact') {
    const [old, next] = prices
    const difference = old != null && next != null ? next - old : null
    const required = demand('new_demand')
    return <DetailGrid pairs={[
      ['Old unit price', formatMoney(old)], ['New unit price', formatMoney(next)], ['Unit price difference', formatMoney(difference)],
      ['Percentage difference', old != null && old > 0 && difference != null ? `${number(difference / old * 100)}%` : unavailable],
      ['Estimated material cost for projected new-part demand', formatMoney(required != null && next != null ? required * next : null)],
      ['Material value at risk', formatMoney(exposureValue)],
    ]} />
  }
  if (tab === 'Stock Disposal') return <DetailGrid pairs={[
    ['Projected remaining old-part stock', number(final?.old_stock)], ['Reserved old-part stock', number(stock[0]?.reserved)],
    ['Expected old-part consumption', number(demand('old_demand'))], ['Outstanding old-part POs', number(oldOpenPo)],
    ['Potential obsolete stock', number(oldExposure)], ['Material value at risk', formatMoney(exposureValue)], ['Disposal cost', finance],
  ]} />
  return <DetailGrid pairs={[
    ['Analysis run', run?.run_id], ['Snapshot', run?.snapshot_id], ['Analysis timestamp', date(run?.created_at, true)],
    ['Old-part exposure', number(oldExposure)], ['New-part shortage', number(run?.new_shortage_quantity)],
    ['Supplier feasibility', run ? run.conflicts.find(conflict => conflict.rule_id.includes('LEAD_TIME'))?.message ?? 'No lead-time conflict identified' : unavailable],
    ['Material value at risk', formatMoney(exposureValue)],
    ['Recommended scenario', run?.recommended_scenario], ['Recommended effective date', unavailable], ['Finance', finance],
  ]} />
}
