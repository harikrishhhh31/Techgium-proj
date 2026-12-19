import type { Dataset, Overview, Row, WorkItem } from './resource'

export const previewTemplates: Record<Dataset, string[]> = {
  'part-master': ['part_number', 'name'],
  bom: ['parent_part', 'component_part', 'quantity'],
  inventory: ['part_number', 'location', 'on_hand', 'reserved', 'safety_stock'],
  po: ['po_number', 'schedule_line', 'part_number', 'supplier_code', 'order_date', 'due_date', 'quantity', 'received_quantity', 'status'],
  demand: ['part_number', 'period_start', 'quantity'],
  'planned-builds': ['assembly_part', 'build_date', 'build_quantity'],
  supplier: ['supplier_code', 'name', 'lead_time_days', 'on_time_rate'],
  price: ['part_number', 'unit_price'],
}
const planned = new Date()
planned.setDate(planned.getDate() + 28)
const date = planned.toISOString().slice(0, 10)
const stamp = new Date().toISOString()
const fixtures: Record<Dataset, Row[]> = {
  'planned-builds': [],
  'part-master': [
    { part_number: 'ASM-410', name: 'Conveyor drive assembly' },
    { part_number: 'BRG-220', name: 'Drive bearing' },
    { part_number: 'BRG-221', name: 'Sealed drive bearing' },
  ],
  bom: [{ parent_part: 'ASM-410', component_part: 'BRG-220', quantity: 2 }],
  inventory: [
    { part_number: 'BRG-220', location: 'WH-A', on_hand: 180, reserved: 48, safety_stock: 30 },
    { part_number: 'BRG-221', location: 'WH-A', on_hand: 12, reserved: 8, safety_stock: 20 },
  ],
  po: [{ po_number: 'PO-48217', schedule_line: 1, part_number: 'BRG-221', supplier_code: 'SUP-17',
    order_date: stamp.slice(0, 10), due_date: date, quantity: 150, received_quantity: 0, status: 'open' }],
  demand: [
    { part_number: 'BRG-220', period_start: stamp.slice(0, 10), quantity: 48 },
    { part_number: 'BRG-221', period_start: date, quantity: 90 },
  ],
  supplier: [{ supplier_code: 'SUP-17', name: 'Northern Alloy Components', lead_time_days: 21, on_time_rate: 0.93 }],
  price: [{ part_number: 'BRG-220', unit_price: 18.45 }, { part_number: 'BRG-221', unit_price: 19.9 }],
}

export function demoDataset(kind: Dataset): Row[] {
  return fixtures[kind]
}

export function demoOverview(): Overview {
  const items: WorkItem[] = [{
    id: 1042, title: 'Replace the conveyor drive bearing', reason: 'Standardize bearing specification after seal failures.',
    change_type: 'Replacement', old_part_id: 1, new_part_id: 2, proposed_effective_date: date,
    requester: 'Manufacturing Engineering', priority: 'high', status: 'submitted', revision: 1,
    updated_at: stamp, affected_products: ['Assembly ASM-410'], oldPart: 'BRG-220', newPart: 'BRG-221', report: null,
    review: { analysis: null, decisions: [], comments: [], ecr: { submitted_at: stamp } },
  }]
  return {
    demo: true, items, parts: [{ id: 1, part_number: 'BRG-220', name: 'Drive bearing' }, { id: 2, part_number: 'BRG-221', name: 'Sealed drive bearing' }],
    counts: Object.fromEntries(Object.entries(fixtures).map(([kind, rows]) => [kind, rows.length])) as Overview['counts'],
    activities: [], constraints: [], decisions: [], reports: [],
  }
}
