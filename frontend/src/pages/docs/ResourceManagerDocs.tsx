import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'

const projection = [
  { week: 'W1', oldStock: 120, newStock: 30, demand: 18 },
  { week: 'W2', oldStock: 102, newStock: 30, demand: 18 },
  { week: 'W3', oldStock: 84,  newStock: 30, demand: 18 },
  { week: 'W4', oldStock: 66,  newStock: 30, demand: 18 },
  { week: 'W5 (effectivity)', oldStock: 66, newStock: 12, demand: 18 },
  { week: 'W6', oldStock: 66,  newStock: -6, demand: 18 },
  { week: 'W7', oldStock: 66,  newStock: -24, demand: 18 },
  { week: 'W8', oldStock: 66,  newStock: -42, demand: 18 },
]

const exposure = [
  { name: 'Old-part obsolete qty', value: 66, fill: '#dc2626' },
  { name: 'New-part shortage qty', value: 42, fill: '#d97706' },
  { name: 'New-part safety stock', value: 20, fill: '#2f6fed' },
]

const scenarios = [
  { name: 'S1 Consume old stock', score: 78, shortage: 0, cost: 13200, feasible: 'Yes' },
  { name: 'S2 Defer/cancel old POs', score: 61, shortage: 42, cost: 8400, feasible: 'Partial' },
  { name: 'S3 Expedite new POs', score: 54, shortage: 18, cost: 15600, feasible: 'Limited' },
  { name: 'S4 Alternate supplier', score: 69, shortage: 6, cost: 18900, feasible: 'Yes' },
]

const sampleBom = [
  ['ASM-100', 'Drive Assembly', 'CAP-OLD-01', 'Capacitor (old)', '2'],
  ['ASM-100', 'Drive Assembly', 'BRD-200', 'Control Board', '1'],
  ['ASM-240', 'Pump Module', 'CAP-OLD-01', 'Capacitor (old)', '1'],
]

const samplePo = [
  ['PO-4501', 'CAP-NEW-01', 'SUP-ACE', '2026-05-10', '40', '0', 'Open', 'After effectivity (risky)'],
  ['PO-4490', 'CAP-OLD-01', 'SUP-ACE', '2026-04-28', '60', '0', 'Open', 'Before effectivity (can consume)'],
]

const sampleDemand = [
  ['CAP-OLD-01 / affected assemblies', '2026-W1..W4', '18 / week', 'Drives old-part consumption before cutover'],
  ['CAP-NEW-01 / affected assemblies', '2026-W5..W8', '18 / week', 'Drives new-part demand after effectivity'],
]

function H({ id, children }: { id: string; children: React.ReactNode }) {
  return <h2 id={id} className="scroll-mt-24 text-2xl font-semibold text-slate-900">{children}</h2>
}
function Sub({ children }: { children: React.ReactNode }) {
  return <h3 className="text-lg font-semibold text-slate-900">{children}</h3>
}
function Card({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <section className={`rounded-xl border border-slate-200 bg-white p-5 shadow-sm ${className}`}>{children}</section>
}
function Table({ cols, rows }: { cols: string[]; rows: string[][] }) {
  return <div className="overflow-x-auto rounded-lg border border-slate-200">
    <table className="min-w-full text-left text-sm">
      <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-600">
        <tr>{cols.map(c => <th key={c} className="px-3 py-2">{c}</th>)}</tr>
      </thead>
      <tbody className="divide-y divide-slate-200 bg-white">{rows.map((row, i) => <tr key={i}>{row.map((cell, j) => <td key={j} className="px-3 py-2 text-slate-700">{cell}</td>)}</tr>)}</tbody>
    </table>
  </div>
}
function Pill({ tone, children }: { tone: 'blue' | 'amber' | 'green' | 'red'; children: React.ReactNode }) {
  const tones = { blue: 'bg-brand-50 text-brand-700 ring-brand-100', amber: 'bg-amber-50 text-amber-900 ring-amber-200', green: 'bg-emerald-50 text-emerald-800 ring-emerald-200', red: 'bg-red-50 text-red-800 ring-red-200' }
  return <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset ${tones[tone]}`}>{children}</span>
}

export default function ResourceManagerDocs() {
  return <div className="min-h-screen bg-slate-50 text-slate-900">
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-5 sm:px-6">
        <div className="flex items-center gap-3">
          <div className="grid h-10 w-10 place-items-center rounded-lg bg-brand-900 text-white">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-5 w-5"><path d="M6 3h8l4 4v14H6zM14 3v5h4M9 12h6m-6 4h6"/></svg>
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brand-700">ECM Platform</p>
            <h1 className="text-2xl font-semibold">Resource Manager Documentation</h1>
            <p className="text-sm text-slate-600">How impact analysis is calculated and how to complete each report assessment.</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 text-sm">
          <Pill tone="green">Public docs</Pill>
          <Pill tone="blue">No login required</Pill>
        </div>
      </div>
    </header>

    <div className="mx-auto grid max-w-7xl gap-6 px-4 py-6 sm:px-6 lg:grid-cols-[260px_minmax(0,1fr)]">
      <aside className="lg:sticky lg:top-6 lg:self-start">
        <Card>
          <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">On this page</p>
          <nav className="space-y-2 text-sm">
            {[['overview','Overview'],['flow','Resource Manager flow'],['inputs','Input data used'],['analysis','How impact analysis works'],['example','Worked example'],['graph','Example graphs'],['scenarios','Scenario scoring'],['conflicts','Conflict rules'],['report','Report assessment sections'],['tips','Practical tips']].map(([id,label]) => (
              <a key={id} href={`#${id}`} className="block rounded-md px-2 py-1.5 text-slate-700 hover:bg-slate-50 hover:text-brand-700">{label}</a>
            ))}
          </nav>
        </Card>
      </aside>

      <main className="space-y-6">
        <Card className="bg-gradient-to-br from-brand-900 to-brand-700 text-white">
          <p className="text-sm font-medium text-blue-100">Purpose</p>
          <p className="mt-2 max-w-3xl text-lg text-blue-50">The Resource Manager evaluates an Engineering Change Request (ECR) before a part replacement goes live. It checks stock, BOM usage, open purchase orders, demand, supplier lead time, and planning constraints to estimate shortage risk, obsolete/excess exposure, and feasible mitigation actions.</p>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            {[['Deterministic','Same inputs produce the same analysis result.'],['Evidence-based','Report fields are backed by uploaded planning data.'],['Actionable','Scenarios and conflicts point to the next decision.']].map(([t,d]) => (
              <div key={t} className="rounded-lg bg-white/10 p-3">
                <p className="font-medium">{t}</p>
                <p className="mt-1 text-sm text-blue-100">{d}</p>
              </div>
            ))}
          </div>
        </Card>

        <Card>
          <H id="overview">Overview</H>
          <p className="mt-3 text-sm leading-6 text-slate-700">An ECR usually proposes replacing an <b>old part</b> with a <b>new part</b> on a <b>proposed effectivity date</b>. The Resource Manager answers: <i>Do we have enough old stock to last until cutover? Will the new part arrive and cover demand after cutover? What stock becomes obsolete? Which constraints or supplier risks block the plan?</i></p>
          <div className="mt-4 grid gap-3 md:grid-cols-4">
            {[['1. Load data','Upload part master, BOM, inventory, POs, demand, suppliers, prices.'],['2. Check readiness','Confirm required data exists for both affected parts.'],['3. Run analysis','Compute projection, exposure, scenarios, conflicts.'],['4. Submit report','Document evidence and recommendation for Planner.']].map(([t,d]) => (
              <div key={t} className="rounded-lg border border-slate-200 bg-slate-50 p-4">
                <p className="font-medium text-slate-900">{t}</p>
                <p className="mt-1 text-sm text-slate-600">{d}</p>
              </div>
            ))}
          </div>
        </Card>

        <Card>
          <H id="flow">Resource Manager flow</H>
          <div className="mt-4 overflow-x-auto">
            <ol className="grid min-w-[720px] gap-3 md:grid-cols-5">
              {[
                ['ECR arrives','Change Management submits ECR with old/new part and effectivity.','blue'],
                ['Data readiness','Resource Manager verifies inventory/demand and supporting datasets.','amber'],
                ['Impact analysis','Engine calculates stock projection, shortages, exposure, scenarios.','blue'],
                ['Resource report','Assessment sections are filled with evidence and observations.','amber'],
                ['Planner decision','Submitted report is reviewed by Planner for approval/action.','green'],
              ].map(([title,desc,tone], i) => (
                <li key={title} className="rounded-lg border border-slate-200 p-4">
                  <div className="flex items-center gap-2"><span className="grid h-6 w-6 place-items-center rounded-full bg-brand-900 text-xs font-semibold text-white">{i+1}</span><Pill tone={tone as any}>{i < 4 ? 'Resource' : 'Planner'}</Pill></div>
                  <p className="mt-3 font-medium">{title}</p>
                  <p className="mt-1 text-sm text-slate-600">{desc}</p>
                </li>
              ))}
            </ol>
          </div>
        </Card>

        <Card>
          <H id="inputs">Input data used</H>
          <p className="mt-3 text-sm text-slate-700">The analysis uses the latest uploaded CSV snapshots and active planning constraints.</p>
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            {[
              ['Part Master','Part number/name/category. Required to resolve old/new parts.'],
              ['BOM','Parent-component relationships and quantities. Used to find affected assemblies and roll up demand.'],
              ['Inventory','On hand, reserved, safety stock by location. Available = on hand - reserved.'],
              ['Purchase Orders','Open PO schedule lines (due date, open quantity). Used as incoming supply receipts.'],
              ['Demand','Period demand / forecast by part. Used to project consumption before/after effectivity.'],
              ['Supplier','Lead time and on-time rate. Used for lead-time and supplier-risk checks.'],
              ['Price','Unit price. Used to value obsolete/excess stock (cost impact).'],
              ['Constraints','Blackout windows, weekly capacity, min validation days, max expedite days.'],
            ].map(([name,desc]) => <div key={name} className="rounded-lg border border-slate-200 p-4"><p className="font-medium">{name}</p><p className="mt-1 text-sm text-slate-600">{desc}</p></div>)}
          </div>
        </Card>

        <Card>
          <H id="analysis">How impact analysis works</H>
          <div className="mt-4 space-y-4 text-sm leading-6 text-slate-700">
            <div className="rounded-lg border border-brand-100 bg-brand-50 p-4">
              <p className="font-medium text-brand-900">Core idea (time-phased netting)</p>
              <p className="mt-1 text-brand-800">For each week, the engine starts from opening stock, adds scheduled PO receipts, subtracts demand, and carries the balance forward. Before effectivity, demand consumes the old part. On/after effectivity, demand switches to the new part.</p>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <div className="rounded-lg border border-slate-200 p-4">
                <Sub>1) Affected assemblies (BOM roll-up)</Sub>
                <p className="mt-2">The engine walks the BOM upward from the changed part to find every parent assembly that uses it (including multi-level paths). It also detects cyclic BOMs and fails safely.</p>
                <p className="mt-2 rounded bg-slate-50 p-3 font-mono text-xs text-slate-700">usage(parent) += usage(child) × quantity_per_assembly</p>
              </div>
              <div className="rounded-lg border border-slate-200 p-4">
                <Sub>2) Demand plan</Sub>
                <p className="mt-2">Demand is taken from demand periods for the part (or rolled up through affected assemblies). Recent history can be used to project missing future weeks. The result is weekly demand before/after effectivity.</p>
                <p className="mt-2 rounded bg-slate-50 p-3 font-mono text-xs text-slate-700">demand(week) = direct demand or BOM-rolled demand</p>
              </div>
              <div className="rounded-lg border border-slate-200 p-4">
                <Sub>3) Supply / receipts</Sub>
                <p className="mt-2">Open PO schedule lines become receipts on their due dates. Old-part and new-part receipts are tracked separately.</p>
                <p className="mt-2 rounded bg-slate-50 p-3 font-mono text-xs text-slate-700">receipt(day) += open_quantity on due_date</p>
              </div>
              <div className="rounded-lg border border-slate-200 p-4">
                <Sub>4) Stock projection</Sub>
                <p className="mt-2">For each day/week:</p>
                <ul className="mt-2 list-disc space-y-1 pl-5">
                  <li>add receipts</li>
                  <li>apply old demand before effectivity</li>
                  <li>apply new demand on/after effectivity</li>
                  <li>record old/new closing stock and shortages</li>
                </ul>
                <p className="mt-2 rounded bg-slate-50 p-3 font-mono text-xs text-slate-700">closing = opening + receipts - demand</p>
              </div>
              <div className="rounded-lg border border-slate-200 p-4">
                <Sub>5) Exposure & shortage</Sub>
                <ul className="mt-2 list-disc space-y-1 pl-5">
                  <li><b>Old obsolete qty</b> = old stock left after cutover horizon (stock that may no longer be needed).</li>
                  <li><b>New shortage qty</b> = unmet new-part demand (stock goes below zero).</li>
                  <li><b>Excess qty</b> = new stock above safety stock.</li>
                  <li><b>Value at risk</b> = qty × unit price (when price exists).</li>
                </ul>
              </div>
              <div className="rounded-lg border border-slate-200 p-4">
                <Sub>6) Shortage probability</Sub>
                <p className="mt-2">The engine runs a small Monte Carlo-style check (64 samples). It scales demand using historical demand variation (when available) and counts how often the new part shortages.</p>
                <p className="mt-2 rounded bg-slate-50 p-3 font-mono text-xs text-slate-700">probability = shortage_runs / 64</p>
              </div>
            </div>
          </div>
        </Card>

        <Card>
          <H id="example">Worked example (sample data)</H>
          <p className="mt-3 text-sm text-slate-700">Example ECR: replace <b>CAP-OLD-01</b> with <b>CAP-NEW-01</b> on <b>2026-W5</b> (proposed effectivity). Weekly demand is 18 units.</p>
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <div className="space-y-3">
              <Sub>Sample BOM (affected usage)</Sub>
              <Table cols={['Parent','Parent name','Component','Component name','Qty']} rows={sampleBom} />
              <p className="text-xs text-slate-500">Both assemblies use the old capacitor, so demand from those assemblies drives old/new part consumption.</p>
            </div>
            <div className="space-y-3">
              <Sub>Sample inventory snapshot</Sub>
              <Table cols={['Part','On hand','Reserved','Available','Safety stock']} rows={[
                ['CAP-OLD-01','140','20','120','15'],
                ['CAP-NEW-01','40','10','30','20'],
              ]} />
            </div>
            <div className="space-y-3">
              <Sub>Sample open purchase orders</Sub>
              <Table cols={['PO','Part','Supplier','Due date','Qty','Received','Status','Feasibility']} rows={samplePo} />
            </div>
            <div className="space-y-3">
              <Sub>Sample demand / forecast</Sub>
              <Table cols={['Part / scope','Period','Quantity','Meaning']} rows={sampleDemand} />
            </div>
          </div>

          <div className="mt-5 rounded-lg border border-slate-200 bg-slate-50 p-4">
            <Sub>Manual calculation</Sub>
            <div className="mt-3 grid gap-3 md:grid-cols-2">
              <div className="rounded-lg bg-white p-4 text-sm text-slate-700">
                <p className="font-medium text-slate-900">Before effectivity (W1-W4) — old part is used</p>
                <ul className="mt-2 list-disc space-y-1 pl-5">
                  <li>Old opening available = 120</li>
                  <li>Demand = 18/week × 4 weeks = 72</li>
                  <li>Old stock at cutover = 120 - 72 = <b>48</b> (if no extra receipts consumed)</li>
                  <li>Open old PO (60) can still be consumed before cutover depending on timing.</li>
                </ul>
              </div>
              <div className="rounded-lg bg-white p-4 text-sm text-slate-700">
                <p className="font-medium text-slate-900">After effectivity (W5-W8) — new part is used</p>
                <ul className="mt-2 list-disc space-y-1 pl-5">
                  <li>New opening available = 30</li>
                  <li>Demand = 18/week × 4 weeks = 72</li>
                  <li>New stock without timely receipt = 30 - 72 = <b>-42</b> (shortage)</li>
                  <li>PO-4501 arrives after effectivity window in this example, so it does not prevent the early shortage.</li>
                </ul>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <Pill tone="red">Old-part exposure risk: leftover old stock / PO timing</Pill>
              <Pill tone="amber">New-part shortage risk: 42 units</Pill>
              <Pill tone="blue">Action: expedite / alternate supplier / consume old stock</Pill>
            </div>
          </div>
        </Card>

        <Card>
          <H id="graph">Example graphs</H>
          <p className="mt-3 text-sm text-slate-700">These sample charts show what the Resource Manager is trying to communicate: stock depletion, cutover timing, and risk magnitude.</p>
          <div className="mt-5 grid gap-6 xl:grid-cols-2">
            <div>
              <Sub>Stock projection (old vs new)</Sub>
              <p className="mt-1 text-sm text-slate-600">The vertical line marks effectivity. New-part stock drops below zero after cutover, indicating shortage.</p>
              <div className="mt-3 h-80 rounded-lg border border-slate-200 bg-white p-3">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={projection} margin={{ top: 10, right: 20, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="week" tick={{ fontSize: 12 }} />
                    <YAxis tick={{ fontSize: 12 }} />
                    <Tooltip />
                    <Legend />
                    <ReferenceLine y={0} stroke="#64748b" strokeDasharray="4 4" />
                    <ReferenceLine x="W5 (effectivity)" stroke="#dc2626" strokeDasharray="4 4" label={{ value: 'Effectivity', position: 'top', fill: '#dc2626', fontSize: 12 }} />
                    <Line type="monotone" dataKey="oldStock" name="Old part stock" stroke="#2563eb" strokeWidth={2.5} dot={{ r: 3 }} />
                    <Line type="monotone" dataKey="newStock" name="New part stock" stroke="#d97706" strokeWidth={2.5} dot={{ r: 3 }} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
            <div>
              <Sub>Exposure / risk snapshot</Sub>
              <p className="mt-1 text-sm text-slate-600">A simple view of obsolete quantity, shortage quantity, and safety stock reference.</p>
              <div className="mt-3 h-80 rounded-lg border border-slate-200 bg-white p-3">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={exposure} margin={{ top: 10, right: 20, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="name" tick={{ fontSize: 12 }} interval={0} />
                    <YAxis tick={{ fontSize: 12 }} />
                    <Tooltip />
                    <Bar dataKey="value" name="Quantity" radius={[6, 6, 0, 0]}>
                      {exposure.map((entry) => <Cell key={entry.name} fill={entry.fill} />)}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
          <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            <b>How to read this:</b> if the new-part line crosses below zero after effectivity, the planned cutover creates shortage. If old-part stock remains high after cutover, it becomes obsolete/excess exposure.
          </div>
        </Card>

        <Card>
          <H id="scenarios">Scenario scoring</H>
          <p className="mt-3 text-sm text-slate-700">When analysis runs, the engine evaluates deterministic mitigation scenarios. Scores are weighted so shortage avoidance matters most.</p>
          <div className="mt-4 grid gap-4 lg:grid-cols-[1.1fr_0.9fr]">
            <Table cols={['Scenario','What it tests','Typical use']} rows={[
              ['S1 Consume old stock','Use remaining old stock before/around cutover where allowed.','Old stock is available and can reduce waste.'],
              ['S2 Defer/cancel old POs','Avoid receiving old-part POs that arrive too late.','Old supply would become obsolete.'],
              ['S3 Expedite new POs','Pull new-part receipts earlier (within expedite limit).','New part arrives after effectivity.'],
              ['S4 Alternate supplier','Source shortage quantity from another qualified supplier.','Primary supply is late/capacity constrained.'],
            ]} />
            <div className="rounded-lg border border-slate-200 p-4">
              <Sub>Score weights</Sub>
              <ul className="mt-3 space-y-2 text-sm text-slate-700">
                {[['Shortage avoidance','35%'],['Cost','25%'],['Feasibility','20%'],['Supplier risk','10%'],['Implementation risk','10%']].map(([k,v]) => (
                  <li key={k} className="flex items-center justify-between rounded bg-slate-50 px-3 py-2"><span>{k}</span><span className="font-medium">{v}</span></li>
                ))}
              </ul>
              <p className="mt-3 text-xs text-slate-500">A scenario is recommended only if it is eligible. The final score is rounded and deterministic for the same inputs.</p>
            </div>
          </div>
          <div className="mt-4">
            <Sub>Example scenario comparison</Sub>
            <div className="mt-3">
              <Table cols={['Scenario','Score','Shortage qty','Action cost','Feasible']} rows={scenarios.map(s => [s.name, String(s.score), String(s.shortage), `₹ ${s.cost.toLocaleString('en-IN')}`, s.feasible])} />
            </div>
          </div>
        </Card>

        <Card>
          <H id="conflicts">Conflict rules</H>
          <p className="mt-3 text-sm text-slate-700">Conflicts are rule-based findings that explain why the plan is risky or blocked.</p>
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            {[
              ['DATE_BLACKOUT','Effectivity falls in a blackout window. Move the date outside the blackout period.','high'],
              ['CONTRADICTORY_CHANGE','Another active ECR targets the same old part. Coordinate/change sequencing.','high'],
              ['NEW_PART_SHORTAGE','Projected new-part supply cannot cover demand. Expedite or use alternate supplier.','high'],
              ['LEAD_TIME_EXCEEDS_EFFECTIVITY','Supplier lead time is longer than time until effectivity. Delay cutover or confirm faster supply.','high'],
              ['SUPPLIER_ON_TIME_BELOW_80','Supplier on-time rate is below 80%. Confirm dates and qualify backup.','medium'],
            ].map(([rule,msg,sev]) => (
              <div key={rule} className="rounded-lg border border-slate-200 p-4">
                <div className="flex items-center gap-2"><Pill tone={sev === 'high' ? 'red' : 'amber'}>{sev}</Pill><p className="font-mono text-xs text-slate-600">{rule}</p></div>
                <p className="mt-2 text-sm text-slate-700">{msg}</p>
              </div>
            ))}
          </div>
        </Card>

        <Card>
          <H id="report">Report assessment sections (what to fill)</H>
          <p className="mt-3 text-sm text-slate-700">The Resource Report captures evidence and the Resource Manager's judgement. Use the analysis outputs as evidence; do not guess missing finance/supplier values.</p>
          <div className="mt-4 space-y-3">
            {[
              ['Overview', 'Confirm ECR context: old/new part, effectivity, priority, reason, affected products/assemblies. Set Overall risk (Low/Medium/High/Critical) based on shortage + exposure + conflicts.'],
              ['BOM Impact', 'Record where the old part is used (parent assemblies/products), quantities, and whether replacement affects form/fit/function at assembly level. Note any assemblies not covered by uploaded BOM.'],
              ['Stock Exposure', 'Document on-hand/reserved/available/safety stock, outstanding old POs, expected consumption before cutover, projected remaining/obsolete qty and value at risk. Explain if leftover stock can be consumed.'],
              ['Purchase Orders', 'Review open POs for old/new part: due dates vs effectivity, open quantities, supplier, and delivery feasibility. Add PO observations, cancellation notes, and deferral notes.'],
              ['Demand & Shortage', 'Summarize demand before/after cutover, projected shortage, first negative week, and shortage probability. Write mitigation (consume old stock, expedite, alternate supplier, reschedule).'],
              ['Supplier & Lead Time', 'Check lead time vs time-to-effectivity, supplier on-time performance, expedite feasibility, alternate suppliers, and supplier commitments/feedback.'],
              ['Constraint Conflicts', 'List active constraints/conflicts (blackout, contradictory ECR, lead time, capacity/expedite limits). State whether the plan is feasible as proposed.'],
              ['Cost Impact', 'Record unit prices, obsolete/excess value, and cost questions for Finance (disposal, cancellation/deferral, expedite premium, alternate sourcing cost). Use "Awaiting finance input" when unknown.'],
              ['Stock Disposal', 'For leftover old stock: can it be consumed, reworked, returned to supplier, used as alternate, or must be scrapped? Capture disposal requirements and stock-dumping questions.'],
              ['Summary', 'Provide final recommendation: proceed / proceed with conditions / hold / reschedule. Include key risks, required operational actions, owners, and any additional remarks.'],
            ].map(([name, desc]) => (
              <details key={name} className="rounded-lg border border-slate-200 bg-white p-4" open={name === 'Overview' || name === 'Summary'}>
                <summary className="cursor-pointer font-medium text-slate-900">{name}</summary>
                <p className="mt-2 text-sm leading-6 text-slate-700">{desc}</p>
              </details>
            ))}
          </div>
        </Card>

        <Card>
          <H id="tips">Practical tips for new Resource Managers</H>
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            {[
              ['Check effectivity first', 'Most shortages happen because the new part arrives after the cutover date. Compare PO due dates and supplier lead time to effectivity.'],
              ['Use evidence, not assumptions', 'If price/cost/disposal data is missing, mark it as "Awaiting finance input" and add a clear question.'],
              ['Look at both parts', 'Old part risk is obsolete/excess stock. New part risk is shortage and late supply. A good plan balances both.'],
              ['Read conflicts as blockers', 'High conflicts (blackout, lead time, contradictory ECR, shortage) should be resolved or explicitly mitigated before submission.'],
              ['Scenario score is a guide', 'The recommended scenario is deterministic, but the final decision should consider business context, customer impact, and supplier commitments.'],
              ['Keep report auditable', 'Write observations that explain the numbers: what was seen, why it matters, and what action is recommended.'],
            ].map(([title, desc]) => (
              <div key={title} className="rounded-lg border border-slate-200 p-4">
                <p className="font-medium text-slate-900">{title}</p>
                <p className="mt-1 text-sm text-slate-600">{desc}</p>
              </div>
            ))}
          </div>
        </Card>

        <Card className="border-brand-100 bg-brand-50">
          <Sub>Accessing this documentation</Sub>
          <p className="mt-2 text-sm text-slate-700">This page is public (no login). Use the docs host or path:</p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-700">
            <li><span className="font-mono">http://docs.&lt;your-ip&gt;:&lt;port&gt;/</span> (recommended subdomain)</li>
            <li><span className="font-mono">http://&lt;any-host&gt;/docs/resource-manager</span> (direct path)</li>
          </ul>
          <p className="mt-3 text-xs text-slate-500">For local dev with Vite, add the docs host to your hosts/DNS mapping and open it on the frontend port (e.g. 5173). In production behind nginx, point <span className="font-mono">docs.*</span> to the same frontend service.</p>
        </Card>
      </main>
    </div>

    <footer className="border-t border-slate-200 bg-white">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-4 text-sm text-slate-500 sm:px-6">
        <p>ECM Platform — Resource Manager documentation</p>
        <p>Deterministic analysis + human assessment.</p>
      </div>
    </footer>
  </div>
}
