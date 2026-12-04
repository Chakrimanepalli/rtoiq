# RTOIQ controlled staging release checklist

Test credentials and test data only. Nothing here touches production. Complements `STAGING_TEST_PLAN.md` (detailed cases).
Status of the unticked boxes in sections 0–3: **NOT RUN** (no staging environment exists yet). What WAS executed on 2026-12-04 against real PostgreSQL 16.16 in CI is recorded in section 4.

## 0. Preconditions (owner)
- [ ] Separate Vercel **staging** project (or Preview scope) on a branch, with its own Supabase project, Firebase project (or a test web app + App Check), and **test-mode** Razorpay/Stripe keys. No production keys in Preview scope.
- [ ] Env set by name (values never in tickets): `CRON_SECRET` (≥32), `TRIAL_CLAIM_HMAC_KEY` (≥32), DB URL, encryption key, payment test keys + webhook secrets, Firebase admin credentials, email provider test key.
- [ ] Migrations `supabase/migrations/*` applied to the staging DB only, in order (13 files).
- [ ] Runtime DB role: create a non-owner role with `NOBYPASSRLS` for the app, or record the decision to run as owner (risk 5).
- [ ] CI `verify` green on the commit being deployed (PR #3 run 47380131189 is green on `c7ed261`).
- [ ] `GET /api/health` = 200 and `GET /api/health/ready` = 200 (503 `CONFIG_INCOMPLETE` means a variable is missing).

## 1. Test matrix (record date, commit, tester, result, evidence link)
| # | Area | Steps | Pass criteria |
|---|---|---|---|
| 1 | Signup / login | New email + Google sign-in; sign out/in; wrong password | Session works; no cross-account data |
| 2 | Authenticated storefront sync | Connect a **test** Shopify/Woo store; run sync | Host marked proven (`lastSyncedAt` set); unproven store gives 422 `STOREFRONT_VERIFICATION_REQUIRED` on trial start |
| 3 | Trial activation | OWNER starts trial; non-owner attempts | 14-day `TRIALING`; non-owner rejected; second org with same store/GSTIN refused/flagged per claim rules |
| 4 | Trial expiry | Advance clock (DB `current_period_end` in staging) and run billing-maintenance cron | Downgrade/lock per plan; `trial_events` row exists |
| 5 | Payment upgrade | Test-mode checkout success | Plan active; webhook idempotent on replay |
| 6 | Failed / abandoned payment | Decline card; close checkout | No plan change; retry path works; no duplicate subscription |
| 7 | Reminder emails | Trial day-N reminders via cron | One email per notice; none after upgrade |
| 8 | Webhook processing | Send duplicate, out-of-order, failing events; kill worker mid-batch | One ingest per (tenant, source, externalEventId); retry/backoff; DEAD_LETTER after max; queue drains |
| 9 | Cron auth | Call each `/api/cron/*` without, with wrong, with right secret | 401/403, 401/403, 200; GitHub `scheduled-jobs` run succeeds |
| 10 | Tenant isolation | Two tenants A/B: read/update/delete B ids using A's token on every resource route (orders, backups, integrations, exports) | All denied/404; repeat as DB role used at runtime |
| 11 | HMAC rotation | Set `TRIAL_CLAIM_HMAC_KEY_PREVIOUS`=old, new key active | Old claims still match; new claims written with new key |
| 12 | Account deletion | Delete a test account | Tenant data gone; `trial_claims`/`trial_events` retained, PII-free; re-trial blocked |
| 13 | Account export | `/api/account/export` | Contains only that user's data |
| 14 | Backup and restore (real workflow, Postgres + chosen storage driver) | Create backup → change data → restore via `/api/backups/:id/restore` → verify; cross-tenant restore attempt | Data back to snapshot; pre-restore snapshot created; other tenant's backup id refused |
| 15 | Platform restore drill | Restore a Supabase backup/PITR into a scratch project; boot app against it | App starts; row counts match |
| 16 | Cron + retention | Run retention-purge on staging | Expected rows purged; no trial claim loss |

## 2. Exit criteria for "READY FOR PRODUCTION REVIEW"
All of: rows 1–16 pass with evidence; CI green on the exact commit; Firebase key restricted (owner-approved); Vercel project mapping confirmed and duplicates handled (owner-approved); counsel sign-off on legal drafts and on trial-claim/event retention; no open High findings.

## 3. Rollback
Redeploy previous Vercel deployment (instant rollback); migrations are forward-only, so test each on a staging copy first and write the reverse SQL before any production apply.

## 4. Execution record (2026-12-04, branch `fix/staging-closure`)
Environment: throw-away PostgreSQL 16.16 service container in GitHub Actions (`pg-verify`, run 47388074212), all 13 migrations applied in order, real `PostgresSaasDataStore`, runtime role created from `supabase/roles/runtime_role.sql`. Normal CI (PR #4, run 47388786391): Gitleaks, npm ci, lint, tests 171/171, build, audit:prod all success.
Legend: PASS = actually executed and passed; FAIL = executed and failed; NOT VERIFIED = not executed or only partly covered.

| # | Item | Result | Evidence / limitation | Remediation |
|---|---|---|---|---|
| 1 | Signup and login | **NOT VERIFIED** | Firebase auth not exercised. Store level on real PG as owner: signup, lookup by uid, membership PASS. As `rtoiq_app`: FAIL (RLS) | Staging Firebase project; fix role design before using `rtoiq_app` |
| 2 | Authenticated storefront sync | **NOT VERIFIED** | No test store. `upsertIntegration` with `lastSyncedAt` PASS on real PG (owner) | Connect a Shopify/Woo test store |
| 3 | Trial activation | **PASS** (store/DB level) | `trialDbCheck`: 23/23 on real PG: rollback on failure, one start under 20 concurrent connections, 15 race rounds with exactly one winner, conflict rollback, soft GSTIN claim. Not through HTTP/UI | Repeat through the API on staging |
| 4 | Trial expiry | **NOT VERIFIED** | Covered by in-memory unit tests only; billing cron not run on PG | Run billing-maintenance on staging with a back-dated period |
| 5 | Payment upgrade | **NOT VERIFIED** | No test-mode provider keys | Razorpay/Stripe test keys |
| 6 | Failed and abandoned payments | **NOT VERIFIED** | same | same |
| 7 | Reminder emails | **NOT VERIFIED** | no email provider; unit tests only | Test mailbox provider |
| 8 | Webhook processing | **PASS** (partial) | Idempotent duplicate insert (one row) and cross-tenant claim PASS on real PG as owner. Retry/backoff/dead-letter on PG not run (unit tests only) | Run `webhookChecks.mts` against PG; kill-worker test on staging |
| 9 | Cron authentication | **PASS** (in-process only) | `openAccess.test.ts` in CI; not exercised against a deployed URL | Call each cron route on staging with wrong/right secret |
| 10 | Tenant isolation | **FAIL** (database level) / PASS (app-level unit tests, memory store) | As owner the DB shows cross-tenant rows (RLS bypass, expected). As `rtoiq_app`: recursion errors and `backups` cross-tenant visibility. See `RUNTIME_ROLE_DESIGN.md` | Redesign policies/roles; find the `backups` cause; rerun |
| 11 | HMAC key rotation | **PASS** | `trialDbCheck` rotation cases on real PG (old claims still block after switching with `_PREVIOUS`; new identities stored under new key) | Repeat on staging with real env vars |
| 12 | Account deletion | **PASS** (partial) | `deleteUserAccount` PASS on real PG (owner); deleted org stays in KPI cohort (`deleted_before_outcome`). Hard-delete after 30 days only exercised via purge call, not time-travelled | Back-date `deletion_scheduled_for` on staging |
| 13 | Account export | **PASS** (store level) | `exportUserAccountData` on real PG (owner) | HTTP check on staging |
| 14 | Backup and restore through the app | **NOT VERIFIED** | Create/list/detail PASS on real PG (owner). HTTP restore route and storage driver untested (route tests are in-memory) | Run on staging with `BACKUP_STORAGE_DRIVER` |
| 15 | Platform backup/restore drill | **PASS** (scratch) | `pg_dump -Fc` / `pg_restore` with server-matched PG 16 tools: 30 tables, 104 rows identical; 24 policies and 29 RLS tables identical; role check re-run on the restored DB behaved identically. Limits: tiny data, not Supabase PITR, no PG major-version change | Restore a Supabase backup into a scratch project |
| 16 | Cron + retention | **PASS** | New trial-retention purge: 7 checks PASS on real PG (disabled deletes nothing; orphan old claim purged; live-org old claim kept; recent kept; old event purged; idempotent). Legacy purge call PASS as owner | Enable env vars on staging only |

Not run at all: items marked NOT VERIFIED and every unticked box in section 0. **Staging readiness is therefore not claimed.**
