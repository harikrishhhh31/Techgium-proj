import { api } from "../../api/client"
import type { AssistantAnswer, EcrExtractResult, PlannerInboxItem, PlannerDecision, Precedent, ReviewPayload } from "./types"

export const plannerApi = {
  inbox: (signal?: AbortSignal) => api.get<PlannerInboxItem[]>("/planner/inbox", signal),
  review: (ecrId: number, signal?: AbortSignal) => api.get<ReviewPayload>(`/planner/ecrs/${ecrId}/review`, signal),
  precedents: (ecrId: number, signal?: AbortSignal) => api.get<Precedent[]>(`/planner/ecrs/${ecrId}/precedents`, signal),
  askAssistant: (ecrId: number, question: string) => api.post<AssistantAnswer>(`/planner/ecrs/${ecrId}/assistant`, { question }),
  extractEcr: (text: string) => api.post<EcrExtractResult>("/planner/extract-ecr", { text }),
  decisions: (signal?: AbortSignal) => api.get<PlannerDecision[]>("/planner/decisions", signal),
  startReview: (ecrId: number) => api.post(`/planner/ecrs/${ecrId}/review`, {}),
  decide: (ecrId: number, body: {
    decision: string; reason: string; selected_scenario?: string | null; conditions?: string[]; analysis_run_id?: number | null
  }) => api.post<PlannerDecision>(`/planner/ecrs/${ecrId}/decisions`, body),
  comment: (ecrId: number, comment: string) => api.post(`/planner/ecrs/${ecrId}/comments`, { comment }),
  // material planning data (existing APIs)
  inventory: (signal?: AbortSignal) => api.get<any[]>("/inventory", signal),
  purchaseOrders: (signal?: AbortSignal) => api.get<any[]>("/purchase-orders", signal),
  parts: (signal?: AbortSignal) => api.get<any[]>("/parts", signal),
  forecast: (partId: number, signal?: AbortSignal) => api.get<any>(`/parts/${partId}/forecast?horizon_weeks=26`, signal),
  suppliers: (signal?: AbortSignal) => api.get<any[]>("/suppliers", signal),
  leadTime: (supplierId: number, signal?: AbortSignal) => api.get<any>(`/suppliers/${supplierId}/lead-time`, signal),
}
