# Fix reviewed identity, document, AI-budget, and support-SLA defects

## Problem Statement

The project review identified 20 findings affecting availability, authentication privacy, account deletion, document discovery and creation, shared AI budgets, and support-ticket behavior. Students can lose access to earlier records, see incorrect allowance information, or receive misleading ticket controls. Support administrators can bypass closure rules or produce inaccurate SLA evidence. Concurrent frontend changes need to pass build, type and lint checks.

## Solution

Repair the reviewed behaviors across the existing modules, preserve privacy and accounting boundaries, and add automated regressions at existing integration boundaries. Revalidate findings against ongoing work and preserve regression coverage for fixes already present.

## User Stories

1. As a developer, I want the frontend to build and type-check, so that the application can run and its changes can be reviewed.
2. As a visitor, I want other visitors' login attempts to leave my access available, so that shared infrastructure does not cause a site-wide lockout.
3. As a visitor, I want public catalog limits to distinguish actual client addresses, so that unrelated traffic does not block my browsing.
4. As an operator, I want forged forwarding headers ignored, so that clients cannot bypass abuse controls.
5. As an account holder, I want failed authentication to conceal whether my email is registered, so that my account membership remains private.
6. As a verified adult student, I want to renew an expired deletion-impact review, so that I can delete my account without reloading the page.
7. As a student, I want changed deletion terms displayed before confirmation, so that I approve the current policy.
8. As a student, I want every retained file discoverable, so that older or purged records cannot hide files I can still use.
9. As a student, I want every saved document discoverable, so that creating more than 100 documents does not make earlier work inaccessible.
10. As a student, I want a new document to receive its own identity even when its contents match another document, so that intentional copies remain separate.
11. As a student, I want uncertain retries to retain their operation identity, so that connection failures do not create duplicate documents.
12. As a student, I want a new document's text preserved, so that an earlier document's later edits cannot replace my draft.
13. As a student, I want global AI allowance information to include support usage, so that displayed availability matches admission decisions.
14. As an operator, I want lowered global limits enforced before dispatch, so that previously admitted work cannot bypass a current hard stop.
15. As a student, I want support usage kept separate from financial credit entries, so that support does not reserve or debit credits.
16. As a student, I want resolved tickets to retain their quiet period, so that an administrator cannot immediately remove my opportunity to object.
17. As a student, I want confirming a resolution to leave the ticket resolved, so that confirmation does not prematurely close it.
18. As a student, I want a negative response to an administrator's advice to return the ticket to the administrator, so that my reply is acted upon.
19. As a support administrator, I want my own follow-up message to preserve a genuine waiting-for-student state, so that queue ownership stays accurate.
20. As a student, I want receipt acknowledgements excluded from first-response completion, so that the SLA represents meaningful human help.
21. As a support administrator, I want an actionable answer with a polite acknowledgement prefix to count as substantive, so that valid responses are measured correctly.
22. As a student, I want unanswered human requests to remain measurable after resolution or closure, so that a state change cannot conceal a missed response.
23. As an operator, I want each SLA warning, breach, and first-response event recorded once per cycle, so that history and reporting remain trustworthy.
24. As an operator, I want an existing breach timestamp preserved after a late reply, so that the original evidence is not overwritten.
25. As an operator, I want completed cycles measured using their original calendars, so that reopening or policy changes cannot rewrite historical performance.
26. As an operator, I want unrecoverable historical measurements identified as unknown, so that reports do not present guessed values as facts.
27. As a student, I want my existing objection period preserved after a policy change, so that a prospective policy cannot shorten an established commitment.
28. As an operator, I want every eligible warning considered by repeated bounded sweeps, so that mixed-priority workloads do not delay warnings behind ineligible tickets.
29. As a student, I want SLA arithmetic to represent the same duration for equivalent timestamps, so that timezone representation does not change my deadline.
30. As an operator, I want exact working-time calculations across DST transitions, so that configured staffed windows produce consistent deadlines.
31. As a student, I want to navigate beyond the first 20 support tickets, so that older unresolved cases remain accessible.
32. As a student, I want resolution messages to distinguish resolved from closed, so that I understand my ticket's actual state.
33. As a student, I want an explicit objection action during the resolved quiet period, so that I do not have to discover an unrelated human-request button.
34. As an Arabic- or English-speaking student, I want these corrected flows to work in both locales, so that language does not change functionality.

## Implementation Decisions

- Preserve ongoing UI work, configure the existing web-root alias consistently, and resolve frontend build/type/lint failures.
- Centralize trusted-client address resolution at ingress. Trust forwarded metadata only from configured proxy peers; validate the chain from its trusted side and record the real connecting client. Direct clients cannot gain trust through supplied headers. Preserve per-address and per-identity limits.
- Equalize expensive password work for existing and unknown credential failures while preserving the public error.
- Add explicit deletion-impact refresh. Expiry or policy mismatch refreshes and displays current impact, clears confirmation, and requires renewed confirmation. Preserve reauthentication.
- Add bounded owner-scoped cursor pagination to existing file/document collections, preserving items and next_cursor and allowing up to 100 items per page. Make library and attachment selectors traverse results; attachment choices remain accepted and owned. Retained purged metadata must not hide accepted files.
- Scope idempotency keys to user intent: retain on uncertain outcomes, retire on known success, and create fresh identity for a new manual document.
- Share one calculation of credit-backed plus support AI logical admissions across wallet, admissions and dispatch stops for the applicable Asia/Hebron day. Preserve financial conservation, captured prices, operation identity, lock order, older-day rules and existing reconciliation semantics. Remain local/synthetic only.
- Only the bounded worker closes resolved tickets after their bound quiet period. Use the retained lifecycle policy consistently for objection and closure; new policy changes affect future cycles. Separate student-reply transitions from feedback classification; agent follow-ups do not impersonate a student reply.
- Add server-derived objection_available, objection_until and reopen_available ticket fields. Expose the dedicated objection action and support-list pagination in both locales; confirmation says resolved.
- Use deterministic server-side acknowledgement-only classification in Arabic/English, including normalized variants and mixed acknowledgement/actionable messages. No caller-provided substance flag or character-count shortcut.
- Complete and emit the first-response event only once. Record breach markers/events atomically once per cycle and preserve prior breach timestamps.
- Bind new cycles to immutable calendar policies, calculate historical durations from that binding, and backfill only where retained evidence proves it. Preserve unknown legacy bindings/nullable measurements and count unmeasurable completed cycles. Do not rewrite append-only evidence.
- Sweep unanswered cycles independently of current ticket state or later cycles. Freeze warning deadlines, select genuinely eligible warning/breach work, process bounded ordered batches, and recheck under a consistent ticket-then-cycle lock order.
- Resolve existing local staffed-window boundaries, then perform interval arithmetic in UTC with exact seconds. Localize only for display.
- Regenerate runtime schemas/clients for pagination, lifecycle eligibility and cycle measurement changes. Preserve ownership, verified-adult, CSRF, assignment/MFA and audited explicit-share boundaries.
- Preserve sourced defaults: Sun-Thu 09:00-17:00 Asia/Hebron; experimental 4/8/24/48 business-hour targets; 7/14/7-day lifecycle windows.

## Testing Decisions

- Test observable behavior through existing HTTP/PostgreSQL integration seams and fixtures; prefer existing application history, private-file authorization, credit concurrency, notification worker and support review patterns.
- Add automated browser regressions through the real Next.js origin for deletion renewal, document creation/retry, library traversal, support pagination/objection/resolution messaging in Arabic and English.
- Test actual proxy ingress with clients using distinct network source addresses, including spoofed forwarding headers and genuinely shared-address limits.
- Verify equivalent production-hasher work without flaky elapsed-time thresholds or private-helper structure assertions.
- Cover over 100 file/document records including tombstones, over 20 tickets, complete traversal and cross-owner denial.
- Use the existing synthetic gateway entry point for lowered-cap dispatch tests; introduce no public execution route or real provider call. Assert combined projections and financial conservation.
- Cover lifecycle transitions, acknowledgement-only/mixed replies, unresolved human requests after resolution, late replies after worker breaches, repeated/concurrent sweeps, calendar changes/reopening, objection policy changes and mixed-priority backlogs.
- Keep pure exact calendar tests for timezone representation invariance, add/elapsed round trips, seconds, weekends, holidays, and both DST transitions.
- Use isolated PostgreSQL databases and coordinate full-suite runs on shared infrastructure. Run backend/client, contract/migration, lint/type/build and browser checks; report exact results and skipped scanner checks truthfully.

## Out of Scope

Real AI or private-processing approvals; paid resources, payment or credit purchases; changes to experimental targets or privacy/financial invariants; replacing ongoing UI design; unrelated refactoring; Phase14-17 features or full administrator console; production provisioning; invented historical evidence; deleting append-only records; claims of production readiness; commits, pushes, merges or deployments.

## Further Notes

- Owner explicitly approved implementation of this cross-project remediation plan and automated browser verification.
- Review baseline: f45ae38; implementation revalidation starts at 6a8ad79 plus existing uncommitted frontend work.
- Prior 46 support tests and 8 client tests passed, but the previous full backend run was incomplete and does not certify these repairs.
- Related: #1 (Phase13 specification), #5 (shared allowance), #10 (objections), #13 (first response), #14 (calendar arithmetic), #18 (cycle history), #21 (truthful validation).
- Authority: the approved remediation conversation; existing PRD and decision OQ-007/008/009/010/016/022; ADR0001/0010/0013/0014/0015/0017. No source decisions or future phase gates are waived.
