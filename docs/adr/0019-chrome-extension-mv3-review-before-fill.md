# ADR0019 — Chrome MV3 review-only assisted autofill architecture

Status: accepted for local implementation, 2026-11-15.

Authority: PRD §26, FR-059–068, AC-020–022, OQ-015, and [Phase 14 prompt](../../prompts/14-chrome-extension-review-only.md).

## Context

Students applying for scholarships frequently copy and paste profile data and essay responses into diverse external third-party scholarship portals. The application requires an optional desktop companion tool to assist students while upholding strict privacy, security, and non-automation invariants:
1. No passwords, OTP codes, security questions, or payment fields may ever be read, stored, transmitted, or autofilled.
2. The extension must never click or trigger a form's "Submit" action or bypass logins/CAPTCHAs.
3. Ambient web cookies and student session credentials must not be exposed to external page scripts, content scripts, or extension background workers.
4. Access must be limited to explicitly permitted portals, distinguishing tested portals from best-effort portals.

## Decision

We implement the Chrome Manifest V3 (MV3) extension in `apps/extension` using Vanilla TypeScript bundled with Vite/rollup into `apps/extension/dist`, consuming shared types from `packages/contracts`.

1. **Backend Modular Architecture (`apps/api/extension`)**:
   - A dedicated, self-contained Django application `apps/api/extension` owns the `PermittedPortal` registry, `ExtensionPairing` session lifecycle, data release serializers, and diagnostics intake.
   - It enforces owner boundaries, short code lifetimes, PKCE validation, and G-EXT portal status checks without coupling to the private file library or credit settlement.

2. **Authentication & Pairing via PKCE S256**:
   - The extension popup initiates pairing by generating a cryptographic PKCE verifier and S256 code challenge, opening web route R31 (`apps/web/src/app/[locale]/extension/connect?code_challenge=...&portal_id=...&application_id=...`).
   - The authenticated website session prompts the student to review requested scopes. Upon student approval, the backend issues an opaque, single-use, 60-second authorization code bound to the user session, portal ID, and challenge.
   - The approval web page communicates the code back to the extension window via `window.postMessage` with an accessible manual copy fallback.
   - The extension service worker exchanges the code and PKCE verifier with `POST /api/v1/extension/token` for a scoped, 5-minute bearer token held strictly in ephemeral memory (`chrome.storage.session`). No refresh token is issued; expiration requires re-pairing.

3. **Permitted Portal Registry & G-EXT Gate**:
   - The extension only activates on domains listed in the backend Permitted Portal Registry. Three pilot scholarship portals (modeled as synthetic HTML fixtures for Chevening, DAAD, and Fulbright) serve as the primary tested baseline.
   - Tested portals utilize verified selector mappings aiming for >=90% field coverage. Permitted but unverified portals execute in a clearly labeled "Best Effort" mode. Non-allowlisted domains are unconditionally blocked.

4. **Review-Before-Fill UI, Secondary Sensitive Confirmation & Sensitive Field Shield**:
   - The extension popup acts as the review surface (R32). It communicates with the content script via isolated message passing.
   - The content script inspects form inputs for semantic names, labels, and autocomplete attributes. Any input matching sensitive types (`password`, `hidden` with security tokens) or patterns (`otp`, `cvc`, `pin`, `captcha`, `submit`) is excluded and shielded from data extraction or insertion.
   - Confirmed profile data and selected application facts retrieved via `GET /api/v1/extension/confirmed-data` are rendered in the popup for inspection.
   - Sensitive personal fields (e.g., passport/national ID, detailed birth/financial background) require an explicit secondary toggle confirmation in the popup before mapping or insertion.
   - Insertion is initiated solely by student action per field; values are dispatched via DOM input events (`Event('input', { bubbles: true })`). The extension code contains no selector or dispatch for submit buttons.

5. **Manual Copy Tray & Sanitized Diagnostics**:
   - When automatic field matching fails or custom form elements resist DOM events, the popup provides a Manual Copy Tray allowing one-click copying of confirmed values.
   - Extension error events report to `POST /api/v1/extension/diagnostics` sending only sanitized metadata (portal ID, error category, matched/unmatched field counts), strictly excluding field values, student inputs, page secrets, or DOM snapshots.

6. **Automated Verification Harness**:
   - Playwright E2E tests launch Chromium with the unpacked extension loaded, running against local synthetic HTML fixtures (Chevening, DAAD, Fulbright) and an adversarial Malicious Trap Fixture to guarantee >=90% supported field fill, zero password/OTP capture, and zero programmatic form submissions.

## Consequences

- Content scripts remain completely unprivileged and cannot make network requests or read raw session cookies.
- Page scripts cannot access the student's MinhaAI token or library.
- Form submissions remain entirely the student's manual responsibility on the third-party website.
- Diagnostics collect only sanitized portal identifiers, field counts, and mapping categories, with zero personal data or page secrets.
