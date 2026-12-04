# RTOIQ — Staging Test Plan (controlled-launch gate)

Run **only on a staging deployment with a staging database, Razorpay test mode, a Shopify/WooCommerce *test* store and test email addresses.** Never use production data. Never use real merchants' cards. Record result, date, tester and evidence (screenshot or log line) for every row. A row marked **gate** must pass before merging to `main`.

Legend: ☐ not run · ✅ pass · ❌ fail (open a defect) · Environment values come from `PRODUCTION_ENV_CHECKLIST.md` with staging values.

## 0. Preconditions

| # | Step | Gate |
|---|---|---|
| P1 | CI on branch `prelaunch/final-audit`: `npm ci`, `npm run lint`, `npm test`, `npm run build` all green (record the run URL) | **gate** |
| P2 | Check migration history, then apply the 13 migrations in filename order on the staging DB. `select version, name from supabase_migrations.schema_migrations order by 1;` — confirm `202611290003_security_hardening` is applied (see audit F1), `202612040001..0003` applied | **gate** |
| P3 | Run `scripts/dev/trialDbCheck.mts` against a **scratch copy** of the staging schema (it truncates `trial_claims`/`trial_events`: never against a database with real data) | gate |
| P4 | Set env vars; `GET /api/health` and `GET /api/health/ready` return **200**. Then unset `CRON_SECRET` on a throwaway deploy and confirm `/api/health` stays 200 while `/api/health/ready` returns **503 `CONFIG_INCOMPLETE`** (no variable names in the body; they are in the logs) | **gate** |
| P5 | Run `npm run smoke` with `BASE_URL=<staging>` | gate |

## 1. Real driver and HTTP routes (things the sandbox could not run)

| ID | Test | Expected | Result |
|---|---|---|---|
| T1 | `POST /api/auth/session` with a staging Firebase user | tenant + workspace created, FREE plan | ☐ |
| T2 | `GET /api/billing/trial` before any store connected | `eligible` false, `needsOrganisationIdentity` true, message asks to connect a store and sync | ☐ |
| T3 | `POST /api/billing/trial/start` with no store | **422 `STOREFRONT_VERIFICATION_REQUIRED`** | ☐ **gate** |
| T4 | Save a GSTIN only, retry T3 | still 422 | ☐ |
| T5 | Connect a Shopify/WooCommerce **test** store, run one successful sync, retry | **201**, PRO, status `TRIALING`, 14 days | ☐ **gate** |
| T6 | Change the store host or token in credentials; check `lastSyncedAt` is cleared; start trial for a fresh tenant using only this unsynced integration | 422 until it syncs again | ☐ |
| T7 | Start again with the same tenant | 409 | ☐ |
| T8 | **Concurrent starts:** fire 20 parallel `POST /trial/start` for a fresh tenant (`xargs -P20 curl`) | exactly one 201, the rest 409; one `trial_events` row; no 500 | ☐ **gate** |
| T9 | Second tenant proves the **same** store | 409 `TRIAL_ALREADY_USED` | ☐ |
| T10 | Second tenant types the first tenant's GSTIN and proves its **own** store | 201 (soft claim must not block) | ☐ |
| T11 | Non-OWNER role (invite an ANALYST) calls trial start | 403 | ☐ **gate** |
| T12 | **Tenant isolation over HTTP:** user B calls tenant A's resources with A's ids/slug (orders, integrations, webhook events, dead-letter, billing, export) | 403/404, never A's data | ☐ **gate** |
| T13 | `TRIAL_CLAIM_HMAC_KEY` unset on a throwaway deploy | `trialsEnabled` false in `GET /billing/trial`; start returns 503 `TRIAL_UNAVAILABLE`; app still serves other routes | ☐ |
| T14 | Key rotation: set new key + `…_PREVIOUS=old`, redeploy; attempt a repeat trial on a previously claimed store | still blocked | ☐ |

## 2. Trial lifecycle on the real scheduler

| ID | Test | Expected | Result |
|---|---|---|---|
| L1 | Cron auth: `GET /api/cron/billing-maintenance` with no header / wrong secret / correct secret | 401 / 401 / 200 JSON summary | ☐ **gate** |
| L2 | Same for `/api/cron/webhook-worker`, `/api/cron/retention-purge` | same | ☐ |
| L3 | In **staging DB only** set `current_period_end` to now+6 days; run billing-maintenance twice | day-7 email once; second run sends none | ☐ |
| L4 | now+1 day → day-12 reminder; now+0 → day-14 reminder; each once | ☐ |
| L5 | Set `current_period_end` in the past; open dashboard (lazy downgrade) and run cron | plan FREE, status EXPIRED, **one** "ended" email, orders still visible and exportable | ☐ **gate** |
| L6 | Make the email provider fail (bad API key) during L3 | job retries once, records error in summary, does not abort other tenants; after fixing the key the reminder is sent next run, only once | ☐ |
| L7 | Verify scheduled jobs: Vercel cron entries exist (retention 02:00, billing 02:30) and GitHub `scheduled-jobs.yml` runs the webhook worker (secrets `APP_URL`, `CRON_SECRET`) — check run history for 24 h | runs on time, HTTP 200 | ☐ **gate** |

## 3. Payments (Razorpay **test mode** only)

| ID | Test | Expected | Result |
|---|---|---|---|
| B1 | Trialing tenant opens checkout, completes a test payment | status `ACTIVE`, paid plan, invoice created, trial reminders stop | ☐ **gate** |
| B2 | Trialing tenant starts checkout and **abandons** it | stays `TRIALING`, entitlements unchanged, trial still ends on schedule | ☐ **gate** |
| B3 | Test payment **fails** (Razorpay failure card) | stays `TRIALING` (no grace, no early downgrade) | ☐ **gate** |
| B4 | Replay the same webhook twice | second is a no-op (idempotent) | ☐ |
| B5 | A paid tenant's payment fails | `GRACE_PERIOD` (control: must still work) | ☐ |
| B6 | Billing UI shows trial banner, days left, upgrade button; no card requested to start | ☐ |

## 4. Webhooks and the worker

| ID | Test | Expected | Result |
|---|---|---|---|
| W1 | Send a valid signed Shopify/WooCommerce webhook | 200 `queued`, processed within one worker run | ☐ |
| W2 | Same `X-Shopify-Webhook-Id` twice | second returns `duplicate: true`, one row | ☐ |
| W3 | Bad signature | rejected (401/403), nothing queued | ☐ |
| W4 | Backlog: enqueue 500 events (script against staging), trigger the worker | drains within the configured budget over one or more triggers; record events/min | ☐ **gate** |
| W5 | Poison payload | retries with backoff, `DEAD_LETTER` after max retries, visible in dead-letter list, audit row written | ☐ |
| W6 | RBAC retry of dead letter by OWNER; ANALYST gets 403 | requeued; 403 | ☐ |
| W7 | Two workers at once (trigger cron twice in parallel) | no event processed twice (`SKIP LOCKED`) | ☐ |
| W8 | Kill the app mid-batch | leased jobs are re-claimed after ~60 s | ☐ |

## 5. Data protection

| ID | Test | Expected | Result |
|---|---|---|---|
| D1 | Take a database backup (provider snapshot or `pg_dump -Fc`), restore into a **separate** database, run the app against it | sign-in works, orders and trials intact | ☐ **gate** |
| D2 | Account deletion on a throwaway tenant (`DELETE /api/account`) | data removed or scheduled per policy; other tenants untouched; `trial_claims`/`trial_events` retained | ☐ **gate** |
| D3 | Account export (`GET /api/account/export`) | contains only that tenant's data | ☐ |
| D4 | Retention purge on a staging tenant with old rows | rows older than the configured window removed | ☐ |
| D5 | Buyer deletion/access request following `BUYER_DATA_REQUESTS_SOP.md` end to end | completed within the SOP's timeline | ☐ |
| D6 | Browser: security headers (CSP, HSTS, `nosniff`) present; no console CSP violations on landing, dashboard, billing | ☐ |
| D7 | Rate limits: exceed auth limiter (20/window) from one IP | 429 with `Retry-After` | ☐ |

## 6. Sign-off

| Role | Name | Date | Decision |
|---|---|---|---|
| Engineer | | | |
| Owner (Chakri) | | | |
