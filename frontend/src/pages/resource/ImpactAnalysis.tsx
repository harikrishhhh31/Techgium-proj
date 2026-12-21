import { useEffect, useState } from 'react'
import { errorMessage, resource } from '../../api/resource'
import type { Assessment } from '../../api/resource'
import { DatedStockEvidence } from './AssessmentEvidence'
import { Badge, DetailGrid, Empty, ErrorBox, Loading, Panel, date, money, number } from './ui'

export function ImpactAnalysis({ id, revision, runId, refresh }: {
  id: number; revision: number; runId?: number; refresh?: () => void
}) {
  const [evidence, setEvidence] = useState<Assessment | null>(null)
  const [failure, setFailure] = useState('')
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    setEvidence(null)
    setFailure('')
    resource.assessment(id, revision, controller.signal).then(value => {
      if (!controller.signal.aborted) setEvidence(value)
    }, error => {
      if (!controller.signal.aborted) setFailure(errorMessage(error))
    })
    return () => controller.abort()
  }, [id, revision, runId, retry])

  if (failure) return <ErrorBox text={failure} retry={() => setRetry(value => value + 1)} />
  if (!evidence) return <Loading label="Loading impact analysis" />
  const { analysis, prices, inventory, orders: schedules } = evidence
  if (!analysis) return <Panel title="Impact analysis"><Empty>No saved impact analysis is available for this report.</Empty></Panel>
  if (runId != null && runId !== analysis.run_id) return <ErrorBox text="The impact evidence belongs to a different analysis run."
    retry={() => { setRetry(value => value + 1); refresh?.() }} />

  const stock = [analysis.old_part, analysis.new_part].map(part => {
    const rows = inventory.filter(row => row.part_number === part)
    return rows.length ? {
      on_hand: rows.reduce((total, row) => total + Number(row.on_hand), 0),
      reserved: rows.reduce((total, row) => total + Number(row.reserved), 0),
    } : null
  })
  const oldPrice = prices.find(row => row.part_number === analysis.old_part)?.unit_price
  const newPrice = prices.find(row => row.part_number === analysis.new_part)?.unit_price
  const firstShortage = analysis.projection.find(period => (period.new_shortage ?? -(period.new_min_stock ?? 0)) > 0)
  const cutover = analysis.effective_date_check
  return <div className="space-y-4">
    <Panel title="Usable stock after dated receipts and demand">
      <p className="mb-2 text-sm text-slate-600">Run {analysis.run_id} · {date(analysis.created_at, true)} · Effective {date(analysis.proposed_effective_date)}</p>
      <DatedStockEvidence evidence={evidence} section="chart" />
    </Panel>
    <Panel><DatedStockEvidence evidence={evidence} section="table" /></Panel>
    <Panel title="Effective date check" action={cutover && <Badge value={cutover.new_shortage > 0 ? 'Cutover supply issue' : 'Cutover demand covered'} />}>
      {cutover ? <DetailGrid pairs={[
        ['Effective date', date(cutover.date)],
        ['Old-part closing balance', number(cutover.old_closing)],
        ['New-part opening balance', number(cutover.new_opening)],
        ['New-part PO receipts at cutover', number(cutover.new_po_receipts)],
        ['New-part demand at cutover', number(cutover.new_demand)],
        ['New-part closing balance', number(cutover.new_closing)],
        ['New-part shortage at cutover', cutover.new_shortage > 0
          ? <strong className="text-red-800">{number(cutover.new_shortage)}</strong> : number(0)],
        ['Next new-part PO', cutover.next_po
          ? `${date(cutover.next_po.due_date)} · ${number(cutover.next_po.open_quantity)} open units` : 'No open PO after cutover'],
      ]} /> : <Empty>Effective-date balances are unavailable for this analysis run.</Empty>}
    </Panel>
    <div className="grid gap-4 xl:grid-cols-2">
      <Panel title="Stock exposure"><DetailGrid pairs={[
        ['Current old-part inventory', number(stock[0]?.on_hand)], ['Current reserved', number(stock[0]?.reserved)],
        ['Projected old-part PO receipts', number(analysis.projection.reduce((sum, row) => sum + row.old_po_receipts, 0))],
        ['Projected old-part consumption', number(analysis.projection.reduce((sum, row) => sum + row.old_demand, 0))],
        ['Potential obsolete stock', number(analysis.exposure.old_obsolete_quantity)], ['Value at risk', money(analysis.exposure.old_obsolete_value)],
      ]} /></Panel>
      <Panel title="Shortage risk"><DetailGrid pairs={[
        ['Current new-part stock', number(stock[1]?.on_hand)], ['Projected requirement', number(analysis.projection.reduce((sum, row) => sum + row.new_demand, 0))],
        ['Projected incoming supply', number(analysis.projection.reduce((sum, row) => sum + row.new_po_receipts, 0))],
        ['Peak projected shortage', number(analysis.new_shortage_quantity)],
        ['First shortage week', firstShortage ? date(firstShortage.starts) : analysis.new_shortage_quantity > 0 ? 'Unavailable' : 'None'],
        ['Shortage probability', new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 }).format(analysis.new_shortage_probability)],
      ]} /></Panel>
      <Panel title="Lead-time check"><DetailGrid pairs={[
        ['Required delivery date', date(analysis.proposed_effective_date)],
        ['First open PO delivery', date(schedules.filter(row => row.part_number === analysis.new_part && row.status === 'open' && Number(row.open_quantity) > 0)
          .map(row => String(row.due_date)).sort()[0])],
        ['Supplier lead-time feasibility', analysis.conflicts.find(row => row.rule_id === 'LEAD_TIME_EXCEEDS_EFFECTIVITY')?.message ?? 'No lead-time conflict recorded'],
      ]} /></Panel>
      <Panel title="Cost impact"><DetailGrid pairs={[
        ['Old-part unit price', typeof oldPrice === 'number' ? money(oldPrice) : 'Awaiting finance input'],
        ['New-part unit price', typeof newPrice === 'number' ? money(newPrice) : 'Awaiting finance input'],
        ['New-part excess value', money(analysis.exposure.new_excess_value)],
        ['Percentage difference', typeof oldPrice === 'number' && oldPrice > 0 && typeof newPrice === 'number'
          ? `${number((newPrice - oldPrice) / oldPrice * 100)}%` : 'Awaiting finance input'],
        ['Material value at risk', money(analysis.exposure.old_obsolete_value)],
      ]} /></Panel>
    </div>
  </div>
}
