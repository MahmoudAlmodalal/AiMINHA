# Phase 02 architecture decision records

ADRs are **DOCUMENTED WORKING DESIGN / ASSUMPTION**, reconciled to the supplied PRD/Phase01/UD-001/002; runtime/platform/security/legal validation and release signoff remain independent gates. Sources A/D/P/U02 are defined in `../architecture/system-overview.md`. Decisions guide bounded documented flows; no FR or implementation approval is invented.

| ADR | Decision |
|---|---|
| [0001](0001-session-cookies-and-csrf.md) | Django-owned same-origin session, secure cookie and CSRF |
| [0002](0002-typed-api-and-versioning.md) | OpenAPI 3.1 REST v1, generated types later, stable errors/idempotency |
| [0003](0003-postgres-jobs-and-reconciliation.md) | Durable PostgreSQL jobs, independent worker, fencing/reconciliation |
| [0004](0004-private-storage-and-ownership.md) | Quarantine, scan, immutable version acceptance, object-scoped capabilities |
| [0005](0005-deployment-separation.md) | Separate frontend/API/worker; hosting eligibility gate |
| [0006](0006-feature-flags-and-cost-gates.md) | Deny-first server flags plus explicit approval and budget policy |
| [0007](0007-observability-and-audit.md) | Redacted metadata telemetry and atomic append-only audit |
| [0008](0008-configurable-recovery-period.md) | Admin-configurable calendar recovery, immutable per-request deadline and prospective audited policy changes |

## Phase 05 bootstrap decision

[0009 — implemented runtime schema](0009-bootstrap-runtime-contract.md) records the owner-confirmed runtime subset and architecture compatibility checks. Prior architecture decisions remain design guidance; this phase implements only the bootstrap surface.

## Phase06 identity and privacy decision

[0010 — identity/privacy boundaries](0010-identity-privacy-boundaries.md) records
the implemented local auth/consent/ownership/lifecycle slice, current UTC boundary
instruction, retained Admin duration control and explicit external/integration gates.

## Phase07 catalog publication decision

[0011 — permission-bound catalog publication](0011-catalog-publication.md) records
manual-first immutable candidates, independently evidenced source permissions,
exact-version human approval, current-permission public reads and explicit
search/deadline limits. No live source adapter or real-source approval is inferred.

## Phase08 eligibility decision

[0012 — evidence-bound deterministic eligibility](0012-evidence-bound-eligibility.md)
records immutable student-confirmed profile facts, exact-version human-reviewed
rules, mandatory-failure precedence, unknown-safe comparisons and the initial
coverage-gated deterministic fit formula. Credential authenticity, grading
equivalence, quality calibration and performance certification remain separate.

## Phase09 credit accounting decision

[0013 — guarded credits and reconciliation](0013-credits-and-reconciliation.md)
records once-only adult activation grants, immutable prospective policies,
Asia/Hebron spend/admission days, atomic synthetic output accounting and retained
uncertain holds. Real execution/price authorization, provider/domain validation,
manual adjustments, final erasure and production-scale scan performance remain
separately gated.

## Phase10 AI gateway decision

[0014 — classified gateway and budget stop](0014-ai-gateway-and-budget-stop.md)
records the LOCAL synthetic mock, exact classification/approval metadata,
canonical logical admissions, conservative physical quotas, fenced intents,
bounded retries/circuits and validated saved-result accounting. All real provider
transports and private processing remain disabled pending independent consent,
processor, free-capacity, transport, quality and release evidence.

## Phase11 private files and documents decision

[0015 — scanned private bytes and immutable document artifacts](0015-private-file-and-document-boundaries.md)
records actual scanner admission, backend-authorized private reads, immutable
document history/approval, recoverable free exports and a distinctly local
synthetic document/accounting proof. Production storage and private AI remain gated.

## Phase12 application history and deadline inbox decision

[0016 — application evidence and confirmed-deadline inbox](0016-application-evidence-and-deadline-inbox.md)
records explicit student-reported transitions, source-pinned history, exact submitted
artifacts, separate legal-review requests and official-status evidence, plus a
recoverable in-app reminder inbox. Ambiguous/unverified deadlines stay unavailable.

## Phase13 support and SLA decision

[0017 — support SLA and AI triage](0017-support-sla-and-ai-triage.md)
records the owned six-state ticket aggregate with an append-only event log,
business-hours first-response measurement on an administrator working calendar,
assigned-agent-only ticket attachment access, deterministic local triage with
mandatory human handoff and a bounded free AI allowance that never moves credits.
Provider-backed triage, staffing evidence and release approval remain separate.

## Reviewed remediation decision

[0018 — identity, collection, budget and support repairs](0018-review-remediation.md)
records the trusted ingress, document intent boundary, shared logical usage and
immutable SLA-cycle calendar/evidence decisions for the approved follow-up scope.

## Phase14 Chrome extension decision

[0019 — Chrome MV3 review-only assisted autofill architecture](0019-chrome-extension-mv3-review-before-fill.md)
records the desktop companion architecture in `apps/extension`, PKCE S256 web pairing,
in-memory session tokens, server-governed permitted portal registry, review-before-fill UI,
secondary sensitive confirmation, manual copy tray, sanitized diagnostics, and synthetic fixture testing.
