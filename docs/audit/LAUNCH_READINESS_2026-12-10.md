# RTOIQ launch readiness (10 Dec 2026)

Branch `claude/project-thread-ykjnbe` (draft PR #8, on top of staging PR #6). Everything below that says PASS was run in a
throwaway local PostgreSQL 16 database in a cloud sandbox, with synthetic data. **No production or staging system was touched.**
It does not replace the staging checklist in `STAGING_RELEASE_CHECKLIST.md`; it updates it.

## 1. What was run today (scratch Postgres 16, all 15 migrations applied in order to an empty database)

| Check | Result | Notes |
|---|---|---|
| All migrations apply cleanly to an empty DB as a non-superuser owner | PASS | Supabase `auth` schema and `anon`/`authenticated`/`service_role` roles were stubbed. |
| `runtime_role.sql` (least-privilege `rtoiq_app` / `rtoiq_system`) | PASS | Applied as superuser: on PG 16 a CREATEROLE owner cannot touch the SUPERUSER attribute. Check how Supabase's `postgres` role handles this before staging. |
| `pgTenantIsolationCheck` (every tenant table, both runtime roles) | **207/207 PASS** | Was FAIL on 4 Dec (recursion, `backups` visible cross-tenant); fixed by migration 202612050001. Two new checks: system role cannot UPDATE/DELETE `payment_events`. |
| `pgRuntimeRoleCheck` (store as owner and as `rtoiq_app`, DDL/TRUNCATE/DISABLE-RLS probes) | PASS (0 FAIL both roles) | |
| `pgRetentionCheck` (trial retention purge) | 10/10 PASS | |
| `trialDbCheck` as `rtoiq_app` (atomic trial start, 20-connection race, HMAC rotation) | 23/23 PASS | |
| `appWorkflowPgCheck` (real Express app on real PG as runtime roles: signup, isolation via API, trial start/reminders/expiry, signed Razorpay webhooks, export, logout) | **34/34 PASS** after 2 fixes | See §2. Firebase token check is a test stub; emails go to an in-process sink. |
| Unit tests / type check / build | 185/185, tsc pass, build pass | CI `verify` green on the PR. |

## 2. Fixes made today

1. **Replayed payment webhook returned 500 instead of "duplicate".** A webhook with no resolvable tenant failed the tenant RLS
   check on `payment_events`. Fix: migration `202612100001_payment_events_system_role.sql` lets the system role SELECT and INSERT
   (only) on `payment_events`; `recordPaymentEventIdempotent` now uses the system pool. RLS was not disabled anywhere.
2. **Check-script bug:** W03 expected an `isNewUser` field the session API never returns. It now counts memberships in the DB.

## 3. Still open before taking money from merchants (owner actions)

| # | Item | Why it matters | Who |
|---|---|---|---|
| 1 | Separate staging: own Supabase project, Firebase test app, test-mode Razorpay keys. Confirm Vercel Preview env vars do **not** point at production DB/Firebase. | Previews build on every push; unverified today. | You (Vercel/Supabase dashboards) |
| 2 | Apply migrations + `runtime_role.sql` to staging, set `DATABASE_URL`=`rtoiq_app`, `SYSTEM_DATABASE_URL`=`rtoiq_system`, then rerun the 5 scripts above against staging. | Today's results are from a scratch DB, not Supabase. | You, or me with a staging URL you provide |
| 3 | Real Firebase sign-up/sign-in, Google login, password reset on staging. | Only stubbed so far. | You |
| 4 | Razorpay test-mode checkout, failed and abandoned payment, real webhook delivery. | Paid plans are hidden in the UI during beta; still needed before charging. | You (test keys) |
| 5 | Email provider test send (trial reminders). | Sink only so far. | You |
| 6 | Hosting plan: Vercel Hobby does not allow commercial use. | Must change before selling. | You |
| 7 | Firebase project `careful-rex-spz3c` is shared with another app. Courier/charge fields are not saved to Firestore because its rules only allow the old order fields. | Changing shared production rules needs your decision. | You |
| 8 | Trial needs a connected Shopify/WooCommerce sync to start; CSV-only merchants cannot start it. | Product decision (anti-abuse vs. reach). | You |
| 9 | Backup restore through the app with the chosen storage driver; Supabase PITR restore drill. | Untested on real infra. | You + staging |
| 10 | Legal pages reviewed (privacy, DPDP notice, terms) and support contact live. | Merchant trust and DPDP. | You |

## 4. Verdict

Database tenant isolation, the trial flow and payment-webhook idempotency now pass on a real Postgres under the least-privilege
roles. That removes the main technical blocker from 4 Dec. Launching to beta merchants still needs items 1–6 above on a real
staging environment; none of them can be done from this sandbox without your accounts.
