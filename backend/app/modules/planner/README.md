# Planner inbox and decisions

All three application roles can read `/api/planner/inbox`,
`/api/planner/ecrs/{id}/review`, `/api/planner/ecrs/{id}/precedents`,
`/api/planner/decisions`, and can ask grounded questions via
`POST /api/planner/ecrs/{id}/assistant`. The inbox sorts active requests by
highest conflict severity, then by proposed effectivity. Review combines the
submitted ECR revision, the submitted Resource report, the stored analysis,
similar past ECR decisions with recorded outcomes, and a grounded planning
assistant. Assistant answers are built only from stored analysis/report data
(impact, forecast/projection, conflicts, scenarios) and return citations.

`POST /api/planner/extract-ecr` extracts draft ECR fields from engineering
change notices or supplier update text (deterministic, part-master-aware) for
human review before creating/submitting an ECR.

Planners enter review and record decisions. Every decision requires a reason.
Approvals also require an eligible scenario from the revision's analysis.
Conditional approval stores each condition separately. A planner cannot approve
their own ECR. Returning an ECR passes the reason to Change as requester
feedback. Decisions and audit records are committed with the status transition.

When a run exists, the brief uses its stored numbers. The optional local LLM
orders approved sentences without supplying their content. The app fills in
numbers and verifies them against the stored run before saving the brief and
check result. A deterministic template is used if the local endpoint is missing,
unavailable, or returns invalid content. The LLM endpoint must be localhost or
a private IP address configured through `OPENAI_BASE_URL`.
