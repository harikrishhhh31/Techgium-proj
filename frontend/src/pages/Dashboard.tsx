import { useEffect, useState } from 'react'
import { api } from '../api/client'
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, LineChart, Line, Legend } from 'recharts'
import { Link } from 'react-router-dom'
import { ErrorBox, Loading } from './resource/ui'

export default function Dashboard() {
  const [summary, setSummary] = useState<any>(null)
  const [ecrs, setEcrs] = useState<any[]>([])
  const [inventory, setInventory] = useState<any[]>([])
  const [pos, setPos] = useState<any[]>([])
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    (async () => {
      try {
        setLoading(true)
        const [s, e, inv, p] = await Promise.all([
          api.get<any>('/dashboard/summary'),
          api.get<any[]>('/ecrs'),
          api.get<any[]>('/inventory'),
          api.get<any[]>('/purchase-orders'),
        ])
        setSummary(s); setEcrs(e); setInventory(inv); setPos(p)
      } catch (err: any) { setError(err.message) }
      finally { setLoading(false) }
    })()
  }, [])

  if (loading) return <Loading label="Loading dashboard" />
  if (error) return <ErrorBox text={error} />

  const invChart = inventory.map(i => ({ name: i.part_number, on_hand: i.on_hand, reserved: i.reserved, in_transit: i.in_transit, safety: i.safety_stock }))
  const poChart = pos.slice(0, 8).map(p => ({ name: p.po_number, open_qty: p.open_qty, unit_cost: p.unit_cost }))

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Card title="ECRs" value={summary?.ecr_counts?.total ?? 0} sub={`${summary?.ecr_counts?.draft ?? 0} draft / ${summary?.ecr_counts?.analyzed ?? 0} analyzed`} />
        <Card title="Open PO Value" value={`$${(summary?.open_po_value ?? 0).toLocaleString()}`} sub={`${summary?.open_po_count ?? 0} open POs`} />
        <Card title="Inventory Value" value={`$${(summary?.inventory_value ?? 0).toLocaleString()}`} sub="On-hand + in-transit" />
        <Card title="Active Conflicts" value={summary?.active_conflicts ?? 0} sub="Across draft/analyzed ECRs" tone={summary?.active_conflicts > 0 ? 'amber' : 'green'} />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <Panel title="Inventory Position by Part" subtitle="On-hand, reserved, in-transit vs safety stock">
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={invChart}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="name" tick={{fontSize:11}} />
                <YAxis />
                <Tooltip />
                <Legend />
                <Bar dataKey="on_hand" fill="#2f6fed" name="On hand" />
                <Bar dataKey="in_transit" fill="#7cc4a8" name="In transit" />
                <Bar dataKey="reserved" fill="#f59e0b" name="Reserved" />
                <Bar dataKey="safety" fill="#ef4444" name="Safety stock" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>
        <Panel title="Open Purchase Orders" subtitle="Open quantity by PO (top 8)">
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={poChart}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="name" tick={{fontSize:11}} />
                <YAxis />
                <Tooltip />
                <Legend />
                <Bar dataKey="open_qty" fill="#1847a8" name="Open qty" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <Panel title="Engineering Change Requests" subtitle="Recent ECRs and status">
          <div className="overflow-auto">
            <table className="min-w-full text-sm">
              <thead><tr className="text-left text-slate-500 border-b">
                <th className="py-2 pr-3">ECR</th><th className="py-2 pr-3">Title</th><th className="py-2 pr-3">Effective</th><th className="py-2 pr-3">Status</th><th className="py-2">Action</th>
              </tr></thead>
              <tbody>
                {ecrs.map(e => (
                  <tr key={e.id} className="border-b last:border-0">
                    <td className="py-2 pr-3 font-medium">{e.ecr_number}</td>
                    <td className="py-2 pr-3">{e.title}</td>
                    <td className="py-2 pr-3">{e.effective_date || '-'}</td>
                    <td className="py-2 pr-3"><StatusBadge status={e.status} /></td>
                    <td className="py-2"><Link className="text-brand-600 hover:underline" to={`/ecr/${e.id}`}>Open</Link></td>
                  </tr>
                ))}
                {ecrs.length === 0 && <tr><td className="py-3 text-slate-500" colSpan={5}>No ECRs found.</td></tr>}
              </tbody>
            </table>
          </div>
        </Panel>
        <Panel title="Purchase Order Timeline" subtitle="Expected dates and status">
          <div className="overflow-auto max-h-80">
            <table className="min-w-full text-sm">
              <thead><tr className="text-left text-slate-500 border-b">
                <th className="py-2 pr-3">PO</th><th className="py-2 pr-3">Part</th><th className="py-2 pr-3">Supplier</th><th className="py-2 pr-3">Open Qty</th><th className="py-2 pr-3">Expected</th><th className="py-2">Status</th>
              </tr></thead>
              <tbody>
                {pos.map(p => (
                  <tr key={p.id} className="border-b last:border-0">
                    <td className="py-2 pr-3 font-medium">{p.po_number}</td>
                    <td className="py-2 pr-3">{p.part_number}</td>
                    <td className="py-2 pr-3">{p.supplier_name}</td>
                    <td className="py-2 pr-3">{p.open_qty}</td>
                    <td className="py-2 pr-3">{p.expected_date}</td>
                    <td className="py-2"><StatusBadge status={p.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>
    </div>
  )
}

function Card({ title, value, sub, tone }: { title: string; value: any; sub?: string; tone?: string }) {
  const toneClass = tone === 'amber' ? 'border-amber-200 bg-amber-50' : tone === 'green' ? 'border-green-200 bg-green-50' : 'border-slate-200 bg-white'
  return (
    <div className={`rounded-lg border p-4 ${toneClass}`}>
      <div className="text-sm text-slate-500">{title}</div>
      <div className="text-2xl font-semibold mt-1">{value}</div>
      {sub && <div className="text-xs text-slate-500 mt-1">{sub}</div>}
    </div>
  )
}

function Panel({ title, subtitle, children }: { title: string; subtitle?: string; children: any }) {
  return (
    <section className="min-w-0 rounded-lg border border-slate-200 bg-white">
      <div className="border-b border-slate-200 px-4 py-3">
        <h2 className="text-lg font-semibold">{title}</h2>
        {subtitle && <p className="text-sm text-slate-500">{subtitle}</p>}
      </div>
      <div className="p-4">{children}</div>
    </section>
  )
}

export function StatusBadge({ status }: { status: string }) {
  const map: any = {
    draft: 'bg-slate-100 text-slate-700', analyzed: 'bg-blue-100 text-blue-700', decided: 'bg-green-100 text-green-700',
    open: 'bg-amber-100 text-amber-800', received: 'bg-green-100 text-green-700', cancelled: 'bg-red-100 text-red-700',
    accepted: 'bg-green-100 text-green-700', rejected: 'bg-red-100 text-red-700', edited: 'bg-amber-100 text-amber-700'
  }
  return <span className={`px-2 py-1 rounded text-xs font-medium ${map[status] || 'bg-slate-100 text-slate-700'}`}>{status}</span>
}
