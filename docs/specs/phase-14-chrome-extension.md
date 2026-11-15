# Phase 14 — Chrome Extension (Review-Only Assisted Autofill) Specification

## Authority and Boundaries

This specification derives from `prompts/14-chrome-extension-review-only.md`, PRD §26, FR-059–068, AC-020–022, OQ-015, and [ADR 0019](../adr/0019-chrome-extension-mv3-review-before-fill.md).

| Boundary | Source Trace / Rule |
|---|---|
| Review-before-fill only; no automated form submission | FR-060, FR-064, FR-065; AC-020–022; ADR 0019 |
| Sensitive field shield: zero OTP, password, card, or captcha access | FR-059, FR-063, FR-065; AGENTS.md invariant |
| Single-use PKCE S256 pairing without credential sharing or ambient cookies | Identity contracts; FR-059; ADR 0019 |
| Permitted Portal Registry and G-EXT verification gate | FR-061; OQ-015; missing-inputs.md G-EXT |
| Sanitized diagnostics with zero user data or page secrets | FR-068; ADR 0019 |
| Fallback manual copy tray for missing or custom fields | FR-066; ADR 0019 |

## Agreed Architecture & Technical Stack

- **Packaging**: Manifest V3 (MV3) extension in `apps/extension`, built via Vite/rollup into `apps/extension/dist` with Vanilla TypeScript.
- **Backend Service**: Dedicated Django app `apps/api/extension` exposing:
  - `POST /api/v1/extension/pairings` (Initiate pairing / issue challenge)
  - `POST /api/v1/extension/pairings/approve` (Approve pairing from web session R31)
  - `POST /api/v1/extension/token` (PKCE exchange for 5-minute scoped token)
  - `GET /api/v1/extension/portals` (Permitted portal list and tested selector rules)
  - `GET /api/v1/extension/confirmed-data` (Retrieve confirmed profile and application answers)
  - `POST /api/v1/extension/diagnostics` (Submit sanitized telemetry)
- **Web Pairing Route R31**: Next.js route `apps/web/src/app/[locale]/extension/connect` displaying requested portal and scopes with student approval button, posting authorization code via `window.postMessage` and manual copy fallback.
- **Client Storage**: Memory-only token persistence using `chrome.storage.session`. No refresh tokens.

## Permitted Portal Matrix & Fixtures

1. **Chevening Scholarship Portal** (`chevening.local` synthetic fixture): Tested portal baseline (Personal details, education history, work experience, essay fields).
2. **DAAD Portal** (`daad.local` synthetic fixture): Tested portal baseline (Applicant data, study course, language skills, statement of purpose).
3. **Fulbright Portal** (`fulbright.local` synthetic fixture): Tested portal baseline (Biographical info, academic degree, proposed study, study objectives).
4. **Malicious / Trap Portal** (`trap.local` synthetic fixture): Hostile fixture containing password inputs, hidden OTP fields, fake submit buttons, and mutation observers to verify that the extension refuses to collect secrets or trigger submissions.

## Data Release Contract (`GET /api/v1/extension/confirmed-data`)

- **Standard Profile Facts**: Full Name, Email, Phone, Birth Date, Nationality, Country of Residence, Highest Degree, Field of Study, GPA/Grade.
- **Linked Application Facts**: Target Scholarship Name, Academic Program, Saved Essays/Answers for that specific scholarship.
- **Sensitive Fields (Requires Secondary Confirmation Toggle)**: Passport Number, National ID, Financial Support details.

## Verification & Testing Harness

- **Playwright E2E**: Automated browser tests with Chromium loading `apps/extension/dist`, navigating to local synthetic fixtures, verifying:
  - Authorization code exchange via PKCE.
  - Accurate field detection and mapping (>=90% target).
  - Explicit user click required for insertion; input events dispatched.
  - Total absence of click or trigger on Submit buttons.
  - Zero extraction or filling of password, OTP, or payment inputs.
  - Fallback to Manual Copy Tray on unknown or custom elements.
