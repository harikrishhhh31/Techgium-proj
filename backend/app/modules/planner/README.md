# Planner inbox and decisions

All three application roles can read `/api/planner/inbox`,
`/api/planner/ecrs/{id}/review`, and `/api/planner/decisions`. The inbox sorts
active requests by highest conflict severity, then by proposed effectivity.
Review combines the submitted ECR revision, the submitted Resource report, and
the stored analysis.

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
