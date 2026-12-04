# RTOIQ Pre-Launch Remediation Report (2026-12-04)

**Headline: NOT verified production-ready.** `npm ci`, lint, vitest and the Vite build could **not** be run in the environment where this work was done (package installs blocked). Nothing below counts as "tests passed" except where stated. Run the CI steps in section 3 before deploying. Nothing was deployed, no migration was applied, no live data was touched.

## 1. Fixed / implemented
| Item | What changed |
|---|---|
| L3 cron + worker | `/api/cron/billing-maintenance` (secret-protected) and Vercel cron `30 2 * * *`; GitHub Action calls `/api/cron/webhook-worker` every 5 min; 401 assertions added |
| L4 trial | `server/trial.ts`, TRIALING entitlement branch, `claimTrialIdentity` in both stores, trial routes, billing-job reminders/downgrade/ended email, billing-panel trial card. See `docs/TRIAL_LIFECYCLE.md` |
| L6 passwords | Sign-up now requires 10+ chars with letters and numbers (sign-in unchanged so existing accounts still log in). Console steps below |
| L5 legal | `docs/LEGAL_REVIEW_CHECKLIST.md` (drafts only, not legal advice) |
| L7 SOP | `docs/BUYER_DATA_REQUESTS_SOP.md` |
| Step 3 KPIs | `202612040002_kpi_views.sql` + `docs/KPI_DASHBOARD_REQUIREMENTS.md` |
| Earlier | RLS hardening migration, sign-in-required uploads, 25k cloud order cap, tsconfig types fix, OG/meta, reduced-motion |

## 2. Remaining blockers
1. **L1 not executed:** install, lint, test, build unrun. New code (trial routes, UI, tests) has never been type-checked or compiled by tsc/vite.
2. **L2:** migrations never applied by me; order and checks in section 4. Apply to staging first.
3. **Legal (L5):** documents need counsel review; DPDP phase-in dates and processor/fiduciary framing unconfirmed.
4. **Firebase key (L6):** must be restricted in Google Cloud Console (cannot be done from code).
5. **Backups/restore test, tenant isolation, failed payments, account deletion tests:** not run; need staging with real credentials.
6. **Trial identity is not independently verified** (GSTIN format only). Accept as residual abuse risk or add a paid GST verification API (needs your approval).
7. **Outcome/override/COD/false-positive capture missing** (KPI doc). Not a launch blocker, but no RTO-reduction claims.

## 3. Test results
| Check | Result |
|---|---|
| `npm ci` | NOT RUN (network blocked) |
| `npm run lint` | NOT RUN |
| `npm test` (vitest incl. new `server/trial.lifecycle.test.ts`) | NOT RUN |
| `npm run build` | NOT RUN |
| Plain-Node run of entitlement + memory store + billing job (stubbed deps) | PASS: one trial per org (GSTIN/store/owner/tenant reuse blocked), reminders on day 7/12/14 once each, FREE/EXPIRED at day 15, idempotent re-run, restart refused |
| HTTP routes, UI, Postgres store `claimTrialIdentity`, migrations | NOT EXECUTED |

Run: `npm ci && npm run lint && npm test && npm run build && npm run smoke`. Fix any failure before proceeding; the new test file and trial routes are the most likely to need small corrections.

## 4. Migration instructions
Apply in filename order on **staging first**, take a backup/snapshot before production. New since the last release: `202611290001_security_hardening.sql`, `202612040001_trial_claims.sql`, `202612040002_kpi_views.sql`. All are additive (RLS enable, new table, views); none drops or rewrites data. Verify: `trial_claims` exists with RLS on; the four `kpi_*` views exist; the `plans` table is still readable by the app; run Supabase advisors.

## 5. Production environment variables
Server: `APP_ENV=production`, `NODE_ENV=production`, `DATABASE_URL`, `DATABASE_SSL`, `ENCRYPTION_KEY` (64 hex; also seeds the trial-claim HMAC, so rotate with care), `ENCRYPTION_KEY_ID`, `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, `FIREBASE_AUTH_CHECK_REVOKED=true`, `CORS_ALLOWED_ORIGINS`, `PUBLIC_APP_URL`, `CRON_SECRET` (long random), `RTOIQ_OPEN_ACCESS=false` (**required for trials to work**), `RAZORPAY_KEY_ID/SECRET/WEBHOOK_SECRET`, `RAZORPAY_PLAN_PRO_MONTHLY` (+ BUSINESS), `REQUIRE_WEBHOOK_SECRETS=true`, `RESEND_API_KEY` or `SMTP_*`, `ALERT_FROM_EMAIL`, `SECURITY_CONTACT_EMAIL`, `SENTRY_DSN`, `REDIS_URL` (rate limits), `SELLER_*` GST fields, `BACKUP_STORAGE_DRIVER` (+ `S3_BACKUP_BUCKET`), `REQUIRE_APP_CHECK` as decided.
Client (`VITE_*`): Firebase config, App Check keys. **GitHub Actions secrets:** `APP_URL`, `CRON_SECRET`.
Note: if you want the free open beta to continue, keep `RTOIQ_OPEN_ACCESS=true`; trials and billing are then disabled by design.

## 6. Deployment steps (manual; do not auto-deploy)
1. Run CI commands (section 3) and fix failures.
2. Staging: apply migrations, set env vars, deploy, run the trial manual test script in `TRIAL_LIFECYCLE.md`.
3. Verify cron: `curl -H "Authorization: Bearer $CRON_SECRET" $APP_URL/api/cron/billing-maintenance` returns 200; without the header 401. Confirm the GitHub Action runs and the webhook worker drains the queue.
4. Verify backup, perform a restore test per `DISASTER_RECOVERY.md`; check Sentry/log alerts.
5. Test: tenant isolation (user B cannot read tenant A), trial expiry, failed payment, account deletion.
6. Restrict the Firebase key (below); set the Firebase Auth password policy (min 10, require letter + number) in Firebase console → Authentication → Settings.
7. Production: back up DB, apply migrations, deploy, smoke test, watch logs 24 h.

**Firebase API key:** Google Cloud Console → APIs & Services → Credentials → the browser key → Application restrictions: HTTP referrers (`rtoiq.com/*`, `www.rtoiq.com/*`, preview domain if needed) → API restrictions: Identity Toolkit, Token Service, Firebase Installations (and Firestore/App Check if used). The key is public by design; restriction limits abuse.

## 7-9. See `docs/TRIAL_LIFECYCLE.md`, `docs/LEGAL_REVIEW_CHECKLIST.md`, `docs/KPI_DASHBOARD_REQUIREMENTS.md`.

## 10. Launch recommendation
**Conditional no-go until section 3 passes.** If CI is green and staging checks pass, a *limited invite-only beta with the 14-day trial* is reasonable for a six-month feedback period, with: counsel review of Privacy/Terms/DPA done or the beta clearly labelled and data volume limited, Firebase key restricted, backups restore-tested, and no RTO-reduction claims. Broad public marketing should wait for the legal review and a month of clean staging/prod monitoring.
