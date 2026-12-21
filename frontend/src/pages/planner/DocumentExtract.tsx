import { useEffect, useState } from "react"
import { plannerApi } from "./api"
import type { EcrExtractResult } from "./types"

const empty = {
  title: "", reason: "", change_type: "replacement", old_part_id: "", new_part_id: "",
  proposed_effective_date: "", requester: "Change Control", priority: "medium",
  customer_or_market_basis: "", expected_benefit: "", affected_products: "", preferred_option: "", risk_notes: "",
}

export default function DocumentExtract() {
  const [text, setText] = useState("Replace CMP-2001 with CMP-2001B on 2026-12-30 because of quality issues and thermal performance improvement.\nAffected products: ASM-1000\nSupplier update: confirm lead time before effectivity.")
  const [parts, setParts] = useState<any[]>([])
  const [form, setForm] = useState<any>(empty)
  const [result, setResult] = useState<EcrExtractResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)

  useEffect(() => { plannerApi.parts().then(setParts).catch(() => {}) }, [])

  const apply = (r: EcrExtractResult) => {
    const e = r.extracted
    setResult(r)
    setForm({
      title: e.title || "", reason: e.reason || "", change_type: e.change_type || "replacement",
      old_part_id: e.old_part_id ?? "", new_part_id: e.new_part_id ?? "",
      proposed_effective_date: e.proposed_effective_date || "", requester: e.requester || "Change Control",
      priority: e.priority || "medium", customer_or_market_basis: e.customer_or_market_basis || "",
      expected_benefit: e.expected_benefit || "", affected_products: (e.affected_products || []).join(", "),
      preferred_option: e.preferred_option || "", risk_notes: e.risk_notes || "",
    })
  }

  const extract = async () => {
    setBusy(true); setError(null); setMsg(null)
    try {
      const r = await plannerApi.extractEcr(text)
      apply(r)
      setMsg(r.errors.length ? "Extraction completed with issues. Review before use." : "Extraction completed. Review the populated ECR form.")
    } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }

  const set = (k: string, v: any) => setForm((f: any) => ({ ...f, [k]: v }))
  const partLabel = (id: any) => {
    const p = parts.find(x => String(x.id) === String(id))
    return p ? `${p.part_number} - ${p.name}` : (id ? `Part #${id}` : "")
  }

  return <div className="space-y-4">
    <div>
      <h2 className="text-xl font-semibold">Extract ECR from Document</h2>
      <p className="text-sm text-slate-500">Paste an engineering change notice or supplier update. Extracted fields populate the ECR form for human review (no automatic submission).</p>
    </div>
    {error && <div role="alert" className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
    {msg && <div className="rounded border border-green-200 bg-green-50 p-3 text-sm text-green-800">{msg}</div>}

    <div className="grid gap-4 xl:grid-cols-2">
      <section className="rounded-lg border bg-white p-4 space-y-3">
        <h3 className="font-semibold">Source document</h3>
        <textarea className="w-full rounded border p-2 text-sm min-h-[220px]" value={text} onChange={e => setText(e.target.value)} />
        <button onClick={extract} disabled={busy || !text.trim()} className="rounded bg-brand-600 px-4 py-2 text-sm text-white hover:bg-brand-700 disabled:opacity-50">
          {busy ? "Extracting..." : "Extract fields"}
        </button>
        {result && <div className="text-sm space-y-2">
          <div className="text-slate-600">Source: <span className="font-medium">{result.source_type}</span> • Confidence: <span className="font-medium">{result.confidence}</span></div>
          {result.warnings.length > 0 && <div className="rounded border border-amber-200 bg-amber-50 p-2 text-amber-800"><div className="font-medium">Warnings</div><ul className="list-disc list-inside">{result.warnings.map((w,i)=><li key={i}>{w}</li>)}</ul></div>}
          {result.errors.length > 0 && <div className="rounded border border-red-200 bg-red-50 p-2 text-red-800"><div className="font-medium">Issues</div><ul className="list-disc list-inside">{result.errors.map((w,i)=><li key={i}>{w}</li>)}</ul></div>}
        </div>}
      </section>

      <section className="rounded-lg border bg-white p-4">
        <h3 className="font-semibold mb-3">ECR form (review / edit)</h3>
        <div className="space-y-3 text-sm">
          <label className="block"><span className="text-slate-600">Title</span><input className="mt-1 w-full rounded border p-2" value={form.title} onChange={e=>set("title", e.target.value)} /></label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block"><span className="text-slate-600">Old part</span>
              <select className="mt-1 w-full rounded border p-2" value={form.old_part_id} onChange={e=>set("old_part_id", e.target.value ? Number(e.target.value) : "")}>
                <option value="">Select...</option>{parts.map(p => <option key={p.id} value={p.id}>{p.part_number} - {p.name}</option>)}
              </select>
              <div className="text-xs text-slate-500 mt-1">{partLabel(form.old_part_id) || "Not resolved"}</div>
            </label>
            <label className="block"><span className="text-slate-600">New part</span>
              <select className="mt-1 w-full rounded border p-2" value={form.new_part_id} onChange={e=>set("new_part_id", e.target.value ? Number(e.target.value) : "")}>
                <option value="">Select...</option>{parts.map(p => <option key={p.id} value={p.id}>{p.part_number} - {p.name}</option>)}
              </select>
              <div className="text-xs text-slate-500 mt-1">{partLabel(form.new_part_id) || "Not resolved"}</div>
            </label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="block"><span className="text-slate-600">Proposed effective date</span><input type="date" className="mt-1 w-full rounded border p-2" value={form.proposed_effective_date} onChange={e=>set("proposed_effective_date", e.target.value)} /></label>
            <label className="block"><span className="text-slate-600">Change type</span><input className="mt-1 w-full rounded border p-2" value={form.change_type} onChange={e=>set("change_type", e.target.value)} /></label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="block"><span className="text-slate-600">Requester</span><input className="mt-1 w-full rounded border p-2" value={form.requester} onChange={e=>set("requester", e.target.value)} /></label>
            <label className="block"><span className="text-slate-600">Priority</span>
              <select className="mt-1 w-full rounded border p-2" value={form.priority} onChange={e=>set("priority", e.target.value)}>
                <option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option>
              </select>
            </label>
          </div>
          <label className="block"><span className="text-slate-600">Reason</span><textarea className="mt-1 w-full rounded border p-2 min-h-[80px]" value={form.reason} onChange={e=>set("reason", e.target.value)} /></label>
          <label className="block"><span className="text-slate-600">Affected products (comma separated)</span><input className="mt-1 w-full rounded border p-2" value={form.affected_products} onChange={e=>set("affected_products", e.target.value)} /></label>
          <label className="block"><span className="text-slate-600">Risk notes</span><textarea className="mt-1 w-full rounded border p-2 min-h-[60px]" value={form.risk_notes} onChange={e=>set("risk_notes", e.target.value)} /></label>
          <div className="rounded border bg-slate-50 p-2 text-xs text-slate-600">Review the populated fields, then create/submit the ECR in Change Control (Change Manager role). This tool does not auto-submit.</div>
        </div>
      </section>
    </div>
  </div>
}
