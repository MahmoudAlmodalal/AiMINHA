# ADR0018 — Reviewed identity, collection, budget and support repairs

Status: accepted for local implementation, 2026-10-21.

Authority: the owner's approved [remediation specification](../specs/review-remediation.md)
and [issue #22](https://github.com/MahmoudAlmodalal/AiMINHA/issues/22), overlapping
Phase13 issues #1/#5/#10/#13/#14/#18/#21. This is corrective work across existing phases;
it does not start Phases14–17 or approve release infrastructure.

The web ingress derives a client address from its socket. Forwarded chains are
used only behind explicitly configured trusted upstream peers and traversed from
the trusted end. It overwrites client assertions and signs the address plus a
timestamp using a shared server secret. Django accepts a valid proof no older
than 30 seconds only from configured ingress CIDRs; direct forwarding headers have
no authority. Local setup generates the shared secret. Nonlocal peer lists are
empty by default. This engineering choice preserves the existing address and
identity limits without treating every Next visitor as the proxy itself.

Owned files and documents use strict optional UUID cursors and pages of 1–100,
ordered by immutable identity. Queries remain owner-scoped before pagination;
purged metadata remains evidence and cannot hide the following accepted files.
The document library and support attachment choices traverse all pages. Document
keys represent one intent: uncertain retries retain a key, confirmed success
retires it, and explicit New manual document starts another intent. Successful
document writes supply the editor's identity/content directly; subsequent reads
cannot turn a successful creation into a second creation.

Credits and support admissions, wallet projections and physical gateway attempts
share the same Hebron-day logical-usage sum. Credit-backed admissions keep their
financial counter and captured price, while support keeps its separate usage
counter. Existing account/policy/global-counter lock order and ledger semantics
remain intact. Synthetic dispatch rechecks current hard stops without creating a
new logical admission or invoking an adapter after refusal.

Resolution keeps its bound quiet period. Only the bounded worker closes it;
confirmation stays RESOLVED and objections/reopening use server-derived
eligibility. Negative-feedback classification cannot suppress the student-reply
transition, and an agent's follow-up cannot impersonate that transition.
Receipt classification consumes complete normalized English/Arabic receipt
clauses, permitting an otherwise substantive answer after a polite prefix.

Each new SLA cycle binds its immutable calendar, target, due time and warning
deadline. The migration binds only cycles that exactly match the retained ticket
projection; other historical bindings remain unknown. Unknown elapsed values
are null and completed unknown durations are counted separately in metrics.
Existing event history is not rewritten. SQL guards protect immutable bindings
and already recorded response/warning/breach evidence.

Workers select eligible unanswered cycles independently of ticket state/current
cycle, in deadline order with bounded batches. Ticket-then-cycle locks serialize
workers and replies; evidence and events commit together and recorded breaches
are preserved after late replies. Calendar windows retain local ZoneInfo boundary
resolution and then use UTC for arithmetic. A spring gap that consumes the whole
resolved interval contributes no staffed time. Seconds, including fractional
warning thresholds, are retained until display rounding. This boundary resolution
is an engineering interpretation, not a change to the sourced staffing defaults.

Default-deny permissions, verified adult/CSRF/MFA/assignment checks, explicit
attachment sharing, audits, the Sun–Thu 09–17 Asia/Hebron calendar, experimental
4/8/24/48-hour targets and 7/14/7-day lifecycle defaults remain in force. Real
providers, scanner operations, legal approvals, staffing, load/durability and
production infrastructure retain their external gates. Exact local evidence and
limitations are recorded in the [report](../../tasks/phase-reports/13-review-remediation.md).
