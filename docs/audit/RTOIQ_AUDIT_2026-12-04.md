# RTOIQ production, security, legal and compliance audit

Date: 2026-12-04. Scope: the code in this repository. Method: reading the code, search of official sources.
**No automated test or build was executed for this audit** (the audit environment could not install npm packages). Every "test evidence" entry below says what exists or what was not run. Nothing here is legal advice.

## FINAL DECISION: READY AFTER CRITICAL FIXES

A small, free, hand-onboarded pilot (no 14-day trial, no billing) can start once blockers L1 to L6 are closed. A public launch that promises a 14-day trial cannot, because the trial is not built (F-01).

## 1. Codebase audit summary

Stack: React/Vite client, Express API (Vercel serverless or Docker), Postgres (Supabase) with row-level security, Firebase Auth and Firestore.

| Phase 1 area | Result |
|---|---|
| Frontend | Works; `src/App.tsx` is about 7,000 lines (maintainability, LOW) |
| Backend / APIs | Tenant-scoped; every store method takes `tenantId` (server/storePg.ts) |
| Database / migrations | 5 tables had no RLS (fixed, F-09) |
| Auth / authorization | Firebase tokens verified server-side; membership checked per request (server/tenantAuthz.ts) |
| Shopify | No OAuth; merchant pastes an Admin API token (F-03) |
| Webhooks | HMAC check, fail-closed when no secret, duplicate events ignored (unique `external_event_id`, storePg.ts:1313) |
| Risk logic | Explainable reasons, guards against shared-household false positives (riskEngine.ts:551-566) |
| Phone matching | Normalisation in importPipeline.ts:154 |
| Pincode intelligence | Rule based on the merchant's own history |
| WhatsApp | Not integrated; CSV queue only (F-08) |
| Prepaid conversion | Decision label only (checkoutRisk.ts:178); no automated outreach |
| Trial | Not implemented (F-01) |
| Subscriptions / payments | Razorpay + GST code present; disabled in open-access mode |
| Email | emailService.ts (alerts, billing notices) |
| Admin dashboard | None, only per-merchant roles (F-11) |
| Logging | Structured, redacted; Sentry hook |
| Rate limits | Auth, export, webhook limiters; per-plan quotas |
| Deployment | Vercel config; only one cron scheduled (F-02) |

Dead or duplicate code: not exhaustively checked.

## 2. Security findings (OWASP-oriented)

Controls confirmed by reading the code: constant-time secret comparison for cron and webhooks; SSRF protection with redirect blocking and size limits on outbound sync; AES-256-GCM for stored credentials and backups; no `dangerouslySetInnerHTML`, `eval` or `innerHTML` in app code; CSV-export formula guarding; body size limits; CORS allow-list; Firestore rules scoped by `ownerId == auth.uid`; in-memory data cleared when the signed-in user changes.
Not verified: SQL injection by exhaustive review (queries seen use parameters), CSRF (token auth in headers, no cookies seen), `npm audit` results, live behaviour.

## 3. Findings

Severity: CRITICAL = blocks the stated launch. Test evidence: "not executed" means no run was possible.

| ID | Sev | Where | Finding | Business impact | Recommended correction | Status | Test evidence |
|---|---|---|---|---|---|---|---|
| F-01 | CRITICAL | server/types.ts:10; supabase/migrations/202611200001_initial_saas_schema.sql:388 | `TRIALING` exists only as a status value. No code sets a trial start or end date, validates expiry on the server, sends reminders, or stops repeat trials. | The advertised 14-day trial would not work or would never end. | Decide the rules (below), then add trial fields, server-side check, reminder emails, abuse check (one trial per email/domain/GSTIN). | OPEN, needs your decision | none; not executed |
| F-02 | HIGH | vercel.json:76-82 | Only retention purge was scheduled. Webhooks are queued (app.ts handler returns `queued: true`) but the worker was never triggered on Vercel. Billing maintenance (grace expiry, downgrades, notices) was never scheduled or exposed. | Merchant orders from Shopify etc. would sit unprocessed. | Added `/api/cron/billing-maintenance`, a daily Vercel cron, and `.github/workflows/scheduled-jobs.yml` (5-minute worker call). | FIXED IN REPO; you must add GitHub secrets `APP_URL` and `CRON_SECRET` | 401 checks added in server/openAccess.test.ts; not executed |
| F-03 | HIGH (for App Store) / MEDIUM (pilot) | server/app.ts:1873-1881 | No Shopify OAuth, no `app/uninstalled` handling, no compliance webhooks (`customers/data_request`, `customers/redact`, `shop/redact`). Merchants paste a custom-app token. | Cannot list on the Shopify App Store; token handling relies on the merchant. | Pilot: keep manual install, document least-privilege scopes (`read_orders` only; customer fields only if needed). App Store: build OAuth plus the three compliance webhooks. | OPEN, decision | none |
| F-04 | HIGH | server/app.ts (no buyer-level route) | A merchant can delete the whole account but nothing exports or erases one buyer's records (by phone/email). | Cannot answer a buyer's access or erasure request passed on by a merchant, and cannot honour Shopify's customer-redact request. | Add owner-only export and erase endpoints keyed by normalised phone; until then, a written manual SOP. | OPEN | none |
| F-05 | HIGH | src/components/LegalComplianceModal.tsx:130; docs/DATA_RETENTION.md:1 | Processor/fiduciary roles are stated, but I found no DPA, sub-processor list, grievance contact or breach-notification procedure for merchants. Policies are marked "REQUIRES LEGAL REVIEW". | You hold merchants' buyer data (names, phones, addresses); merchants will expect a DPA. | Indian privacy lawyer to draft Privacy Policy, Terms, DPA, sub-processor list; publish a grievance contact. | OPEN, needs lawyer | n/a |
| F-06 | MEDIUM | vercel.json (no region); Supabase, Firebase regions unknown | Data location not fixed or documented. | Cross-border transfer disclosure and lawyer review. | Choose Mumbai regions where available; list all providers as sub-processors. | OPEN | n/a |
| F-07 | MEDIUM | src/components/AccountAuthModal.tsx:77, :614 | Sign-up allows a 6-character password. | Weak accounts. | Set a Firebase Auth password policy (Console, Authentication, Settings) of at least 8-10 characters; I did not change the input because `minLength` also affects sign-in. | OPEN, console setting | n/a |
| F-08 | MEDIUM | src/App.tsx:5143, 5355; server/checkoutRisk.ts:178 | WhatsApp is not integrated. The app exports a confirmation list as CSV and labels orders `VERIFY_WHATSAPP`. No opt-in record, templates, or STOP handling. | No spam risk today because nothing is sent. Merchants may send manually without consent records. | For the pilot keep it manual and add a short consent reminder. If you automate later, use only the official WhatsApp Business Platform (opt-in required, approved templates). | OPEN | none |
| F-09 | MEDIUM | supabase/migrations/ | 5 tables lacked RLS (billing_checkout_sessions, invoice_sequences, rate_limit_buckets, stream_tickets, plans). | Readable through Supabase's public API. | Migration 202611290003_security_hardening.sql. | FIXED IN REPO; must be applied | not executed |
| F-10 | MEDIUM | firebase-applet-config.json | Firebase web API key committed (public by design). Tests require it; the QA doc says it was removed. | Secret scanners flag it; key abuse. | Restrict the key to your domains in Google Cloud Console. | OPEN, console setting | phase1.secrets.test.ts expects it present |
| F-11 | MEDIUM | none | No platform-level admin view of all merchants, trials, usage. | You would use the database console. | Fine for the pilot; use Supabase dashboard queries. | OPEN | n/a |
| F-12 | MEDIUM | src/components/LandingPage.tsx:48-90 | Landing shows sample figures such as a pincode with 31.4% RTO. Rule accuracy has not been measured against real outcomes. | Misleading-claim risk. | Label them clearly as sample data and make no accuracy claim until you measure it from pilot data. | OPEN | n/a |
| F-13 | LOW | build log | TS2688 type-definition error, peer-dependency warnings, 1.9 MB bundle. | Slow first load. | tsconfig adjusted earlier; code-split later. | PARTLY FIXED | deploy log |
| F-14 | LOW | repo | About 132 test cases exist (static count); none executed in this audit. | Unknown regression state. | Run `npm test` in CI. | OPEN | not executed |

### Trial design for you to decide (F-01)
1. Which plan does the trial give (PRO limits?) and what happens on day 15: drop to FREE (recommended, no data deleted, per docs/DATA_RETENTION.md) or read-only?
2. Card required up front? (Razorpay mandate flow vs. no card.) Recommended for a solo founder: no card.
3. Abuse rule: one trial per organisation, per login email, per business GSTIN?
Once decided I can build it: an additive migration (not applied by me), a server-side `trialEndsAt` check, a reminder at day 12 and day 14 in the existing billing job, and tests.

## 4. India legal and privacy gap report (not legal advice)

Timeline from public law-firm and press summaries (verify against the Gazette, notification of 13 Nov 2025):
- 13 Nov 2025: Act definitions, Data Protection Board, and Rules 1, 2 and 17-21 in force.
- 13 Nov 2026 (one year): Rule 4, consent managers. This date has now passed.
- About 13 May 2027 (18 months): notice and consent, security safeguards, breach notification, retention, data-principal rights, and the other core duties. Until then the 2011 SPDI Rules continue to apply.
So most fiduciary and processor duties are **not yet enforceable today**, but the SPDI Rules and the IT Act (reasonable security practices, section 43A) already apply. Build now so you are ready by May 2027.

Roles (based on how the code works): merchant = Data Fiduciary for its buyers; RTOIQ = Data Processor. RTOIQ is a fiduciary for its own merchant-user accounts. Confirm with a lawyer.

Gaps: DPA with merchants (F-05); buyer access/erasure (F-04); sub-processor and transfer disclosure (F-06); published grievance contact; breach process exists internally (docs/INCIDENT_RESPONSE.md) but needs merchant-facing notice terms; retention schedule exists (docs/DATA_RETENTION.md) but is marked for legal review; purpose limitation: use buyer data only for the merchant's own risk scoring, do not pool across merchants without a lawyer's view.
Questions for a lawyer: processor vs fiduciary for cross-merchant risk signals; consent and notice wording the merchant must show buyers; cross-border transfer to US-hosted providers; whether a risk score is "profiling" requiring more notice.

## 5. Shopify compliance
- Mandatory privacy webhooks (`customers/data_request`, `customers/redact`, `shop/redact`) are required for apps distributed through the Shopify App Store; shop/redact arrives 48 hours after uninstall per Shopify's changelog. RTOIQ has none (F-03). Custom apps installed by a merchant are a different path and do not go through App Store review.
- Webhook HMAC verification: present (`X-Shopify-Hmac-Sha256`, constant-time).
- Scopes: not enforced by RTOIQ because the merchant creates the token; instruct merchants to grant read-only order access.
- API version: not pinned in what I read; confirm the version string in server/connectors.ts before launch.
- Rate limits and billing via Shopify: not applicable while you bill through Razorpay on your own site.

## 6. WhatsApp compliance
- Not integrated; therefore no template, window, quality or STOP handling exists (F-08).
- Meta's policy requires opt-in before business-initiated messages, templates outside the 24-hour window, and honouring opt-outs; the merchant decides and is responsible for the opt-in method.
- Keep the pilot manual. If automated later: official Cloud API only, store opt-in evidence per buyer, separate utility from marketing templates, honour STOP, log delivery.

## 7. Functional test report
Existing automated coverage (by file, not run): auth/RBAC and cross-tenant (security.auth-rbac.test.ts), webhooks and billing (security.webhooks-billing.test.ts, phase2.billing.test.ts), secrets (phase1.secrets.test.ts), retention and compliance (phase4.compliance.test.ts), connectors (connectors.test.ts), checkout risk (checkoutRisk.test.ts), risk engine and import (riskEngine.phase0, importPipeline.phase1), Firestore rules (firestore.rules.test.ts), open access (openAccess.test.ts).

| # | Scenario | Coverage found | Result |
|---|---|---|---|
| 1-3 | Register, login, password reset | Firebase client flows | NOT EXECUTED |
| 4-5 | Shopify install / disconnect | Token paste and integration delete exist; no OAuth | NOT EXECUTED |
| 6-7 | Order sync, duplicate webhook | connectors.test.ts, webhook tests | NOT EXECUTED |
| 8-9 | Risk detection and score | riskEngine.phase0.test.ts | NOT EXECUTED |
| 10-12 | WhatsApp, cancellation, prepaid | No feature (CSV only) | NOT APPLICABLE / MISSING |
| 13-14 | Trial activation / expiry | No feature | MISSING |
| 15-16, 20 | Paid subscription, cancel, failed payment | phase2.billing.test.ts | NOT EXECUTED |
| 17 | Merchant data deletion | phase4.compliance.test.ts | NOT EXECUTED |
| 18-19 | Unauthorized access, cross-merchant isolation | security.auth-rbac.test.ts | NOT EXECUTED |
| 21 | Failed webhook | webhook worker retry code | NOT EXECUTED |
| 22 | Database recovery | docs/DISASTER_RECOVERY.md (procedure only) | NOT TESTED |

Run: `npm ci && npm run lint && npm test && npm run build`, then `BASE_URL=... npm run smoke`.

## 8. Missing features
14-day trial; buyer-level access/erasure; Shopify OAuth and compliance webhooks (App Store only); WhatsApp sending with consent records (optional); platform admin view; uninstall handling.

## 9. Fixed in this pass (in the repo, not deployed)
- RLS on remaining tables (migration 202611290001).
- 25,000-order cloud cap (src/utils/persistence.ts) and test.
- Sign-in required for upload (src/App.tsx `requireSignedInToUpload`).
- Billing maintenance cron route and daily schedule; 5-minute webhook-worker GitHub Action.
- tsconfig type roots; share-image meta tags; reduced-motion CSS; smoke test script.

## 10. Remaining launch blockers
- L1: run build and the full test suite and fix failures.
- L2: apply all migrations to production.
- L3: set `CRON_SECRET`, and GitHub secrets `APP_URL`, `CRON_SECRET` so webhooks are processed.
- L4: build the trial (F-01), or do not advertise one.
- L5: Privacy Policy, Terms, DPA, sub-processor list and grievance contact reviewed by an Indian privacy lawyer.
- L6: restrict the Firebase key, set a password policy, set App Check if enabled.
- L7: written manual SOP for buyer access/erasure requests until F-04 is built.

## 11. Production deployment checklist and six-month monitoring
Deployment: follow docs/BETA_LAUNCH_CHECKLIST.md and VERCEL_SETUP.md; also confirm Sentry DSN, uptime monitor on `/api/health`, Supabase automated backups and one restore drill, Vercel instant rollback, billing alerts.
Monitoring: weekly webhook queue depth and failed-event count; daily error rate in Sentry; cron success (GitHub Actions run history); per-merchant order volume against plan limits; support requests per week; for the risk engine, record every merchant "Cleared" override and each order's actual outcome so you can measure false positives and precision after about 500 resolved COD orders before making any accuracy claim; review DPDP commencement and the Shopify and WhatsApp policy pages quarterly.

## Sources
- Shopify, Privacy law compliance: https://shopify.dev/docs/apps/build/compliance/privacy-law-compliance
- Shopify changelog, GDPR webhooks: https://shopify.dev/changelog/apps-now-need-to-use-gdpr-webhooks
- DPDP Rules phases: https://www.barandbench.com/view-point/meity-notifies-final-digital-personal-data-protection-rules-2025 ; https://www.legal500.com/intelligence/india/privacy/dpdp-act-compliance-mandate ; https://www.lidings.com/media/legalupdates/DPDPA/
- WhatsApp opt-in: https://developers.facebook.com/documentation/business-messaging/whatsapp/getting-opt-in
- WhatsApp Business Messaging Policy: https://whatsappbusiness.com/policy/
