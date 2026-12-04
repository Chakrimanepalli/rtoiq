# RTOIQ controlled staging release checklist

Test credentials and test data only. Nothing here touches production. Complements `STAGING_TEST_PLAN.md` (detailed cases).
Status of every box below: **NOT RUN** (no staging environment was available to this review).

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
