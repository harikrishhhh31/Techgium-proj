import { useEffect, useState } from 'react'
import { api } from '../api/client'
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend } from 'recharts'
import { Link } from 'react-router-dom'
import { AlertTriangle, IndianRupee, Package, GitPullRequestArrow, ArrowRight } from 'lucide-react'
import { PageHeader, Panel, KpiCard, StatusBadge, LoadingBlock, ErrorBanner, EmptyState } from '../components/ui'
import { formatINR, formatNumber } from '../lib/format'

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

  if (loading) return <LoadingBlock label="Loading command center..." />
  if (error) return <ErrorBanner message={error} />

  const invChart = inventory.map(i => ({
    name: i.part_number,
    available: i.available,
    in_transit: i.in_transit,
    safety: i.safety_stock,
  }))
  const poChart = pos.filter((p: any) => p.status === 'open').slice(0, 8).map((p: any) => ({
    name: p.po_number,
    open_qty: p.open_qty,
    value_inr: p.line_value_money?.amount_inr ?? 0,
  }))
  const pendingEcrs = ecrs.filter((e: any) => e.status === 'draft' || e.status === 'analyzed')
  const atRiskInventory = inventory.filter((i: any) => i.available < i.safety_stock)
  const openPos = pos.filter((p: any) => p.status === 'open')
  const fx = summary?.fx

  return (
    <div className="space-y-6">
      <PageHeader
        title="Command Center"
        subtitle="Operational overview of engineering changes, material exposure, sourcing risk, and pending planner decisions. Financial values are displayed in INR using stored FX metadata."
        actions={<Link to="/change-control" className="btn-primary">New change request <ArrowRight size={15} /></Link>}
      />

      {fx?.warning && (
        <div className="bg-amber-50 border border-amber-200 text-amber-800 px-4 py-3 rounded-lg text-sm">
          <span className="font-medium">FX notice:</span> {fx.warning} (Source: {fx.source}, effective {fx.effective_date}).
        </div>
      )}

      <div className="grid grid-cols-2 xl:grid-cols-5 gap-4">
        <KpiCard label="Active ECRs" value={summary?.ecr_counts?.total ?? 0} sub={`${summary?.ecr_counts?.draft ?? 0} draft · ${summary?.ecr_counts?.analyzed ?? 0} analyzed · ${summary?.ecr_counts?.decided ?? 0} decided`} icon={<GitPullRequestArrow size={18} />} tone="blue" />
        <KpiCard label="Open PO Value" value={formatINR(summary?.open_po_value_money?.amount_inr, 0)} sub={`${summary?.open_po_count ?? 0} open POs · source USD ${formatNumber(summary?.open_po_value, 0)}`} icon={<IndianRupee size={18} />} />
        <KpiCard label="Inventory Value" value={formatINR(summary?.inventory_value_money?.amount_inr, 0)} sub={`On-hand + in-transit · source USD ${formatNumber(summary?.inventory_value, 0)}`} icon={<Package size={18} />} />
        <KpiCard label="Active Conflicts" value={summary?.active_conflicts ?? 0} sub="Across draft/analyzed ECRs" tone={(summary?.active_conflicts ?? 0) > 0 ? 'amber' : 'green'} icon={<AlertTriangle size={18} />} />
        <KpiCard label="At-Risk Parts" value={atRiskInventory.length} sub="Available below safety stock" tone={atRiskInventory.length > 0 ? 'red' : 'green'} />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <Panel title="Material Exposure" subtitle="Available vs in-transit vs safety stock (units)" className="xl:col-span-2">
          <div className="h-80">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={invChart} margin={{ top: 5, right: 10, left: 0, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend />
                <Bar dataKey="available" fill="#2f6fed" name="Available" radius={[3,3,0,0]} />
                <Bar dataKey="in_transit" fill="#7cc4a8" name="In transit" radius={[3,3,0,0]} />
                <Bar dataKey="safety" fill="#d97706" name="Safety stock" radius={[3,3,0,0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>

        <Panel title="Action Queue" subtitle="Items requiring planner attention">
          <div className="space-y-3">
            <div className="flex items-center justify-between p-3 rounded-lg bg-slate-50 border border-slate-200">
              <div>
                <div className="text-sm font-medium text-slate-900">Pending ECRs</div>
                <div className="text-xs text-slate-500">Draft or analyzed, awaiting decision</div>
              </div>
              <div className="text-lg font-semibold text-brand-700">{pendingEcrs.length}</div>
            </div>
            <div className="flex items-center justify-between p-3 rounded-lg bg-slate-50 border border-slate-200">
              <div>
                <div className="text-sm font-medium text-slate-900">Open purchase orders</div>
                <div className="text-xs text-slate-500">Supply commitments in flight</div>
              </div>
              <div className="text-lg font-semibold text-slate-800">{openPos.length}</div>
            </div>
            <div className="flex items-center justify-between p-3 rounded-lg bg-slate-50 border border-slate-200">
              <div>
                <div className="text-sm font-medium text-slate-900">Parts below safety</div>
                <div className="text-xs text-slate-500">Inventory risk indicator</div>
              </div>
              <div className={`text-lg font-semibold ${atRiskInventory.length > 0 ? 'text-red-600' : 'text-emerald-600'}`}>{atRiskInventory.length}</div>
            </div>
            <div className="pt-2 border-t border-slate-200">
              <div className="text-xs text-slate-500 mb-2">Recent ECRs</div>
              {pendingEcrs.slice(0, 4).map((e: any) => (
                <Link key={e.id} to={`/ecr/${e.id}`} className="flex items-center justify-between py-2 text-sm hover:text-brand-700">
                  <span className="truncate pr-2"><span className="font-medium">{e.ecr_number}</span> <span className="text-slate-500">{e.title}</span></span>
                  <StatusBadge status={e.status} />
                </Link>
              ))}
              {pendingEcrs.length === 0 && <div className="text-sm text-slate-500">No pending ECRs.</div>}
            </div>
          </div>
        </Panel>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <Panel title="Engineering Change Requests" subtitle="Track status and move to impact analysis / decision workspace">
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr>
                <th>ECR</th><th>Title</th><th>Old → New</th><th>Effective</th><th>Status</th><th></th>
              </tr></thead>
              <tbody>
                {ecrs.map((e: any) => (
                  <tr key={e.id} className="hover:bg-slate-50/70">
                    <td className="font-medium text-slate-900">{e.ecr_number}</td>
                    <td className="text-slate-700">{e.title}</td>
                    <td className="text-slate-600 text-xs">{e.old_part_number || '—'} → {e.new_part_number || '—'}</td>
                    <td className="text-slate-600">{e.effective_date || '—'}</td>
                    <td><StatusBadge status={e.status} /></td>
                    <td><Link className="text-brand-600 hover:text-brand-800 text-sm font-medium" to={`/ecr/${e.id}`}>Open</Link></td>
                  </tr>
                ))}
                {ecrs.length === 0 && <tr><td colSpan={6}><EmptyState title="No ECRs yet" detail="Create a change request from Change Control." /></td></tr>}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel title="Open Purchase Order Exposure" subtitle="Open POs by value (INR) — top 8">
          <div className="h-72 mb-4">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={poChart} margin={{ top: 5, right: 10, left: 0, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                <YAxis tick={{ fontSize: 10 }} tickFormatter={(v) => `₹${(v/1000).toFixed(0)}k`} />
                <Tooltip formatter={(value: any) => formatINR(Number(value), 0)} />
                <Legend />
                <Bar dataKey="value_inr" fill="#1847a8" name="Open value (INR)" radius={[3,3,0,0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="table-wrap max-h-52">
            <table className="data-table">
              <thead><tr><th>PO</th><th>Part</th><th>Supplier</th><th>Open Qty</th><th>Open Value (INR)</th><th>Status</th></tr></thead>
              <tbody>
                {pos.filter((p:any)=>p.status==='open').slice(0,8).map((p: any) => (
                  <tr key={p.id}>
                    <td className="font-medium">{p.po_number}</td>
                    <td>{p.part_number}</td>
                    <td className="text-slate-600">{p.supplier_name}</td>
                    <td className="tabular-nums">{formatNumber(p.open_qty, 0)}</td>
                    <td className="tabular-nums" title={`Source USD ${formatNumber((p.open_qty||0)*(p.unit_cost||0),2)}`}>{formatINR(p.line_value_money?.amount_inr, 0)}</td>
                    <td><StatusBadge status={p.status} /></td>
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