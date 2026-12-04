# RTOIQ Repository Inventory

Read-only discovery, 4 December 2026. Branch inspected: `main` at `4d6af73` ("Pre-launch sprint: 14-day trial lifecycle, KPI views, legal/SOP docs"). Working tree was clean. Only local `main` and `origin/main` existed in this clone; open pull requests were not listed (the GitHub connector failed to connect in this session). Another work stream ("Make RTOIQ staging-ready and secure") is changing RLS, backups and `docs/audit/` on its own branch; that work is not reflected here.

No application code, database, Firebase, Vercel or environment setting was changed. Environment variable **names** are listed below; no values were read or printed.

## 1. Architecture overview

| Layer | What the repo shows |
|---|---|
| Frontend | React 19 single-page app built with Vite 8 and Tailwind 4 (`src/`, `index.html`, `vite.config.ts`). Heavy analytics run in a Web Worker (`src/workers/analytics.worker.ts`). Charts use D3. |
| Backend | Express 5 API in TypeScript (`server/app.ts`, ~3,900 lines), started by `server.ts` locally and wrapped as a Vercel serverless function in `api/index.ts`. |
| Runtime | `package.json` pins Node `24.x`. This audit ran on Node 22.23.5 (only version available in the container). |
| Database | PostgreSQL (Supabase) through `pg` with raw SQL (`server/storePg.ts`). No ORM. An in-memory store (`server/storeMemory.ts`) is used when `DATABASE_URL` is absent, which is what the tests use. |
| Migrations | 12 SQL files in `supabase/migrations/` (Nov 20 – Dec 4 2026). |
| Auth | Firebase Authentication. The server verifies Firebase ID tokens with `firebase-admin` (`server/auth.ts`). Firestore is also used by the browser for per-user data (`firestore.rules`). |
| Billing | Razorpay subscriptions, webhooks, GST invoices (`server/billing.ts`, `server/gst.ts`, `server/invoicePdf.ts`). |
| Email | Nodemailer over SMTP or Resend (`server/emailService.ts`). |
| Jobs | Cron endpoints `/api/cron/retention-purge`, `/api/cron/webhook-worker`, `/api/cron/billing-maintenance`; `.github/workflows/scheduled-jobs.yml` calls the webhook worker every 5 minutes. |
| CI | `.github/workflows/ci.yml`: gitleaks, `npm ci`, env schema check, `tsc --noEmit`, `vitest run`, build, `npm audit`. |
| Hosting config | `vercel.json` (SPA fallback, headers), `Dockerfile`, `docker-compose.yml`. |
| Firebase config | `firebase-applet-config.json`, `firebase-blueprint.json`, `firestore.rules`, `firestore.rules.test.ts`. |

### Environment variable names (from `.env.example`)
APP_ENV, NODE_ENV, RTOIQ_OPEN_ACCESS, PORT, PUBLIC_APP_URL, CORS_ALLOWED_ORIGINS, DATABASE_URL, DATABASE_SSL, REDIS_URL, WEBHOOK_WORKER_ENABLED, WEBHOOK_WORKER_INTERVAL_MS, ENCRYPTION_KEY, ENCRYPTION_KEY_ID, ENCRYPTION_KEY_PREVIOUS_ID, ENCRYPTION_KEY_PREVIOUS, ENCRYPTION_KEYS_JSON, CRON_SECRET, SECURITY_CONTACT_EMAIL, FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY, FIREBASE_AUTH_CHECK_REVOKED, REQUIRE_APP_CHECK, RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET, RAZORPAY_PLAN_* (12 plan ids), SELLER_LEGAL_NAME, SELLER_ADDRESS, SELLER_GSTIN, SELLER_STATE_CODE, SELLER_SAC_CODE, GST_RATE_PERCENT, INVOICE_PREFIX, REQUIRE_WEBHOOK_SECRETS, SENTRY_DSN, BACKUP_STORAGE_DRIVER, ALERT_FROM_EMAIL, RESEND_API_KEY, SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS, SHOPIFY_STORE_DOMAIN, SHOPIFY_ACCESS_TOKEN, SHOPIFY_WEBHOOK_SECRET, WOOCOMMERCE_STORE_URL, WOOCOMMERCE_CONSUMER_KEY, WOOCOMMERCE_CONSUMER_SECRET, WOOCOMMERCE_WEBHOOK_SECRET, SHIPROCKET_WEBHOOK_TOKEN, DELHIVERY_WEBHOOK_TOKEN, VITE_PUBLIC_DEMO, VITE_FIREBASE_* (8 client config names).

## 2. Feature inventory

Status key: VERIFIED WORKING means a test ran in this audit and passed and the test exercises the feature. Passing tests ran against the **in-memory store**, not PostgreSQL, so no database-backed feature is VERIFIED WORKING.

| Feature | Where | Status | Evidence / note |
|---|---|---|---|
| CSV upload (browser) | `src/utils/importPipeline.ts`, `ImportValidationModal.tsx`, PapaParse | VERIFIED WORKING (logic only, in-memory) | `importPipeline.phase1.test.ts`, `qaAudit.regression.test.ts` passed. Browser UI not exercised. |
| CSV normalisation (dates, money, phone, status synonyms, duplicates, quarantine) | `importPipeline.ts`, `dataCleaningEngine.ts` | VERIFIED WORKING (unit level) | Unit tests passed. Built for an **order/customer** schema, not a courier shipment schema. |
| Data quality scorecard, schema inference, drift | `dataCleaningEngine.ts` | VERIFIED WORKING (unit level) | `dataCleaningEngine.test.ts` passed. |
| RTO calculation | `src/utils/riskEngine.ts`, `salesMetrics.ts` | VERIFIED WORKING (unit level) | `riskEngine.phase0.test.ts`, `salesMetrics.phase3.test.ts` passed. Rate is per order/customer; requires `customer_id`, `phone`, `address`. |
| Pincode analysis | `riskEngine.ts` (`PincodeRiskMetric`, `MIN_PINCODE_SAMPLE = 30`), `RegionalRiskHeatmap.tsx` | PARTLY IMPLEMENTED | Pincode RTO rate exists; no courier split, no COD/prepaid split per pincode. |
| Courier comparison | none | NOT IMPLEMENTED | "courier" appears only in UI copy, SEO pages, connector code and one status-synonym message. No courier column in the import schema. |
| Courier × pincode comparison | none | NOT IMPLEMENTED | Core audit differentiator does not exist. |
| NDR / delivery-attempt analysis | webhook event types in `server/connectors.ts`, `webhookWorker.ts` | PARTLY IMPLEMENTED | NDR webhooks from Shiprocket/Delhivery are accepted and queued; no attempt-count or timestamp analysis. |
| Cost analysis (freight, return freight, COD charge) | none | NOT IMPLEMENTED | Only order value / GMV. |
| PDF export (merchant summary) | `src/utils/exportReports.ts` (jsPDF + autotable) | IMPLEMENTED BUT UNTESTED | No test covers the PDF output. |
| Invoice PDF | `server/invoicePdf.ts` | IMPLEMENTED BUT UNTESTED (directly) | GST tests passed (`phase3.gst.test.ts`); PDF rendering itself not asserted. |
| Email alerts | `server/emailService.ts` | VERIFIED WORKING (with mocked transport) | `emailService.test.ts` passed; no real send. |
| Billing (Razorpay) | `server/billing.ts` | PARTLY VERIFIED | `phase2.billing.test.ts` passed; `security.webhooks-billing.test.ts` **failed** (see §5). No live Razorpay call. |
| 14-day trial | `server/trial.ts`, migration `202612040001_trial_claims.sql` | BLOCKED (tests failing) | 2 of the trial lifecycle tests failed in this run (see §5). |
| Multi-tenant accounts, team, invitations | `server/tenantAuthz.ts`, `storePg.ts` | IMPLEMENTED BUT UNTESTED against PostgreSQL | RBAC tests pass in memory. Postgres/RLS behaviour unverified; see `docs/security/TENANT_ISOLATION_AUDIT.md`. |
| Backups / restore | `src/utils/backups.ts`, `/api/backups*` | IMPLEMENTED BUT UNTESTED against PostgreSQL | `backups.test.ts` passed in memory. |
| Store connectors (Shopify, WooCommerce, Shiprocket, Delhivery) | `server/connectors.ts` | PARTLY IMPLEMENTED | Webhook ingestion and SSRF guard exist; no live integration tested. |
| Data retention purge | `server/jobs/dataRetentionPurge.ts` | IMPLEMENTED BUT UNTESTED against PostgreSQL | `phase4.compliance.test.ts` passed in memory. |
| KPI views | migration `202612040002_kpi_views.sql` | IMPLEMENTED BUT UNTESTED | SQL only; not applied in this audit. |
| SEO guide pages | `scripts/buildSeoPages.ts`, `public/*.html` | VERIFIED WORKING (unit level) | `faq.test.ts`, `renderGuide.test.ts` passed. |
| Firestore rules | `firestore.rules` | IMPLEMENTED BUT UNTESTED | `firestore.rules.test.ts` exists but needs the Firebase emulator; not run. |

## 3. Reusable for the audit service

The audit tool will be a separate offline **Python** tool, so TypeScript code cannot be imported directly. What is worth reusing is the **rules**, ported and re-tested:

1. Status synonym mapping and canonical statuses (`importPipeline.ts`, `riskEngine.ts`: `isRtoStatus`, `isCancelledStatus`, `isCodPayment`).
2. Strict date parsing with explicit `dd/mm/yyyy` vs `mm/dd/yyyy` handling (`parseStrictOrderDate`).
3. Strict money parsing for "₹1,220"-style values (`parseStrictOrderValue`).
4. Duplicate policy "keep first, report conflicts, never silently drop" (`DUPLICATE_ORDER_POLICY`).
5. Quarantine-with-reason reporting (`QuarantinedRow`, `classifyQuarantineReason`).
6. Minimum sample of 30 before calling a pincode high-risk (`MIN_PINCODE_SAMPLE`).
7. Indian rupee formatting (`src/utils/currency.ts`).
8. The messy-CSV test pattern in `test-data/` (clean file, messy file, ground truth) as a model for the audit tool's synthetic fixtures. The existing files themselves contain synthetic phone and address columns and an order/customer schema, so they are not suitable as audit input.

## 4. Missing for the audit service

Courier and courier-service fields; courier × pincode × payment-mode grouping; resolved-shipment denominator logic; cost fields and assumption register; NDR attempt and timestamp checks; confidence intervals; money-ranked recommendations; an analyst-run PDF report; a column-mapping file per merchant; a PII-free input standard (the current import **requires** `phone` and `address`).

## 5. Tests actually executed

| Command | Result |
|---|---|
| `npm ci --no-audit --no-fund` | Completed. |
| `npm run lint` (`tsc --noEmit`) | Exit 0. |
| `npx vitest run` | Exit 1. **32 files: 30 passed, 2 failed. 157 tests: 154 passed, 3 failed.** |

Failures (not investigated further; read-only phase):
1. `server/security.webhooks-billing.test.ts` › "blocks SSRF targets, encrypts credentials at rest, and masks secrets in API responses": expected 200, got 400.
2. `server/trial.lifecycle.test.ts` › "pure helpers…": `dueTrialReminders(sub, start + 7 days)` returned 0, expected 1.
3. `server/trial.lifecycle.test.ts` › "sends day 7/12/14 reminders…": expected 201 from `/api/billing/trial/start`, got 409.

These may depend on the runtime (Node 22 here vs 24.x pinned) or on the current date; that was not established. Not run: `npm run build`, `npm run audit:prod`, `firestore.rules.test.ts` (needs emulator), any test against PostgreSQL.

Python available in the audit container: Python 3.13, pandas 3.0.5, NumPy 2.5.3, ReportLab 5.0.1, Jinja2, pytest 9.1.1. **Not installed:** matplotlib, SciPy, Streamlit. The person's own computer has not been checked.

## 6. Technical risks

1. Database tenant isolation is unverified and has static signs of failure (policy recursion, no `FORCE ROW LEVEL SECURITY`, context-free queries). Details in `docs/security/TENANT_ISOLATION_AUDIT.md`. Production SaaS remains **NO-GO**.
2. 3 failing tests on `main` (billing/SSRF and trial).
3. The existing product scores **customers** and needs phone and address. The audit service must not ask for those.
4. Vercel Hobby does not permit commercial use; the SaaS must not be sold from it.
5. Firebase project is shared with another product (refund-analyser); any Firebase change is out of scope.

## 7. Files inspected

`package.json`, `.env.example` (names only), `.gitignore`, `.github/workflows/ci.yml`, `.github/workflows/scheduled-jobs.yml`, `vercel.json` (listing), all 12 files in `supabase/migrations/` (RLS, grants, functions, tables), `server/storePg.ts` (transaction/tenant context, backups queries, membership queries), `server/pgPoolConfig.ts`, `server/app.ts` (route list, backups routes), `src/utils/riskEngine.ts`, `src/utils/importPipeline.ts`, `src/utils/dataCleaningEngine.ts`, `src/utils/exportReports.ts` (exports), `server/emailService.ts` (header), `test-data/*.csv` (headers), `docs/audit/RTOIQ_AUDIT_2026-12-04.md` (grep only). Full file list obtained with `find`.
