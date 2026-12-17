# Engineering change requests

The Change API is mounted at `/api/change-control/ecrs`. A change manager creates
and edits their own draft. The requester field is the display name on the
document. Ownership is recorded separately using the authenticated subject.

```mermaid
flowchart TD
    D[Draft] -->|Requester submits| S[Submitted]
    S --> U[Under review]
    U --> A[Approved]
    U --> C[Approved with conditions]
    U --> H[Held]
    U --> R[Returned]
    U --> X[Rejected]
    H --> U
    R -->|Requester can edit and resubmit| S
```

Submission validates the required fields, part master, and applicable date rules
again. Blackouts return a warning. A new submission saves an immutable snapshot
of the ECR fields and publishes a durable submission record for Analysis.
`GET /{id}/revisions` and `GET /{id}/feedback` show history. `GET /{id}/review`
shows the impact summary and Planner decision for the current revision.

Planners enter or resume review through Planner's review route. Review outcomes
go through Planner's decision API so the reason, scenario, conditions, and
self-approval rules are enforced. Create, edit, and transitions share the
transaction with their append-only Audit record.

The module owns `ecr`, `ecr_revision`, and `ecr_feedback`. New module routes are
independent of the legacy `/api/ecrs` demo data. No automatic conversion of legacy
records is performed at startup. Attachments are existing attachment references.
