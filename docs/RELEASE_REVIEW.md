# RTOIQ release review (2026-11-29)

## Rating: 8 / 10 (code and design), not yet 10 / 10 (launch readiness)

| Area | Score | Notes |
|---|---|---|
| Architecture | 9 | Express API + Postgres, tenant-scoped transactions, RLS, Firebase auth, serverless-ready |
| Data isolation | 9 | Every store method takes `tenantId`; membership checked per request; Firestore rules enforce `ownerId == auth.uid`; no order data in browser storage; in-memory state reset on sign-in/out; RLS now enabled on every table |
| Usage limits | 9 | Monthly order, risk-check, webhook and email quotas per plan; rate limiters; caps on keys, backups, invites; new 25,000-order cap on Firestore cloud sync |
| Security hygiene | 8 | Strong rules and tests. Firebase web key is in `firebase-applet-config.json` (public by design, but restrict it, see below) |
| Testing | 7 | Large test suite, but it has to be run in CI before each release (it was not runnable where this review was done) |
| Product / UX | 8 | Wide feature set; 7,000-line `App.tsx` should be split over time |

## Changed in this review
1. `supabase/migrations/202611290003_security_hardening.sql`: RLS enabled on `billing_checkout_sessions`, `invoice_sequences`, `rate_limit_buckets`, `stream_tickets`, `plans`; anon/authenticated access revoked on the first four.
2. `src/utils/persistence.ts`: `MAX_CLOUD_ORDERS_PER_ACCOUNT` (25,000) enforced in `prepareCloudOrderSync`; overflow is reported as skipped rows, never silently dropped.
3. `src/App.tsx`: sync message mentions the limit. `src/utils/cloudLimit.test.ts` covers it.

## Before you publish (cannot be done from a code review)
1. Run `npm ci && npm run lint && npm test && npm run build` and fix anything red.
2. Run all migrations in order, including the new one, on the production database.
3. In Google Cloud Console, restrict the Firebase API key to your domain(s) (HTTP referrers). Deploy `firestore.rules`.
4. Connect to Postgres with the owner role (Supabase `postgres`). If you ever use a restricted role, the background jobs that query across tenants will need explicit policies.
5. Set every variable in `.env.example` in Vercel, including `ENCRYPTION_KEY`, `CRON_SECRET`, `DATABASE_URL`, `RTOIQ_OPEN_ACCESS`.
6. Known open items from `docs/QA_AUDIT_REPORT.md`: `picomatch` audit findings (no upstream fix) and the Firestore emulator test run.
