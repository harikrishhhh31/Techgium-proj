import { useEffect, useState } from 'react'
import { api } from '../api/client'
import { XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend, ComposedChart, Line, Bar, Area } from 'recharts'
import { PageHeader, Panel, KpiCard, StatusBadge, LoadingBlock, ErrorBanner, EmptyState } from '../components/ui'
import { formatINR, formatNumber } from '../lib/format'

export default function MaterialPlanning() {
  const [inventory, setInventory] = useState<any[]>([])
  const [pos, setPos] = useState<any[]>([])
  const [parts, setParts] = useState<any[]>([])
  const [selectedPart, setSelectedPart] = useState<number | null>(null)
  const [forecast, setForecast] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => { (async () => {
    try {
      setLoading(true)
      const [inv, p, ps] = await Promise.all([api.get<any[]>('/inventory'), api.get<any[]>('/purchase-orders'), api.get<any[]>('/parts')])
      setInventory(inv); setPos(p); setParts(ps)
      if (ps.length > 0) setSelectedPart(ps[0].id)
    } catch (e:any) { setError(e.message) } finally { setLoading(false) }
  })() }, [])

  useEffect(() => { (async () => {
    if (!selectedPart) return
    try {
      const f = await api.get<any>(`/parts/${selectedPart}/forecast?horizon_weeks=26`)
      setForecast(f)
    } catch (e:any) { setError(e.message) }
  })() }, [selectedPart])

  const chartData = [
    ...(forecast?.history || []).map((h:any) => ({ week: String(h.week_start).slice(5), actual: h.demand_qty, forecast: null, lower: null, band: null })),
    ...(forecast?.forecast || []).map((f:any) => ({ week: String(f.week_start).slice(5), actual: null, forecast: f.forecast_qty, lower: f.lower, band: Math.max(0, (f.upper ?? 0) - (f.lower ?? 0)) }))
  ]

  const atRisk = inventory.filter(i => i.available < i.safety_stock)
  const totalInvInr = inventory.reduce((s, i) => s + (i.inventory_value_money?.amount_inr || 0), 0)
  const openPoInr = pos.filter(p => p.status === 'open').reduce((s, p) => s + (p.line_value_money?.amount_inr || 0), 0)

  if (loading) return <LoadingBlock label="Loading material planning workspace..." />
  return (
    <div className="space-y-6">
      <PageHeader
        title="Material Planning"
        subtitle="Inventory position, purchase-order exposure, and demand forecast by part. Financial values shown in INR (converted from source currency using stored FX metadata)."
      />
      {error && <ErrorBanner message={error} />}

      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
        <KpiCard label="Inventory Value" value={formatINR(totalInvInr, 0)} sub="On-hand + in-transit (INR)" tone="blue" />
        <KpiCard label="Open PO Value" value={formatINR(openPoInr, 0)} sub="Open quantity exposure (INR)" />
        <KpiCard label="Parts Below Safety" value={atRisk.length} sub="Available < safety stock" tone={atRisk.length > 0 ? 'red' : 'green'} />
        <KpiCard label="Forecast Horizon" value="26 weeks" sub={forecast?.model ? `Model: ${forecast.model}` : 'Select a part'} />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <Panel title="Inventory Position" subtitle="Available, reserved, in-transit, and safety stock by part (units) with INR valuation.">
          <div className="table-wrap max-h-[420px]">
            <table className="data-table">
              <thead><tr>
                <th>Part</th><th>On hand</th><th>Reserved</th><th>Available</th><th>In transit</th><th>Safety</th><th>Value (INR)</th>
              </tr></thead>
              <tbody>
                {inventory.map(i => (
                  <tr key={i.id} className={i.available < i.safety_stock ? 'bg-red-50/40' : ''}>
                    <td className="font-medium text-slate-900">{i.part_number}<div className="text-xs text-slate-500 font-normal">{i.part_name}</div></td>
                    <td className="tabular-nums">{formatNumber(i.on_hand, 0)}</td>
                    <td className="tabular-nums">{formatNumber(i.reserved, 0)}</td>
                    <td className={`tabular-nums font-medium ${i.available < i.safety_stock ? 'text-red-700' : 'text-slate-800'}`}>{formatNumber(i.available, 0)}</td>
                    <td className="tabular-nums">{formatNumber(i.in_transit, 0)}</td>
                    <td className="tabular-nums">{formatNumber(i.safety_stock, 0)}</td>
                    <td className="tabular-nums">{formatINR(i.inventory_value_money?.amount_inr, 0)}</td>
                  </tr>
                ))}
                {inventory.length === 0 && <tr><td colSpan={7}><EmptyState title="No inventory records" /></td></tr>}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel title="Purchase Orders" subtitle="Open and historical POs with source-currency and INR value.">
          <div className="table-wrap max-h-[420px]">
            <table className="data-table">
              <thead><tr>
                <th>PO</th><th>Part</th><th>Supplier</th><th>Open Qty</th><th>Expected</th><th>Value (INR)</th><th>Status</th>
              </tr></thead>
              <tbody>
                {pos.map(p => (
                  <tr key={p.id}>
                    <td className="font-medium">{p.po_number}</td>
                    <td>{p.part_number}</td>
                    <td className="text-slate-600">{p.supplier_name}</td>
                    <td className="tabular-nums">{formatNumber(p.open_qty, 0)}</td>
                    <td className="text-slate-600">{p.expected_date}</td>
                    <td className="tabular-nums" title={`Source ${p.currency || 'USD'} ${formatNumber((p.open_qty||0)*(p.unit_cost||0),2)}`}>{formatINR(p.line_value_money?.amount_inr, 0)}</td>
                    <td><StatusBadge status={p.status} /></td>
                  </tr>
                ))}
                {pos.length === 0 && <tr><td colSpan={7}><EmptyState title="No purchase orders" /></td></tr>}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>

      <Panel title="Demand Forecast (26 weeks)" subtitle="Historical demand and model forecast with uncertainty band. Forecast is statistical/proxy on synthetic demo data.">
        <div className="flex flex-col md:flex-row md:items-end gap-4 mb-4">
          <div className="md:w-96">
            <label className="label">Part</label>
            <select className="input" value={selectedPart ?? ''} onChange={e => setSelectedPart(Number(e.target.value))}>
              {parts.map(p => <option key={p.id} value={p.id}>{p.part_number} — {p.name}</option>)}
            </select>
          </div>
          {forecast && (
            <div className="text-xs text-slate-500 space-y-1">
              <div>Model: <span className="font-medium text-slate-700">{forecast.model}</span> · Horizon: {forecast.horizon_weeks}w</div>
              <div>Metrics (holdout): MAE {forecast.metrics?.mae ?? '—'}, RMSE {forecast.metrics?.rmse ?? '—'}, MAPE {forecast.metrics?.mape_percent ?? '—'}%</div>
            </div>
          )}
        </div>
        <div className="h-96">
          {chartData.length > 0 ? (
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={chartData} margin={{ top: 10, right: 20, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" vertical={false} />
                <XAxis dataKey="week" tick={{ fontSize: 10, fill: '#94a3b8' }} tickLine={false} axisLine={{ stroke: '#e5e7eb' }} />
                <YAxis width={44} tick={{ fontSize: 10, fill: '#94a3b8' }} tickLine={false} axisLine={false} label={{ value: 'Units', angle: -90, position: 'insideLeft', style: { fontSize: 10, fill: '#94a3b8' } }} />
                <Tooltip contentStyle={{ fontSize: 11, borderRadius: 6, border: '1px solid #e2e8f0' }} formatter={(v: any, n: any) => v == null ? ['—', n] : [`${Number(v).toFixed(2)} units`, n]} />
                <Legend wrapperStyle={{ fontSize: 11, paddingTop: 6 }} iconSize={8} />
                <Area type="monotone" dataKey="lower" stackId="band" stroke="none" fill="transparent" name="Lower bound" legendType="none" tooltipType="none" />
                <Area type="monotone" dataKey="band" stackId="band" stroke="none" fill="#bfdbfe" fillOpacity={0.7} name="80% interval" />
                <Line type="monotone" dataKey="actual" stroke="#1f2937" name="Actual demand" dot={false} strokeWidth={1.75} />
                <Line type="monotone" dataKey="forecast" stroke="#2f6fed" name="Forecast" dot={false} strokeWidth={1.75} />
              </ComposedChart>
            </ResponsiveContainer>
          ) : <EmptyState title="No forecast data" detail="Select a part with demand history." />}
        </div>
      </Panel>
    </div>
  )
}