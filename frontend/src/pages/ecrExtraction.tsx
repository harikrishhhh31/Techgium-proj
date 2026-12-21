export type EcrForm = {
  title: string; description: string; old_part_number: string; new_part_number: string
  effective_date: string; reason: string; priority: string; risk_notes: string; requested_by: string
}

// Fill only empty fields: manual entries and earlier extractions are never overwritten.
// Attachments are deliberately excluded - they can only be uploaded by the team.
export function mergeExtractedFields(form: EcrForm, res: any, parts: { part_number: string }[], text: string): EcrForm {
  const matched = (value?: string | null) =>
    parts.find(p => p.part_number.toLowerCase() === (value || '').toLowerCase())?.part_number
  const fill = (current: string, value?: string | null) => current.trim() ? current : (value || '')
  const merged: EcrForm = {
    ...form,
    title: fill(form.title, res.title === 'Untitled ECR' ? '' : res.title),
    description: fill(form.description, text),
    old_part_number: fill(form.old_part_number, matched(res.old_part_number) || res.old_part_number),
    new_part_number: fill(form.new_part_number, matched(res.new_part_number) || res.new_part_number),
    effective_date: fill(form.effective_date, res.effective_date),
    reason: fill(form.reason, res.reason),
    priority: fill(form.priority, res.priority),
    risk_notes: fill(form.risk_notes, res.risk_notes),
  }
  const requested: Partial<EcrForm> = {
    title: res.updates?.title,
    old_part_number: matched(res.updates?.old_part_number) || res.updates?.old_part_number,
    new_part_number: matched(res.updates?.new_part_number) || res.updates?.new_part_number,
    effective_date: res.updates?.effective_date,
    reason: res.updates?.reason,
    priority: res.updates?.priority,
    risk_notes: res.updates?.risk_notes,
    description: res.updates?.description,
  }
  for (const key of Object.keys(requested) as (keyof EcrForm)[]) {
    if (!requested[key]?.trim()) delete requested[key]
  }
  // Explicit "change <field> to <value>" requests always win over the current value.
  return { ...merged, ...requested }
}

export function ExtractionPanel({ text, onTextChange, onExtract, extracting, extracted }: {
  text: string
  onTextChange: (value: string) => void
  onExtract: () => void
  extracting: boolean
  extracted: any
}) {
  return (
    <div className="bg-white border rounded-lg p-4 space-y-4">
      <h3 className="font-semibold">AI-assisted extraction (from free text)</h3>
      <textarea className="w-full border rounded p-2 text-sm min-h-[120px]" value={text} onChange={e => onTextChange(e.target.value)} />
      <button type="button" onClick={onExtract} disabled={extracting} className="px-4 py-2 bg-brand-600 text-white rounded hover:bg-brand-700 disabled:opacity-50">
        {extracting ? 'Extracting...' : 'Extract structured fields'}
      </button>
      {extracted && (extracted.validation?.errors?.length > 0 || extracted.validation?.warnings?.length > 0) && (
        <div className="text-sm bg-slate-50 border rounded p-3 space-y-2">
          {extracted.validation?.errors?.length > 0 && (
            <div className="text-red-700">
              <div className="font-medium mb-1">Validation issues</div>
              <ul className="list-disc list-inside space-y-0.5 text-xs">
                {extracted.validation.errors.map((err: string, idx: number) => (
                  <li key={idx}>{err}</li>
                ))}
              </ul>
            </div>
          )}
          {extracted.validation?.warnings?.length > 0 && (
            <div className="text-amber-700">
              <div className="font-medium mb-1">Warnings</div>
              <ul className="list-disc list-inside space-y-0.5 text-xs">
                {extracted.validation.warnings.map((w: string, idx: number) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
