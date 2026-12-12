import { useEffect, useState } from 'react'
import { api } from '../api/client'
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend, ComposedChart, Bar } from 'recharts'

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

  const chartData = (forecast?.history || []).map((h:any) => ({ week: h.week_start.slice(5), actual: h.demand_qty, forecast: null, lower: null, upper: null }))
    .concat((forecast?.forecast || []).map((f:any) => ({ week: f.week_start.slice(5), actual: null, forecast: f.forecast_qty, lower: f.lower, upper: f.upper })))

  if (loading) return <div className="text-slate-500">Loading material planning data...</div>
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-semibold">Material Planning Workspace</h2>
        <p className="text-slate-500 text-sm">Inventory, purchase orders, demand history, and forecast by part.</p>
      </div>
      {error && <div className="bg-red-50 text-red-700 p-3 rounded border">{error}</div>}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <div className="bg-white border rounded-lg p-4">
          <h3 className="font-semibold mb-3">Inventory</h3>
          <div className="overflow-auto max-h-96">
            <table className="min-w-full text-sm">
              <thead><tr className="text-left text-slate-500 border-b"><th className="py-2 pr-2">Part</th><th className="py-2 pr-2">On hand</th><th className="py-2 pr-2">Reserved</th><th className="py-2 pr-2">Available</th><th className="py-2 pr-2">In transit</th><th className="py-2">Safety</th></tr></thead>
              <tbody>
                {inventory.map(i => (
                  <tr key={i.id} className="border-b last:border-0">
                    <td className="py-2 pr-2 font-medium">{i.part_number}<div className="text-xs text-slate-500">{i.part_name}</div></td>
                    <td className="py-2 pr-2">{i.on_hand}</td>
                    <td className="py-2 pr-2">{i.reserved}</td>
                    <td className={`py-2 pr-2 ${i.available < i.safety_stock ? 'text-red-600 font-medium' : ''}`}>{i.available}</td>
                    <td className="py-2 pr-2">{i.in_transit}</td>
                    <td className="py-2">{i.safety_stock}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-white border rounded-lg p-4">
          <h3 className="font-semibold mb-3">Purchase Orders</h3>
          <div className="overflow-auto max-h-96">
            <table className="min-w-full text-sm">
              <thead><tr className="text-left text-slate-500 border-b"><th className="py-2 pr-2">PO</th><th className="py-2 pr-2">Part</th><th className="py-2 pr-2">Supplier</th><th className="py-2 pr-2">Open qty</th><th className="py-2 pr-2">Expected</th><th className="py-2">Status</th></tr></thead>
              <tbody>
                {pos.map(p => (
                  <tr key={p.id} className="border-b last:border-0">
                    <td className="py-2 pr-2 font-medium">{p.po_number}</td>
                    <td className="py-2 pr-2">{p.part_number}</td>
                    <td className="py-2 pr-2">{p.supplier_name}</td>
                    <td className="py-2 pr-2">{p.open_qty}</td>
                    <td className="py-2 pr-2">{p.expected_date}</td>
                    <td className="py-2">{p.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="bg-white border rounded-lg p-4">
        <div className="flex items-center justify-between mb-3 gap-4">
          <div>
            <h3 className="font-semibold">Demand History & Forecast</h3>
            <p className="text-sm text-slate-500">Historical demand (synthetic-labeled) and 26-week forecast with uncertainty band.</p>
          </div>
          <select className="border rounded p-2 text-sm" value={selectedPart ?? ''} onChange={e=>setSelectedPart(Number(e.target.value))}>
            {parts.map(p => <option key={p.id} value={p.id}>{p.part_number} - {p.name}</option>)}
          </select>
        </div>
        {forecast ? (
          <>
            <div className="h-80">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="week" tick={{fontSize:10}} minTickGap={20} />
                  <YAxis />
                  <Tooltip />
                  <Legend />
                  <Line type="monotone" dataKey="actual" stroke="#334155" name="Actual demand" dot={false} />
                  <Line type="monotone" dataKey="forecast" stroke="#1f5bd6" name="Forecast" dot={false} strokeWidth={2} />
                  <Line type="monotone" dataKey="upper" stroke="#93c5fd" name="Upper band" dot={false} strokeDasharray="4 4" />
                  <Line type="monotone" dataKey="lower" stroke="#93c5fd" name="Lower band" dot={false} strokeDasharray="4 4" />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            <div className="text-xs text-slate-500 mt-2">
              Model: {forecast.model}. {forecast.metrics ? `MAE=${forecast.metrics.mae}, RMSE=${forecast.metrics.rmse}, MAPE=${forecast.metrics.mape_percent}% (holdout).` : 'No holdout metrics (insufficient history).'}
            </div>
          </>
        ) : <div className="text-slate-500">Select a part to view forecast.</div>}
      </div>
    </div>
  )
}
