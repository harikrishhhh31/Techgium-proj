export type ECR = {
  id: number; ecr_number: string; title: string; description?: string;
  old_part_id?: number; new_part_id?: number; old_part_number?: string; new_part_number?: string;
  effective_date?: string; reason?: string; status: string; requested_by: string; created_at?: string;
  extracted_data?: any;
}
export type Scenario = {
  id: string; name: string; description: string; actions: string[]; proposed_effective_date?: string;
  total_material_cost: number; obsolete_cost: number; expedite_cost: number; cancel_cost: number;
  inventory_exposure_qty: number; shortage_probability: number; feasibility_score: number;
  supplier_risk: number; implementation_risk: number; score: number; rank: number; notes: string;
}
export type Analysis = {
  ecr: ECR; impact: any; forecast: any; scenarios: { recommendation: string; scenarios: Scenario[]; ranking_method: string }; conflicts: any; brief: { brief: string; llm_used: boolean; consistency_check: any; fallback_used: boolean };
}
