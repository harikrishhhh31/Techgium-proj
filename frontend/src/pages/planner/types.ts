export type PlannerInboxItem = {
  ecr_id: number
  revision: number
  status: string
  current_owner: string
  owner: string
  title: string
  effective_date: string
  active_conflicts: { rule_id: string; severity: string; message: string; recommendation: string }[]
}

export type PlannerDecision = {
  id: number
  ecr_id: number
  revision: number
  decision: string
  reason: string
  planner: string
  selected_scenario: string | null
  analysis_run_id: number | null
  conditions: string[]
  brief: string | null
  brief_verified: boolean | null
  brief_source: string | null
  created_at: string
}

export type Precedent = {
  ecr_id: number
  revision: number
  title: string | null
  status: string | null
  change_type: string | null
  requester: string | null
  old_part_id: number | null
  new_part_id: number | null
  proposed_effective_date: string | null
  decision: PlannerDecision
  outcome: string
  resource_risk_level: string | null
  conflict_count: number
  match_score: number
  match_reasons: string[]
}

export type AssistantAnswer = {
  question: string
  answer: string
  citations: string[]
  grounded: boolean
}

export type EcrExtractResult = {
  extracted: {
    title: string
    reason: string
    change_type: string
    old_part_id: number | null
    new_part_id: number | null
    proposed_effective_date: string | null
    requester: string
    priority: string
    customer_or_market_basis: string | null
    expected_benefit: string | null
    affected_products: string[]
    preferred_option: string | null
    risk_notes: string | null
    attachments: string[]
    old_part_number: string | null
    new_part_number: string | null
  }
  warnings: string[]
  errors: string[]
  confidence: string
  source_type: string
}

export type ReviewPayload = {
  ecr: {
    id: number
    ecr_id: number
    revision: number
    status: string
    fields: {
      title: string
      reason: string
      change_type: string
      old_part_id: number
      new_part_id: number
      proposed_effective_date: string
      requester: string
      priority: string
      affected_products?: string[]
      expected_benefit?: string | null
      customer_or_market_basis?: string | null
      preferred_option?: string | null
      attachments?: string[]
      risk_notes?: string | null
    }
    submitted_by: string
    submitted_at: string
  }
  resource_report: any
  analysis: any
  decisions: PlannerDecision[]
  comments: { id: number; ecr_id: number; revision: number; planner: string; comment: string; created_at: string }[]
  precedents: Precedent[]
}

export const severityRank: Record<string, number> = { critical: 4, high: 3, medium: 2, low: 1 }

export function highestSeverity(conflicts: { severity: string }[]) {
  return conflicts.reduce((best, c) => Math.max(best, severityRank[c.severity] ?? 0), 0)
}

export function fmtDate(value?: string | null) {
  if (!value) return '-'
  const d = new Date(value.length === 10 ? `${value}T12:00:00` : value)
  return Number.isNaN(d.getTime()) ? value : d.toLocaleDateString()
}

export function fmtDateTime(value?: string | null) {
  if (!value) return '-'
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString()
}

export function label(value?: string | null) {
  if (!value) return '-'
  return value.replace(/[_.-]+/g, ' ').replace(/^./, s => s.toUpperCase())
}
