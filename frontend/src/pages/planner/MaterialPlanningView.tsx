import { useEffect, useState } from "react"
import { ResponsiveContainer, ComposedChart, Line, CartesianGrid, XAxis, YAxis, Tooltip, Legend } from "recharts"
import { plannerApi } from "./api"

export default function MaterialPlanningView() {
  const [inventory, setInventory] = useState<any[]>([])
  const [pos, setPos] = useState<any[]>([])
  const [parts, setParts] = useState<any[]>([])
  const [suppliers, setSuppliers] = useState<any[]>([])
  const [leadTimes, setLeadTimes] = useState<any[]>([])
  const [selectedPart, setSelectedPart] = useState<number | null>(null)
  const [forecast, setForecast] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => { (async () => {
    try {
      setLoading(true)
      const [inv, p, ps, sups] = await Promise.all([plannerApi.inventory(), plannerApi.purchaseOrders(), plannerApi.parts(), plannerApi.suppliers()])
      setInventory(inv); setPos(p); setParts(ps); setSuppliers(sups)
      if (ps.length > 0) setSelectedPart(ps[0].id)
      const lts = await Promise.all(sups.map(async (s: any) => { try { return await plannerApi.leadTime(s.id) } catch { return { supplier_id: s.id, error: true } } }))
      setLeadTimes(lts)
    } catch (e: any) { setError(e.message) } finally { setLoading(false) }
  })() }, [])

  useEffect(() => { (async () => {
    if (!selectedPart) return
    try { setForecast(await plannerApi.forecast(selectedPart)) } catch (e: any) { setError(e.message) }
  })() }, [selectedPart])

  const chartData = (forecast?.history || []).map((h: any) => ({ week: h.week_start.slice(5), actual: h.demand_qty, forecast: null, lower: null, upper: null }))
    .concat((forecast?.forecast || []).map((f: any) => ({ week: f.week_start.slice(5), actual: null, forecast: f.forecast_qty, lower: f.lower, upper: f.upper })))

  if (loading) return <div className="text-sm text-slate-500">Loading material planning data…</div>
  return <div className="space-y-5">
    <div>
      <h2 className="text-xl font-semibold">Material Planning View</h2>
      <p className="text-sm text-slate-500">Inventory, POs, demand forecast with uncertainty bands, and supplier lead-time predictions. Replaces a separate Material Planning screen for planners.</p>
    </div>
    {error && <div role="alert" className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}

    <div className="grid gap-4 xl:grid-cols-2">
      <section className="rounded-lg border bg-white">
        <div className="border-b px-4 py-3"><h3 className="font-semibold">Inventory</h3></div>
        <div className="overflow-auto max-h-96 p-2">
          <table className="min-w-full text-sm">
            <thead className="text-left text-slate-500 border-b"><tr><th className="py-2 pr-2">Part</th><th className="py-2 pr-2">On hand</th><th className="py-2 pr-2">Reserved</th><th className="py-2 pr-2">Available</th><th className="py-2 pr-2">In transit</th><th className="py-2">Safety</th></tr></thead>
            <tbody>{inventory.map((i: any) => <tr key={i.id} className="border-b last:border-0">
              <td className="py-2 pr-2 font-medium">{i.part_number}<div className="text-xs text-slate-500">{i.part_name}</div></td>
              <td className="py-2 pr-2">{i.on_hand}</td><td className="py-2 pr-2">{i.reserved}</td>
              <td className={`py-2 pr-2 ${i.available < i.safety_stock ? "text-red-600 font-medium" : ""}`}>{i.available}</td>
              <td className="py-2 pr-2">{i.in_transit}</td><td className="py-2">{i.safety_stock}</td>
            </tr>)}</tbody>
          </table>
        </div>
      </section>

      <section className="rounded-lg border bg-white">
        <div className="border-b px-4 py-3"><h3 className="font-semibold">Purchase Orders</h3></div>
        <div className="overflow-auto max-h-96 p-2">
          <table className="min-w-full text-sm">
            <thead className="text-left text-slate-500 border-b"><tr><th className="py-2 pr-2">PO</th><th className="py-2 pr-2">Part</th><th className="py-2 pr-2">Supplier</th><th className="py-2 pr-2">Open qty</th><th className="py-2 pr-2">Expected</th><th className="py-2">Status</th></tr></thead>
            <tbody>{pos.map((p: any) => <tr key={p.id} className="border-b last:border-0">
              <td className="py-2 pr-2 font-medium">{p.po_number}</td><td className="py-2 pr-2">{p.part_number}</td><td className="py-2 pr-2">{p.supplier_name}</td>
              <td className="py-2 pr-2">{p.open_qty}</td><td className="py-2 pr-2">{p.expected_date}</td><td className="py-2">{p.status}</td>
            </tr>)}</tbody>
          </table>
        </div>
      </section>
    </div>

    <section className="rounded-lg border bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
        <div><h3 className="font-semibold">Demand forecast with uncertainty bands</h3><p className="text-sm text-slate-500">Historical demand and 26-week forecast (lower/upper band).</p></div>
        <select className="rounded border px-3 py-2 text-sm" value={selectedPart ?? ""} onChange={e => setSelectedPart(Number(e.target.value))}>
          {parts.map((p: any) => <option key={p.id} value={p.id}>{p.part_number} - {p.name}</option>)}
        </select>
      </div>
      <div className="p-4">
        {forecast ? <>
          <div className="h-80"><ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="week" tick={{fontSize:10}} minTickGap={20} /><YAxis /><Tooltip /><Legend />
              <Line type="monotone" dataKey="actual" stroke="#334155" name="Actual demand" dot={false} />
              <Line type="monotone" dataKey="forecast" stroke="#1f5bd6" name="Forecast" dot={false} strokeWidth={2} />
              <Line type="monotone" dataKey="upper" stroke="#93c5fd" name="Upper band" dot={false} strokeDasharray="4 4" />
              <Line type="monotone" dataKey="lower" stroke="#93c5fd" name="Lower band" dot={false} strokeDasharray="4 4" />
            </ComposedChart>
          </ResponsiveContainer></div>
          <div className="mt-2 text-xs text-slate-500">Model: {forecast.model}. {forecast.metrics ? `MAE=${forecast.metrics.mae}, RMSE=${forecast.metrics.rmse}, MAPE=${forecast.metrics.mape_percent}% (holdout).` : "No holdout metrics (insufficient history)."}</div>
        </> : <div className="text-sm text-slate-500">Select a part to view forecast.</div>}
      </div>
    </section>

    <section className="rounded-lg border bg-white">
      <div className="border-b px-4 py-3"><h3 className="font-semibold">Supplier lead-time predictions</h3><p className="text-sm text-slate-500">Predicted lead time with P50/P90 bands and on-time rate.</p></div>
      <div className="overflow-auto p-2">
        <table className="min-w-full text-sm">
          <thead className="text-left text-slate-500 border-b"><tr><th className="py-2 pr-2">Supplier</th><th className="py-2 pr-2">Predicted days</th><th className="py-2 pr-2">P50</th><th className="py-2 pr-2">P90</th><th className="py-2 pr-2">On-time</th><th className="py-2">Samples</th></tr></thead>
          <tbody>{suppliers.map((s: any) => {
            const lt = leadTimes.find((l: any) => l.supplier_id === s.id)
            return <tr key={s.id} className="border-b last:border-0">
              <td className="py-2 pr-2 font-medium">{s.name}<div className="text-xs text-slate-500">{s.code} / reliability {s.reliability_score}</div></td>
              <td className="py-2 pr-2">{lt?.predicted_lead_time_days ?? "-"}</td><td className="py-2 pr-2">{lt?.p50_days ?? "-"}</td>
              <td className="py-2 pr-2">{lt?.p90_days ?? "-"}</td>
              <td className="py-2 pr-2">{lt?.on_time_rate != null ? `${(lt.on_time_rate * 100).toFixed(1)}%` : "-"}</td>
              <td className="py-2">{lt?.history_points ?? "-"}</td>
            </tr>
          })}</tbody>
        </table>
      </div>
    </section>
  </div>
}
