import { useEffect, useState } from 'react'
import { api } from '../api/client'
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend } from 'recharts'
import { Link } from 'react-router-dom'
import { AlertTriangle, IndianRupee, Package, GitPullRequestArrow, ArrowRight, Clock, Truck, ShieldAlert, ChevronRight } from 'lucide-react'
import { PageHeader, Panel, KpiCard, StatusBadge, LoadingBlock, ErrorBanner, EmptyState } from '../components/ui'
import { formatINR, formatINRCompact, formatNumber, formatDate } from '../lib/format'

const CHART = { grid: '#e5e7eb', axis: '#94a3b8', brand: '#2f6fed', teal: '#0d9488', amber: '#d97706', slate: '#64748b' }
const tooltipStyle = { fontSize: 11, borderRadius: 6, border: '1px solid #e2e8f0', boxShadow: '0 4px 12px rgba(15,23,42,0.08)' }

function daysUntil(value?: string | null): number | null {
  if (!value) return null
  const t = new Date(value).getTime()
  if (Number.isNaN(t)) return null
  return Math.ceil((t - Date.now()) / 86400000)
}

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
  const openPos = pos.filter((p: any) => p.status === 'open')
  const poChart = openPos.slice(0, 8).map((p: any) => ({
    name: p.po_number,
    value_inr: p.line_value_money?.amount_inr ?? 0,
  }))
  const pendingEcrs = ecrs
    .filter((e: any) => e.status === 'draft' || e.status === 'analyzed')
    .sort((a: any, b: any) => String(a.effective_date || '9999').localeCompare(String(b.effective_date || '9999')))
  const atRiskInventory = inventory.filter((i: any) => i.available < i.safety_stock)
  const todayISO = new Date().toISOString().slice(0, 10)
  const pastDuePos = openPos.filter((p: any) => p.expected_date && p.expected_date < todayISO)
  const fx = summary?.fx
  const counts = summary?.ecr_counts || {}
  const activeEcrs = counts.active ?? ((counts.draft || 0) + (counts.analyzed || 0))

  const exceptionCount = atRiskInventory.length + pastDuePos.length + pendingEcrs.length

  return (
    <div className="space-y-4">
      <PageHeader
        title="Command Center"
        subtitle="Engineering changes, material exposure and sourcing risk across the active planning window."
        meta={<>
          <span className="badge bg-slate-100 text-slate-600">Synthetic demo data</span>
          <span className="badge bg-slate-100 text-slate-600">INR display · stored FX metadata</span>
          <span className="text-slate-400">·</span>
          <span>Generated {formatDate(summary?.generated_at)}</span>
        </>}
        actions={<Link to="/change-control" className="btn-primary">New change request <ArrowRight size={14} /></Link>}
      />

      {fx?.warning && (
        <details className="group rounded-md border border-amber-200 bg-amber-50/70 text-amber-900">
          <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-1.5 text-[11.5px] font-medium">
            <AlertTriangle size={13} className="shrink-0" />
            <span>FX notice</span>
            <span className="font-normal text-amber-800/80">1 USD = ₹{formatNumber(fx.rate, 2)}{fx.is_synthetic ? ' · synthetic demo rate' : ''}</span>
            <span className="ml-auto text-[10.5px] font-normal text-amber-700/80 group-open:hidden">details</span>
            <span className="ml-auto text-[10.5px] font-normal text-amber-700/80 hidden group-open:inline">hide</span>
          </summary>
          <div className="px-3 pb-2 text-[11px] leading-relaxed text-amber-800">
            {fx.warning} Source: <span className="font-medium">{fx.source}</span> · Effective: <span className="font-medium">{fx.effective_date}</span>
            {fx.stale ? ' · Rate is stale for operational use.' : ''}
          </div>
        </details>
      )}

      <div className="grid grid-cols-2 xl:grid-cols-5 gap-3">
        <KpiCard
          tone="dark"
          label="Active ECRs"
          value={activeEcrs}
          sub={`${counts.draft ?? 0} draft · ${counts.analyzed ?? 0} analyzed · ${counts.decided ?? 0} decided of ${counts.total ?? 0} total`}
          icon={<GitPullRequestArrow size={13} />}
        />
        <KpiCard
          label="Open PO Value"
          value={formatINR(summary?.open_po_value_money?.amount_inr, 0)}
          sub={`${summary?.open_po_count ?? 0} open POs · source USD ${formatNumber(summary?.open_po_value, 0)}`}
          icon={<IndianRupee size={13} />}
          tone="blue"
        />
        <KpiCard
          label="Inventory Value"
          value={formatINR(summary?.inventory_value_money?.amount_inr, 0)}
          sub={`On-hand + in-transit · source USD ${formatNumber(summary?.inventory_value, 0)}`}
          icon={<Package size={13} />}
        />
        <KpiCard
          label="Active Conflicts"
          value={summary?.active_conflicts ?? 0}
          sub="Across draft/analyzed ECRs"
          tone={(summary?.active_conflicts ?? 0) > 0 ? 'amber' : 'green'}
          icon={<AlertTriangle size={13} />}
        />
        <KpiCard
          label="Parts Below Safety"
          value={atRiskInventory.length}
          sub={atRiskInventory.length ? `${formatNumber(atRiskInventory.reduce((s: number, i: any) => s + (i.safety_stock - i.available), 0), 0)} units shortfall` : 'All parts above safety stock'}
          tone={atRiskInventory.length > 0 ? 'red' : 'green'}
          icon={<Package size={13} />}
        />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <Panel title="Material Exposure" subtitle="Available vs in-transit vs safety stock (units) · backend inventory records" className="xl:col-span-2">
          <div className="h-[300px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={invChart} margin={{ top: 4, right: 8, left: 0, bottom: 4 }} barGap={2}>
                <CartesianGrid strokeDasharray="3 3" stroke={CHART.grid} vertical={false} />
                <XAxis dataKey="name" tick={{ fontSize: 10, fill: CHART.axis }} tickLine={false} axisLine={{ stroke: CHART.grid }} />
                <YAxis width={44} tick={{ fontSize: 10, fill: CHART.axis }} tickLine={false} axisLine={false} label={{ value: 'Units', angle: -90, position: 'insideLeft', style: { fontSize: 10, fill: CHART.axis } }} />
                <Tooltip contentStyle={tooltipStyle} formatter={(v: any, n: any) => [`${formatNumber(v, 0)} units`, n]} />
                <Legend wrapperStyle={{ fontSize: 11, paddingTop: 6 }} iconSize={8} />
                <Bar dataKey="available" fill={CHART.brand} name="Available" radius={[2, 2, 0, 0]} maxBarSize={22} />
                <Bar dataKey="in_transit" fill={CHART.teal} name="In transit" radius={[2, 2, 0, 0]} maxBarSize={22} />
                <Bar dataKey="safety" fill={CHART.amber} name="Safety stock" radius={[2, 2, 0, 0]} maxBarSize={22} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>

        <Panel title="Action Queue" subtitle={`${exceptionCount} live exception${exceptionCount === 1 ? '' : 's'} requiring attention`}>
          <div className="space-y-2">
            {atRiskInventory.slice(0, 3).map((i: any) => (
              <Link key={i.id} to="/material-planning" className="flex items-center gap-2.5 rounded-md border border-red-200 bg-red-50/60 px-2.5 py-2 hover:border-red-300">
                <Package size={14} className="text-red-600 shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="text-[12px] font-medium text-slate-900 truncate">{i.part_number} below safety</div>
                  <div className="text-[10.5px] text-slate-500">Available {formatNumber(i.available, 0)} · safety {formatNumber(i.safety_stock, 0)}</div>
                </div>
                <span className="text-[11px] font-semibold text-red-700 tabular-nums">−{formatNumber(i.safety_stock - i.available, 0)}</span>
              </Link>
            ))}
            {pastDuePos.length > 0 && (
              <div className="flex items-center gap-2.5 rounded-md border border-amber-200 bg-amber-50/60 px-2.5 py-2">
                <Truck size={14} className="text-amber-600 shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="text-[12px] font-medium text-slate-900">{pastDuePos.length} past-due open PO{pastDuePos.length === 1 ? '' : 's'}</div>
                  <div className="text-[10.5px] text-slate-500">Expected date before {todayISO}</div>
                </div>
                <Link to="/material-planning" className="text-brand-600 hover:text-brand-800"><ChevronRight size={15} /></Link>
              </div>
            )}
            {pendingEcrs.slice(0, 3).map((e: any) => {
              const d = daysUntil(e.effective_date)
              return (
                <Link key={e.id} to={`/ecr/${e.id}`} className="flex items-center gap-2.5 rounded-md border border-slate-200 bg-white px-2.5 py-2 hover:border-brand-300">
                  <Clock size={14} className="text-brand-600 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <div className="text-[12px] font-medium text-slate-900 truncate">{e.ecr_number} · {e.title}</div>
                    <div className="text-[10.5px] text-slate-500">
                      {e.effective_date ? `Effective ${formatDate(e.effective_date)}${d !== null ? ` · ${d >= 0 ? `${d}d left` : `${Math.abs(d)}d overdue`}` : ''}` : 'No effective date'}
                    </div>
                  </div>
                  <StatusBadge status={e.status} />
                </Link>
              )
            })}
            {exceptionCount === 0 && <EmptyState title="No operational exceptions" detail="Material, PO and ECR queues are clear." />}
            {exceptionCount > 0 && (
              <div className="pt-1 text-[10.5px] text-slate-500 flex items-center gap-1.5">
                <ShieldAlert size={11} /> Derived from live ECR, inventory and PO records.
              </div>
            )}
          </div>
        </Panel>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <Panel title="Engineering Change Requests" subtitle="Status and effectivity; open a row to run impact analysis and record a decision" actions={<Link to="/change-control" className="btn-ghost">Manage <ArrowRight size={13} /></Link>}>
          <div className="table-wrap max-h-[340px]">
            <table className="data-table">
              <thead><tr>
                <th>ECR</th><th>Title</th><th>Old → New</th><th>Effective</th><th>Status</th><th></th>
              </tr></thead>
              <tbody>
                {ecrs.map((e: any) => (
                  <tr key={e.id} className="hover:bg-slate-50/70">
                    <td className="font-medium text-slate-900 whitespace-nowrap">{e.ecr_number}</td>
                    <td className="text-slate-700 max-w-[220px] truncate" title={e.title}>{e.title}</td>
                    <td className="text-slate-600 text-[11px] whitespace-nowrap">{e.old_part_number || '—'} → {e.new_part_number || '—'}</td>
                    <td className="text-slate-600 whitespace-nowrap">{formatDate(e.effective_date)}</td>
                    <td><StatusBadge status={e.status} /></td>
                    <td><Link className="text-brand-600 hover:text-brand-800 text-[12px] font-medium" to={`/ecr/${e.id}`}>Open</Link></td>
                  </tr>
                ))}
                {ecrs.length === 0 && <tr><td colSpan={6}><EmptyState title="No ECRs yet" detail="Create a change request from Change Control." /></td></tr>}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel title="Purchase Order Commitments" subtitle="Open PO value in INR (top 8 by expected date) and commitment detail">
          <div className="h-[168px] mb-3">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={poChart} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={CHART.grid} vertical={false} />
                <XAxis dataKey="name" tick={{ fontSize: 9.5, fill: CHART.axis }} tickLine={false} axisLine={{ stroke: CHART.grid }} />
                <YAxis width={52} tick={{ fontSize: 9.5, fill: CHART.axis }} tickLine={false} axisLine={false} tickFormatter={(v) => formatINRCompact(v)} />
                <Tooltip contentStyle={tooltipStyle} formatter={(v: any) => [formatINR(Number(v), 0), 'Open value (INR)']} />
                <Bar dataKey="value_inr" fill="#1847a8" name="Open value (INR)" radius={[2, 2, 0, 0]} maxBarSize={26} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="table-wrap max-h-[164px]">
            <table className="data-table">
              <thead><tr><th>PO</th><th>Part</th><th>Supplier</th><th>Open Qty</th><th>Value (INR)</th><th>Status</th></tr></thead>
              <tbody>
                {openPos.slice(0, 6).map((p: any) => (
                  <tr key={p.id}>
                    <td className="font-medium whitespace-nowrap">{p.po_number}</td>
                    <td>{p.part_number}</td>
                    <td className="text-slate-600 max-w-[120px] truncate" title={p.supplier_name}>{p.supplier_name}</td>
                    <td className="tabular-nums">{formatNumber(p.open_qty, 0)}</td>
                    <td className="tabular-nums" title={`Source USD ${formatNumber((p.open_qty || 0) * (p.unit_cost || 0), 2)}`}>{formatINR(p.line_value_money?.amount_inr, 0)}</td>
                    <td><StatusBadge status={p.status} /></td>
                  </tr>
                ))}
                {openPos.length === 0 && <tr><td colSpan={6}><EmptyState title="No open purchase orders" /></td></tr>}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>
    </div>
  )
}