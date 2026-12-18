# Modules

| Module | Owner | Owned Tables | Public Interface (`api.py`) |
| :--- | :--- | :--- | :--- |
| `auth` | `@team-platform` | `users`, `sessions` (planned) | `get_current_user`, `require_role`, `logout` |
| `change` | `@team-change` | `engineering_change_requests` | `get_ecr`, `list_ecrs`, `create_ecr`, `update_ecr_status` |
| `resource` | `@team-resource` | `suppliers`, `parts`, `bom_items`, `inventory`, `purchase_orders`, `supplier_lead_times`, `demand_history`, `department_constraints` | `get_part`, `get_bom`, `get_inventory`, `list_suppliers`, `get_constraints` |
| `analysis` | `@team-analysis` | *(stateless / reads via `resource` & `change` APIs)* | `run_impact_analysis`, `forecast_demand`, `detect_conflicts`, `generate_brief` |
| `planner` | `@team-planner` | `decision_records`, `outcome_records` | `generate_scenarios`, `record_decision`, `record_outcome`, `list_decisions` |
| `audit` | `@team-platform` | `audit_logs` (planned) | `log_event`, `query_audit_log` |
