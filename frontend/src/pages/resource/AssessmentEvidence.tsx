import { useState } from 'react'
import { Bar, BarChart, CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { Assessment, Row } from '../../api/resource'
import { Badge, DetailGrid, Empty, Table, date, human, input, number } from './ui'

export const assessmentTabs = ['BOM Impact', 'Stock Exposure', 'Purchase Orders', 'Demand & Shortage',
  'Supplier & Lead Time', 'Constraint Conflicts', 'Cost Impact', 'Stock Disposal', 'Summary'] as const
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
      render: field === 'risk_severity' || field === 'constraint_status'
        ? entry => <Badge value={String(entry.row[field] ?? unavailable)} /> : undefined }))} details={detail && (entry => detail(entry.row))} />
}

function assessmentMoney(value: number | null | undefined, currency: Assessment['currency']) {
  if (value == null) return finance
  return currency && /^[A-Z]{3}$/.test(currency)
    ? new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(value)
    : `${number(value)} (currency unspecified)`
}

function inventoryTotals(inventory: Row[], part: string) {
  const rows = inventory.filter(row => row.part_number === part)
  if (!rows.length) return null
  const total = (field: string) => rows.reduce((sum, row) => sum + Number(row[field]), 0)
  const on_hand = total('on_hand')
  const reserved = total('reserved')
  return { on_hand, reserved, available: on_hand - reserved, safety: total('safety_stock') }
}

export function DatedStockEvidence({ evidence }: { evidence: Assessment }) {
  const { analysis, currency, dated_balances: balances, ecr, inventory, parts, prices } = evidence
  return <div className="space-y-4">
    {balances?.length ? <>
      <div className="h-56" role="img" aria-label="Stock balances by receipt and demand date. The values are available below.">
        <ResponsiveContainer><LineChart data={balances.map(point => ({ ...point, day: Date.parse(point.date) }))}>
          <CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="day" type="number" domain={['dataMin', 'dataMax']} tickFormatter={value => new Date(value).toISOString().slice(5, 10)} />
          <YAxis /><Tooltip labelFormatter={value => new Date(Number(value)).toISOString().slice(0, 10)} />
          <ReferenceLine y={0} /><ReferenceLine x={Date.parse(ecr.proposed_effective_date)} label="Cutover" />
          <Line type="stepAfter" dataKey="old_balance" name={String(parts[0]?.part_number ?? 'Old part')} stroke="#475569" />
          <Line type="stepAfter" dataKey="new_balance" name={String(parts[1]?.part_number ?? 'New part')} stroke="#2563eb" />
        </LineChart></ResponsiveContainer>
      </div>
      <details><summary className="cursor-pointer">Inspect dated quantities</summary><Rows rows={balances} fields={['date', 'old_balance', 'new_balance', 'new_shortage', 'new_buffer_gap']} /></details>
    </> : <Empty>No dated stock balances are available for this run.</Empty>}
    <DetailGrid pairs={[[ 'Affected assemblies', number(analysis?.affected_assemblies.length) ]]} />
    <Rows fields={['part_number', 'name', 'category', 'unit_price', 'available_stock']} rows={parts.flatMap(part => {
      if (!part) return []
      const partNumber = String(part.part_number)
      const price = prices.find(row => row.part_number === partNumber)?.unit_price
      return [{ ...part, unit_price: assessmentMoney(typeof price === 'number' ? price : null, currency),
        available_stock: inventoryTotals(inventory, partNumber)?.available ?? null }]
    })} />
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
  const po = partNumbers.map(part => !evidence.has_planning_data || !part ? null : orders.filter(row => row.part_number === part && row.status === 'open')
    .reduce((sum, row) => sum + Number(row.open_quantity), 0))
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
        return <li key={child}>{child} × {row.quantity}
          {!seen.includes(child) && seen.length < 30 && rows.some(line => line.parent_part === child) &&
            <details className="ml-3"><summary>Components</summary><ul className="ml-3">{tree(child, [...seen, child])}</ul></details>}
        </li>
      })
    return <div className="space-y-3">
      <DetailGrid pairs={[[ 'Affected assemblies', number(run?.affected_assemblies.length)],
        ['Affected products in ECR', products.length ? `${products.length} · ${products.join(', ')}` : unavailable],
        ['Replacement', partNumbers.join(' → ')], ['Replacement quantity', unavailable]]} />
      {interactive && <input className={input} aria-label="Search affected assemblies" placeholder="Search by part or assembly"
        value={search} onChange={event => setSearch(event.target.value)} />}
      {!!evidence.build_requirements?.length && <div><h4>Planned build requirements</h4><p>Assumes one replacement per old component. These quantities explain demand.</p>
        <Rows rows={evidence.build_requirements} fields={['assembly_part', 'build_date', 'build_quantity', 'old_required', 'new_required', 'issue']} /></div>}
      <Rows rows={rows.filter(row => !interactive || Object.values(row).join(' ').toLowerCase().includes(search.toLowerCase()))}
        fields={['parent_part', 'parent_name', 'component_part', 'component_name', 'quantity']} />
      {assemblies.length > 0 && <div><h4 className="font-semibold">Assembly hierarchy</h4>{assemblies.map(assembly =>
        <details key={assembly}><summary>{assembly} · {evidence.part_names[assembly]}</summary>
          <ul className="ml-5">{tree(assembly, [assembly])}</ul></details>)}</div>}
    </div>
  }
  if (tab === 'Stock Exposure') return <div className="space-y-3">
    <Rows fields={['part_number', 'on_hand', 'reserved', 'available', 'safety_stock', 'outstanding_po',
      'expected_consumption', 'projected_remaining', 'potential_excess', 'potential_obsolete', 'exposure_value']}
    rows={partNumbers.map((part, i) => ({
      part_number: part, on_hand: stock[i]?.on_hand ?? null, reserved: stock[i]?.reserved ?? null,
      available: stock[i]?.available ?? null, safety_stock: stock[i]?.safety ?? null, outstanding_po: po[i],
      expected_consumption: demand(i ? 'new_demand' : 'old_demand'), projected_remaining: (i ? final?.new_stock : final?.old_stock) ?? null,
      potential_excess: i ? run?.exposure.new_excess_quantity ?? null : null,
      potential_obsolete: i ? null : oldExposure ?? null,
      exposure_value: formatMoney(i ? run?.exposure.new_excess_value : exposureValue),
    }))} />
    {stock.some(Boolean) && <div className="h-48" role="img" aria-label="Old and new part on-hand and available inventory">
      <ResponsiveContainer><BarChart data={stock.map((row, i) => ({ ...row, part: partNumbers[i] }))}>
        <CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="part" /><YAxis /><Tooltip />
        <Bar dataKey="on_hand" name="On hand" fill="#102a5c" isAnimationActive={false} />
        <Bar dataKey="available" name="Available" fill="#2f6fed" isAnimationActive={false} />
      </BarChart></ResponsiveContainer>
    </div>}
    <h4 className="font-semibold">Warehouse balances</h4>
    <Rows rows={inventory.map(row => ({ ...row, available: Number(row.on_hand) - Number(row.reserved) }))}
      fields={['part_number', 'location', 'on_hand', 'reserved', 'available', 'safety_stock']} />
  </div>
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
  if (tab === 'Demand & Shortage') {
    const weeks = projection.flatMap(week => (['old', 'new'] as const).map((part, index) => {
      const shortage = week[`${part}_shortage`]
      const minimum = week[`${part}_min_stock`]
      const safety = stock[index]?.safety
      return { period_start: week.starts, part_number: partNumbers[index], opening_available: week[`${part}_opening`] ?? null,
        incoming_supply: week[`${part}_po_receipts`], expected_demand: week[`${part}_demand`],
        projected_closing: week[`${part}_stock`], shortage_quantity: shortage ?? null,
        safety_stock_violation: minimum == null || safety == null ? null : minimum < safety,
        risk_severity: shortage == null ? unavailable : shortage > 0 ? 'High' : minimum != null && safety != null && minimum < safety ? 'Medium' : 'Low' }
    }))
    const shortages = projection.filter(week => (week.new_shortage ?? 0) > 0)
    const lastShortage = shortages[shortages.length - 1]
    const recovery = lastShortage ? projection.find(week => week.week > lastShortage.week && week.new_shortage === 0) : null
    return <div className="space-y-3">
      <DetailGrid pairs={[[ 'Reference date', date(run?.as_of)], ['Horizon (weeks)', number(run?.horizon_weeks)],
        ['Old-part demand', number(demand('old_demand'))], ['New-part demand', number(demand('new_demand'))],
        ['New-part shortage', number(run?.new_shortage_quantity)], ['Earliest new-part shortage', date(shortages[0]?.starts)],
        ['New-part shortage periods', projection.some(week => week.new_shortage != null) ? shortages.length : unavailable],
        ['New-part recovery period', date(recovery?.starts)], ['Proposed effective date', date(ecr.proposed_effective_date)]]} />
      {projection.length > 0 && <div className="h-56" role="img" aria-label="Weekly new-part demand and supply, and projected stock for both parts">
        <ResponsiveContainer><LineChart data={projection}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="starts" /><YAxis /><Tooltip />
          {forecastEffectivity && <ReferenceLine x={forecastEffectivity} stroke="#9a3412" label="Effectivity" />}
          <ReferenceLine y={0} stroke="#991b1b" />
          {[['old_stock', 'Old closing stock', '#0f766e'], ['new_stock', 'New closing stock', '#991b1b'],
            ['new_demand', 'New demand', '#102a5c'], ['new_po_receipts', 'New incoming supply', '#2f6fed']].map(([key, label, color]) =>
            <Line key={key} dataKey={key} name={label} stroke={color} dot={false} isAnimationActive={false} />)}
        </LineChart></ResponsiveContainer>
      </div>}
      <Rows rows={weeks} fields={['period_start', 'part_number', 'opening_available', 'incoming_supply', 'expected_demand',
        'projected_closing', 'shortage_quantity', 'safety_stock_violation', 'risk_severity']} />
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
  if (tab === 'Constraint Conflicts') return <div className="space-y-3">
    <Rows rows={constraints.map(rule => {
      const effective = ecr.proposed_effective_date
      const applicable = (!rule.effective_from || rule.effective_from <= effective) && (!rule.effective_until || rule.effective_until >= effective)
      const [start, end] = rule.value.split(':')
      const days = run ? (Date.parse(effective) - Date.parse(run.as_of)) / dayMs : null
      let status = 'Unavailable'
      if (!applicable || rule.active === false) status = 'Not applicable'
      else if (rule.constraint_type === 'blackout_window' && start && end) status = start <= effective && effective <= end ? 'Violated' : 'Satisfied'
      else if (rule.constraint_type === 'min_validation_days' && days != null) status = days < Number(rule.value) ? 'Violated' : 'Satisfied'
      const measurement = rule.constraint_type === 'min_validation_days' ? days : null
      return { ...rule, measured_days: measurement, scope: rule.part_id == null ? 'All parts' : parts.find(part => part?.id === rule.part_id)?.part_number ?? unavailable,
        constraint_status: status }
    })} fields={['name', 'constraint_type', 'scope', 'value', 'effective_from', 'effective_until', 'measured_days', 'constraint_status']} />
    <p className="text-sm text-slate-600">Capacity utilization and restricted activities are unavailable when the source data does not define them.</p>
    <h4 className="font-semibold">Analysis conflicts</h4>
    {run?.conflicts.length ? run.conflicts.map((issue, index) => <div key={index} className="rounded border p-3 text-sm">
      <Badge value={issue.severity} /> <strong>{issue.rule_id}</strong>
      <p>{issue.message}</p><p>{issue.recommendation}</p>
    </div>) : <Empty>{run ? 'No conflicts identified.' : 'Analysis unavailable.'}</Empty>}
  </div>
  if (tab === 'Cost Impact') {
    const [old, next] = prices
    const difference = old != null && next != null ? next - old : null
    const required = demand('new_demand')
    return <DetailGrid pairs={[
      ['Old unit price', formatMoney(old)], ['New unit price', formatMoney(next)], ['Unit price difference', formatMoney(difference)],
      ['Percentage difference', old != null && old > 0 && difference != null ? `${number(difference / old * 100)}%` : unavailable],
      ['Estimated material cost for projected new-part demand', formatMoney(required != null && next != null ? required * next : null)],
      ['Potential new-part excess stock value', formatMoney(run?.exposure.new_excess_value)],
      ['Material value at risk', formatMoney(exposureValue)],
      ...['PO cancellation cost', 'PO deferral cost', 'Expedite cost', 'Disposal cost', 'Total financial impact', 'Profit impact'].map(label => [label, finance] as [string, string]),
    ]} />
  }
  if (tab === 'Stock Disposal') return <DetailGrid pairs={[
    ['Projected remaining old-part stock', number(final?.old_stock)], ['Reserved old-part stock', number(stock[0]?.reserved)],
    ['Expected old-part consumption', number(demand('old_demand'))], ['Outstanding old-part POs', number(po[0])],
    ['Potential obsolete stock', number(oldExposure)], ['Material value at risk', formatMoney(exposureValue)], ['Disposal cost', finance],
  ]} />
  return <DetailGrid pairs={[
    ['Analysis run', run?.run_id], ['Snapshot', run?.snapshot_id], ['Analysis timestamp', date(run?.created_at, true)],
    ['Old-part exposure', number(oldExposure)], ['New-part shortage', number(run?.new_shortage_quantity)],
    ['Supplier feasibility', run ? run.conflicts.find(conflict => conflict.rule_id.includes('LEAD_TIME'))?.message ?? 'No lead-time conflict identified' : unavailable],
    ['Constraint and planning conflicts', run?.conflicts.length], ['Material value at risk', formatMoney(exposureValue)],
    ['Recommended scenario', run?.recommended_scenario], ['Recommended effective date', unavailable], ['Finance', finance],
  ]} />
}
