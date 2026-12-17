# Deterministic impact analysis

Submission creates a durable event visible at `GET /api/analysis/pending-submissions`.
After Resource marks a revision ready, call
`POST /api/analysis/ecrs/{id}/revisions/{revision}/runs`. Calculation happens in
this separate request. Each completed run stores the input snapshot, its SHA-256
identifier, the revision, date, seed, and horizon. Repeating the same run inputs
returns the existing result. Analysis never calls an LLM.

The horizon is 26–52 weeks. The calculation nets inventory, scheduled receipts,
and demand by date and shows week-end balances. It uses direct demand when
available and derives component demand from BOM ancestors otherwise. Missing
future demand weeks can be projected from the preceding 12 weeks of observed
demand. Old-part demand moves to the replacement on the proposed effective date.
Open overdue receipts are modeled at the start of the horizon.

Exposure values use available uploaded prices. Missing prices yield unknown
values for the affected quantities. Shortage probability is the fraction of
64 seeded trials with a new-part shortage, using observed demand variation. With
no variation data, the result reflects the single deterministic projection.
Scenario scores use the agreed five weights. Feasibility and implementation
scores are rule-based, and scenario action costs stay unknown when inputs are
unavailable.
