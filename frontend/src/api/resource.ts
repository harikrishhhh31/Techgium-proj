import { api, ApiError } from './client'
import { demoDataset, demoOverview } from './resourcePreview'

const base = '/resource-planning'
export const datasets = {
  'planned-builds': 'Planned builds',
  'part-master': 'Part Master',
  bom: 'Bill of Materials', inventory: 'Inventory', po: 'Purchase Orders',
  demand: 'Demand', supplier: 'Suppliers', price: 'Material Prices',
} as const
export type Dataset = keyof typeof datasets
export const constraintTypes = {
  blackout_window: 'Blackout Windows', min_validation_days: 'Validation Lead Time',
  max_expedite_days: 'Expedite Limits', weekly_capacity: 'Weekly Capacity',
} as const
export type ConstraintKind = keyof typeof constraintTypes
export type Row = Record<string, string | number | boolean | null>
export type Part = { id: number; part_number: string; name: string }
export type Issue = { code?: string; field: string; message: string; row?: number; value?: string | number | null; expected?: string; part_number?: string }
export type Constraint = {
  name: string; constraint_type: string; value: string; part_id: number | null; part_number?: string | null
  active?: boolean; reason?: string | null; effective_from?: string | null; effective_until?: string | null
  uploaded_at?: string; source_name?: string
}
export const reportFields = {
  stock_exposure: 'Stock exposure', shortage_risk: 'Shortage risk', lead_time_check: 'Lead-time check',
  cost_questions: 'Cost assessment', stock_dumping_questions: 'Stock dumping', summary: 'Summary',
} as const
export const reportNotes = {
  bom_observations: 'BOM observations', po_observations: 'Purchase order comments',
  demand_observations: 'Demand observations', constraint_observations: 'Constraint comments',
  supplier_feedback: 'Supplier feedback', alternate_suppliers: 'Alternative suppliers',
  supplier_commitments: 'Supplier commitments', existing_stock_use: 'Existing stock utilization',
  rework_options: 'Rework possibilities', supplier_returns: 'Supplier return options',
  identified_risks: 'Identified risks', operational_actions: 'Operational actions',
  recommendations: 'Recommended course of action', mitigation: 'Mitigation recommendations', delivery_observations: 'Delivery observations',
  expedite_requirements: 'Expedite requirements', material_cost_notes: 'Material cost observations',
  po_cancellation_notes: 'PO cancellation notes', po_deferral_notes: 'PO deferral notes',
  disposal_requirements: 'Disposal requirements', alternative_uses: 'Alternative utilization',
  additional_remarks: 'Additional remarks',
} as const
export type ReportField = keyof typeof reportFields
export type ReportInput = Record<ReportField | keyof typeof reportNotes | 'risk_level', string | null>
export type Report = Partial<ReportInput> & {
  ecr_id: number; revision: number; status: 'draft' | 'submitted'; updated_by: string; updated_at: string
  submitted_at?: string; version?: number; ecr_overview?: Ecr; analysis_reference?: { run_id: number; snapshot_id: string; as_of: string }; ready_for_analysis: boolean; profit?: string
}
export type Conflict = { rule_id: string; severity: string; message: string; recommendation: string }
export type Analysis = {
  run_id: number; snapshot_id?: string; horizon_weeks?: number; as_of: string; created_at?: string; new_shortage_quantity: number; old_shortage_quantity: number
  new_shortage_probability: number; proposed_effective_date: string; old_part: string; new_part: string
  affected_assemblies: string[]; recommended_scenario: string | null; conflicts: Conflict[]
  effective_date_check?: {
    date: string; old_closing: number; new_opening: number; new_po_receipts: number; new_demand: number
    new_closing: number; new_shortage: number; next_po: { due_date: string; open_quantity: number } | null
  } | null
  exposure: { old_obsolete_quantity: number; old_obsolete_value: number | null; new_excess_quantity: number; new_excess_value: number | null }
  projection: { week: number; starts: string; old_stock: number; new_stock: number; effectivity: boolean;
    old_opening?: number; new_opening?: number; old_shortage?: number; new_shortage?: number; old_min_stock?: number; new_min_stock?: number; old_po_receipts: number; new_po_receipts: number; old_demand: number; new_demand: number }[]
  scenarios: { id: string; label: string; score: number; shortage_quantity: number; action_cost: number | null; eligible: boolean }[]
}
export type Decision = {
  id: number; ecr_id: number; revision: number; decision: string; reason: string; planner: string
  selected_scenario: string | null; analysis_run_id?: number | null; created_at: string; conditions: string[]; brief?: string | null
}
export type Ecr = {
  description?: string | null
  engineering_reply?: string
  resource_review_started_at?: string | null
  id: number; title: string; reason: string; change_type: string; old_part_id: number; new_part_id: number
  proposed_effective_date: string; requester: string; priority: string; status: string; revision: number; updated_at: string
  affected_products?: string[]; expected_benefit?: string | null; customer_or_market_basis?: string | null
  preferred_option?: string | null; attachments?: string[]; risk_notes?: string | null
}
export type Assessment = {
  build_requirements?: Row[]
  dated_balances?: { date: string; old_balance: number; new_balance: number; old_demand?: number; new_demand?: number; old_supply?: number; new_supply?: number; new_shortage: number; new_buffer_gap: number }[]
  ecr: Ecr; analysis: Analysis | null; parts: (Row | null)[]; part_names: Record<string, string>
  bom: Row[]; inventory: Row[]; orders: Row[]; suppliers: Row[]; restrictions: Row[]; prices: Row[]
  constraints: Constraint[]; part_suppliers: Record<string, string[]>; currency: string | null; has_planning_data: boolean
}
export type Review = { analysis: Analysis | null; decisions: Decision[]; comments: { id: number; planner: string; comment: string; created_at: string }[]; ecr: { submitted_at?: string } }
export type WorkItem = Ecr & { report: Report | null; review: Review; oldPart: string; newPart: string }
export type Activity = { id: number; actor: string; action: string; target: string; created_at: string; details: Record<string, unknown> }
export type Overview = {
  items: WorkItem[]; parts: Part[]; counts: Record<Dataset, number>; activities: Activity[]
  constraints: Constraint[]; decisions: Decision[]; reports: Report[]; demo: boolean
}
export type Readiness = { can_mark_ready: boolean; missing: Issue[]; mandatory_datasets: Dataset[] }
const reportPath = (id: number, revision: number) => `${base}/ecrs/${id}/revisions/${revision}/report`

export function issues(error: unknown): Issue[] {
  if (!(error instanceof ApiError)) return []
  const detail = error.detail as { errors?: Issue[] } | { loc: string[]; msg: string }[] | undefined
  return Array.isArray(detail) ? detail.map(e => ({ field: e.loc.join('.'), message: e.msg })) : detail?.errors ?? []
}
export function errorMessage(error: unknown): string {
  const list = issues(error)
  return list.length ? list.map(issue => `${issue.field}: ${issue.message}`).join(' · ')
    : error instanceof Error ? error.message : 'The request could not be completed.'
}

export const resource = {
  async overview(signal?: AbortSignal): Promise<Overview> {
    const queue = await api.get<Ecr[]>('/change-control/ecrs/resource-queue', signal).catch(error => {
      if (error instanceof ApiError && error.status === 404) return null
      throw error
    })
    if (queue === null) return demoOverview()
    for (const ecr of queue) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
      await api.post(`${base}/ecrs/${ecr.id}/revisions/${ecr.revision}/prepare`, {})
    }
    const [parts, counts, activities, constraints, decisions, reports] = await Promise.all([
      api.get<Part[]>('/parts', signal),
      api.get<Record<Dataset, number>>(`${base}/datasets`, signal),
      api.get<Activity[]>(`${base}/activity`, signal),
      api.get<Constraint[]>(`${base}/constraints/manage`, signal),
      api.get<Decision[]>('/planner/decisions', signal),
      api.get<Report[]>(`${base}/reports`, signal),
    ])
    const numbers = new Map(parts.map(part => [part.id, part.part_number]))
    const items: WorkItem[] = []
    for (let start = 0; start < queue.length; start += 8) {
      items.push(...await Promise.all(queue.slice(start, start + 8).map(async ecr => {
        const [report, review] = await Promise.all([
          api.get<Report>(reportPath(ecr.id, ecr.revision), signal).catch(error => {
            if (error instanceof ApiError && error.status === 404) return null
            throw error
          }),
          api.get<Review>(`/planner/ecrs/${ecr.id}/review`, signal),
        ])
        return { ...ecr, report, review, oldPart: numbers.get(ecr.old_part_id) ?? String(ecr.old_part_id),
          newPart: numbers.get(ecr.new_part_id) ?? String(ecr.new_part_id) }
      })))
    }
    return { items, parts, counts, activities, constraints, decisions, reports, demo: false }
  },
  templates: (signal?: AbortSignal) => api.get<Record<Dataset, string[]>>(`${base}/templates`, signal),
  startReview: (ecr: Pick<Ecr, 'id' | 'revision'>) =>
    api.post<{ resource_review_started_at: string }>(`${base}/ecrs/${ecr.id}/revisions/${ecr.revision}/start-review`, {}),
  returnQuery: (ecr: Ecr, question: string) => api.post(`${base}/ecrs/${ecr.id}/revisions/${ecr.revision}/query`, { question }),
  dataset: (kind: Dataset, demo: boolean, signal?: AbortSignal) =>
    demo ? Promise.resolve(demoDataset(kind)) : api.get<Row[]>(`${base}/datasets/${kind}`, signal),
  validate: (kind: Dataset, file: File, mapping: Record<string, string>) => api.upload<{ row_count: number; preview: Row[] }>(`${base}/uploads/${kind}/validate`, file, mapping),
  upload: (kind: Dataset, file: File, mapping: Record<string, string>) => api.upload<{ row_count: number; uploaded_at: string }>(`${base}/uploads/${kind}`, file, mapping),
  readiness: (ecr: Pick<Ecr, 'old_part_id' | 'new_part_id'>, signal?: AbortSignal) =>
    api.get<Readiness>(`${base}/readiness?old_part_id=${ecr.old_part_id}&new_part_id=${ecr.new_part_id}`, signal),
  ready: (ecr: Ecr) => api.post<Report>(`${base}/ecrs/${ecr.id}/revisions/${ecr.revision}/ready`,
    { old_part_id: ecr.old_part_id, new_part_id: ecr.new_part_id }),
  analyze: (ecr: Ecr) => api.post<Analysis>(`/analysis/ecrs/${ecr.id}/revisions/${ecr.revision}/runs`, { horizon_weeks: 26 }),
  analysis: (runId: number, signal?: AbortSignal) => api.get<Analysis>(`/analysis/runs/${runId}`, signal),
  stock: (partId: number, signal?: AbortSignal) =>
    api.get<{ on_hand: number; reserved: number; safety_stock: number }>(`${base}/stock/${partId}`, signal),
  restrictions: (signal?: AbortSignal) => api.get<Row[]>(`${base}/supplier-restrictions`, signal),
  revision: (id: number, revision: number, signal?: AbortSignal) => api.get<{ fields: Omit<Ecr, 'id' | 'status' | 'revision' | 'updated_at'>; submitted_at: string }>(
    `/change-control/ecrs/${id}/revisions/${revision}/resource-view`, signal),
  report: (id: number, revision: number, signal?: AbortSignal) => api.get<Report>(reportPath(id, revision), signal),
  assessment: (id: number, revision: number, signal?: AbortSignal) =>
    api.get<Assessment>(`${base}/ecrs/${id}/revisions/${revision}/assessment`, signal),
  saveReport: (ecr: Ecr, report: ReportInput, version: number) =>
    api.put<Report>(reportPath(ecr.id, ecr.revision), { ...report, version }),
  submitReport: (ecr: Ecr, version?: number, run_id?: number) => api.post<Report>(`${reportPath(ecr.id, ecr.revision)}/submit`, { version, run_id }),
  saveConstraint: (input: Omit<Constraint, 'part_id'>) => api.put<Constraint>(`${base}/constraints`, input),
}

export function uploadHistory(activities: Activity[], kind: Dataset) {
  return activities.filter(event => event.target === `resource:${kind}` &&
    ['resource.uploaded', 'resource.upload_failed', 'resource.validation_failed', 'resource.validated'].includes(event.action))
}
