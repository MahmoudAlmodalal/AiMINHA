# Review remediation — identity, documents, shared budgets and support

Date: 2026-10-21. Specification: [approved scope](../../docs/specs/review-remediation.md).
Outcome: local remediation validated and integrated into the shared working directory.
Published follow-up: [issue #22](https://github.com/MahmoudAlmodalal/AiMINHA/issues/22),
label `ready-for-agent`; it links Phase13 and overlapping issues #1/#5/#10/#13/#14/#18/#21.
Decisions: [ADR0018](../../docs/adr/0018-review-remediation.md).

The review baseline was f45ae38. Implementation was isolated at 6a8ad79 with the
concurrent frontend work preserved. Revalidation found that the alias setup,
shared admission accounting, administrator authorization/replay checks and
student confirmation behavior had already received overlapping work. Those
repairs were retained and exercised; they were not accepted from earlier test
counts. No commit, push, merge, deployment or real AI transport is part of this work.

| Reviewed finding | Repair and regression evidence |
| --- | --- |
| 1. Frontend build/type failures | Preserved ongoing UI and alias work; production build, TypeScript and lint checked. |
| 2. Proxy-wide login lockout | Socket-derived, authenticated client address; real Next requests from distinct network sources preserve independent address limits. |
| 3. Unequal failed-login hashing | One expensive failed-credential hash for either membership case; production PBKDF2 work observed without elapsed-time assertions. |
| 4. Expired deletion review traps UI | Explicit refresh and automatic refresh after mismatch/expiry; confirmation cleared and new policy displayed before resubmission in both locales. |
| 5. Files/documents hidden beyond 100 | Owner-scoped stable cursor pages, strict 1–100 bounds, real continuation cursors; 103 documents and 101 purged records preceding a retained file traversed. |
| 6. Completed document key reused | Fresh intent after success/New manual document; uncertain retries retain keys; intentional copies preserve draft text after earlier edits. Successful writes populate the editor without fragile follow-up reads. |
| 7. Wallet omits support AI | One combined logical usage projection; credit balance/reservation/debit invariants asserted. |
| 8. Lowered dispatch cap ignores support | Existing internal synthetic gateway refuses dispatch after combined usage exceeds the new cap; zero adapter calls and no extra admission/debit. |
| 9. Immediate administrator closure | Rejected; only the bounded worker closes after the bound quiet period. |
| 10. Incorrect reply ownership | Negative student reply returns waiting ticket to administrator; agent follow-up preserves genuine waiting-for-student state. |
| 11. Receipt/substantive classification | Normalized receipts do not finish SLA; an English/Arabic polite prefix plus actionable advice does. Longer receipt clauses precede generic matches. |
| 12. Unanswered requests hidden by state/reopen | Cycle-based processing includes resolved, closed and earlier unanswered cycles. |
| 13. Repeated/overwritten SLA evidence | Once-set markers and first-response completion under locks; late replies preserve existing breach time; competing workers/reply tested. |
| 14. Historical calendar changes | Immutable per-cycle policy; conservative upgrade test, nullable unknown measurement and aggregate unknown-completed count. |
| 15. Policy change shortens objections | Bound lifecycle policy determines eligibility and closure; prospective shorter policy cannot remove an established objection period. |
| 16. Warning batch starvation | Actual warning-deadline eligibility before batching; 205 eligible cycles advance across bounded sweeps despite 205 earlier ineligible deadlines. |
| 17. Timezone/DST arithmetic | Absolute UTC intervals, both transition directions, representation invariance, add/measure round trips, fractional boundaries and gap-consumed windows. |
| 18. First 20 support tickets only | Page controls reach older open/closed cases through existing contract in both locales. |
| 19. False closed confirmation | Success states RESOLVED and explains the objection period in Arabic/English. |
| 20. Missing objection control | Server-derived objection/reopen availability and deadline drive dedicated controls; server remains authoritative. |

Changed boundaries: core ingress/pagination; identity/public catalog throttling;
document reads/editor; credit wallet/admission and gateway dispatch; support
calendar/models/migration/services/serializers; generated contracts; web setup,
runtime and corrected bilingual flows; HTTP/client/browser tests and docs.

## Verification

Tests run on owned PostgreSQL 16.15 on loopback 55433. The dedicated RAM-backed
container disabled fsync/synchronous_commit/full_page_writes to avoid shared disk
contention. Transaction/concurrency checks are meaningful; crash durability was
not measured. Browser runs create/drop their own `test_minha_browser_*` databases.
Full pytest runs were serialized on the owned test database.

- `make check`: exit 0 before final review refinements, 839 passed / 5 skipped backend
  tests in 216.30s, 14 client tests, Ruff lint/format, mypy, TypeScript, runtime/client
  contract drift, migration drift/applied state, secret scan and Django checks.
- `npm run test:browser`: exit 0, production build plus 7 passed real-origin checks in 51.5s,
  including both locales, lost creation responses and unavailable follow-up
  reads, policy/expiry refresh and actual distinct socket clients.
- Final `make check`: exit 0 after all review fixes, **842 passed / 5 skipped**
  backend tests in 354.73s and **14 passed** client tests. All normal lint, format,
  type, contract, migration, secret and Django gates passed.
- `npm run build && make smoke smoke-identity smoke-support`: exit 0. The ordinary
  production rewrite, real HTTP identity/privacy and support flows passed.
- Integrated checkout: `npm ci --ignore-scripts --no-audit --no-fund` and
  `make lint typecheck contracts-check build secrets` exited 0. The extended
  secret guard also checks the new ingress secret against proposed files and
  browser output. `make migrate migrations-check` applied support0004 to the
  existing local development database and exited 0 without migration drift.
- Integration compared every remediation path against its reviewed tree; no
  unresolved conflict remained. Concurrent UI and roadmap/report work was kept.
- `npm audit --omit=dev --json`: exit 0, zero reported production vulnerabilities.
  Installation reported five high development-dependency advisories; dependency
  upgrades were outside the reviewed behavior fixes.

Initial failures were corrected rather than counted as acceptance: a combined
counter fixture reused an existing row; a new SQL guard needed CASE parentheses;
policy fixtures needed their existing If-Match precondition; a worker fixture
needed to advance time instead of rewriting only the ticket projection; browser
selectors initially expected full IDs that the design does not render. Independent
review then found a longer receipt-clause match and document identity loss after
successful writes; regressions were added and fixes validated.

Five existing actual-ClamAV opt-in tests remain skipped. No live scanner,
Google/SMTP/MFA service, real provider/private AI, paid resource, load, production
durability, legal retention/erasure or release-readiness claim follows from these
synthetic checks. Unknown historical bindings remain unknown; no missing history
was invented or append-only event rewritten.

Separate existing finding outside the approved document-library/support selector
scope: application [artifact options](../../apps/api/applications/services.py:652)
still truncate approved versions and accepted files at 100. An application
attachment selector may therefore need a follow-up pagination change even though
the owned libraries and support selector now traverse their entire collections.

Spec review found the receipt-clause and successful-write identity issues above;
both were fixed with regressions. Standards reviewer feedback also identified the
DST-gap window and same document edge case, but its final pass ended at its
service quota. Its partial feedback was used; a separate completed standards
certification is not claimed.
