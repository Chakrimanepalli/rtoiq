# Independent review of commit 4d6af73: findings and fixes

Branch with fixes: `fix/trial-review-4d6af73` (not merged, not deployed, no production env or migrations touched).

## 1. Findings report (each checked against the repo and parent `03a42e0`)

| # | Reported issue | Verdict | Evidence |
|---|---|---|---|
| 1 | Summary interface defines `downgraded` but trial expiry increments `downgradedToFree` | **False positive** | `downgradedToFree` is a top-level field (line 18, initialised at 117); `downgraded` is a different field nested under `noticesSent` (line 24) used by the existing grace-expiry notice. Trial expiry correctly increments the top-level counter. No change needed; billing behaviour untouched. |
| 2 | `BackupType`, `StoredWebhookEvent`, `WorkspaceBackupPayload` imported twice from `types.ts` | **False positive** | One `import type {...} from './types.ts'` in both `03a42e0` and `4d6af73`. The commit only added `TenantRecord` to that single statement. |
| 3 | Trial start not atomic | **Valid** | Old flow committed three separate steps (claims, `trial_started` marker, subscription). A failure after the marker left the org with the trial "used" but no trial (permanent). A failure after the claims left GSTIN/store/owner keys reserved by a tenant with no trial, which could block another organisation. Concurrent requests were only protected by the marker. |
| 4 | HMAC key derived from `ENCRYPTION_KEY` with a predictable fallback | **Valid** | `process.env.ENCRYPTION_KEY \|\| 'rtoiq-trial-claims'`: a hardcoded fallback reachable outside production, and the trial hashes shared a secret with data encryption. |
| 5 | Additional audit | see section 2 | |

## 2. Additional audit results

| Area | Result | Status |
|---|---|---|
| Trial vs failed/abandoned payments | `payment.failed` / `subscription.pending` on a TRIALING row set GRACE_PERIOD with a 7-day grace, extending Pro access past the trial end without payment; `halted` / `cancelled` / `completed` downgraded the trial early | **Fixed** (`server/billing.ts`): such events are recorded, trial untouched. Paid subscriptions unchanged (verified by a control case). |
| Reminder/ended email failure | Marker was set before sending, so a failed send lost the reminder; an invalid billing email made `dispatchAlertEmail` throw and abort the whole run for every later tenant | **Fixed** for trial notices only: marker released on failed delivery or throw (not when no provider is configured); per-tenant error isolation (`summary.trial.errors`) |
| Billing-maintenance idempotency | Markers are atomic per notice; repeat runs send nothing new (verified, including 6 runs across reminder days and runs after expiry) | OK |
| Trial expiry vs entitlements | `computeEntitlementsSnapshot` (read path), lazy downgrade and the job agree: FREE/EXPIRED at `current_period_end`; restart refused | OK |
| Memory store `reset()` did not clear trial claims | Tests could leak claims between cases | **Fixed** |
| Cron authentication | Constant-time bearer compare; 503 when `CRON_SECRET` unset; 401 otherwise | OK |
| `CRON_SECRET` not enforced at startup | `VERCEL_SETUP.md` calls it mandatory, `findMissingProductionServerVars` does not check it. If unset, crons return 503 silently: no reminders, no retention purge (lazy downgrade still enforces expiry) | **Reported**, not changed (would alter startup behaviour). Recommend adding to the commercial-mode required list. |
| Webhook worker scheduling | GitHub Actions every 5 minutes, 20 jobs per run (about 5,700 jobs/day ceiling); GitHub scheduled runs are best-effort and can be delayed; no alert besides a red run | **Reported** |
| Migrations | All 12 apply cleanly on PostgreSQL 16.15 (plain, and with Supabase `anon`/`authenticated`/`service_role` roles). **Two files share version `202611290001`** (`harden_supabase_api_access`, `security_hardening`): the Supabase CLI keys history on the version, so `db push` will conflict | **Reported**, not renamed (renaming could desync an already-applied history). Resolve before `db push`. |
| KPI view permissions | `anon` and `authenticated` have no privilege on the 4 views or `trial_claims` (checked with `has_table_privilege`); `trial_claims` RLS on with no policy (non-owner role sees 0 rows) | OK |
| KPI accuracy | Views read live `subscriptions`, so deleted organisations drop out of historical cohorts; `expired_unconverted` also counts converted-then-lapsed tenants | **Reported** (acceptable for beta; use a periodic snapshot if exact history matters) |
| Trial abuse prevention | GSTIN and store host are public/unverified identifiers: a bad actor can use a competitor's GSTIN to burn that organisation's trial claim; a determined actor can use fresh identifiers | **Reported.** Mitigation added: claim-release procedure and hash tool (`docs/TRIAL_LIFECYCLE.md`). A real fix needs verified ownership (GST portal/GSP API or Shopify OAuth), which needs your approval. |
| Merchant data deletion | Deleting a tenant cascades its `subscriptions` row; `trial_claims` hashes remain (intended, disclose in Privacy Policy). Verified on the DB only with a tenant that had no orders; the full account-deletion route and cascade of orders/customers/backups were **not** exercised | **Partly verified** |
| Tenant isolation | As a non-owner role with `app.current_tenant_id` set: cross-tenant SELECT returns 0 rows, UPDATE affects 0 rows, INSERT is rejected by RLS, no tenant context returns 0 rows. The Node backend connects as the owner role (RLS bypass), so application-level `tenantId` scoping remains the real guard | Verified at DB level |

## 3. Fixes implemented (files)
- `server/trial.ts`: dedicated `TRIAL_CLAIM_HMAC_KEY` keyring (current + previous + legacy lookup), `TrialClaimKeyError`, `trialClaimVariants`, `TrialStartInput/Outcome/Rejected`.
- `server/trialStartPg.ts` (new): single-transaction start (row lock, eligibility, sorted claim insert, TRIALING + marker).
- `server/storePg.ts`, `server/storeMemory.ts`: `startTrial` (atomic, snapshot rollback in memory), `clearSubscriptionNotice`; removed `claimTrialIdentity`; memory `reset()` clears claims.
- `server/app.ts`: start route uses `startTrial`, 503 `TRIAL_UNAVAILABLE` without key, audit write best-effort, `trialsEnabled` requires the key.
- `server/env.ts`: production commercial mode requires `TRIAL_CLAIM_HMAC_KEY`.
- `server/jobs/billingMaintenance.ts`: email retry for trial notices, per-tenant isolation, `trial.errors`.
- `server/billing.ts`: trial preserved on failed/abandoned upgrade events.
- Tests/tools: `server/trial.lifecycle.test.ts` (extended), `scripts/dev/trialChecks.mts`, `scripts/dev/trialDbCheck.mts`, `scripts/dev/hashTrialClaim.mts`.
- Docs/config: `docs/TRIAL_LIFECYCLE.md`, `docs/ENVIRONMENT_VARIABLES.md`, `VERCEL_SETUP.md`, `.env.example`.

## 4. Test results (actual output)

| Command / check | Result |
|---|---|
| `npm ci` | **FAILED**: `ENOTFOUND registry.npmjs.org` (package installs are blocked for this account in this environment) |
| `npm run lint` (= `tsc --noEmit`) | **NOT RUN as specified** (no `node_modules`). Substitute: `tsc` with the project config minus `types`, run on parent and branch, errors normalised and diffed: **no new error classes** beyond missing-package noise (`node`, `vitest`, `supertest`) in the new files. Not equivalent to a real lint run. |
| `npm test` (vitest) | **NOT RUN**. `server/trial.lifecycle.test.ts` and all other suites are unexecuted. |
| `npm run build` | **NOT RUN** |
| `npm run smoke` | **NOT RUN**: it is a post-deploy test and needs `BASE_URL` of a deployed app; nothing was deployed |
| Migrations on real PostgreSQL 16.15 (12 files, 2 variants) | All applied. Vanilla Postgres: only `harden_supabase_api_access` fails (needs Supabase's `anon` role, expected). With Supabase roles: all applied. |
| `scripts/dev/trialChecks.mts` (memory store, stubbed external packages) | **35 passed, 0 failed**: key handling/rotation, failure injection at two stages, duplicates, 25 concurrent starts (1 winner), 2 tenants racing, reminders across repeated runs, expiry, reminder email failure then retry, invalid email not aborting the run, failed-payment/cancel/halt/pending preserve trial, control: paid sub still goes to GRACE_PERIOD |
| `scripts/dev/trialDbCheck.mts` (real PostgreSQL, hand-rolled wire client, real `startTrialInTx` SQL) | **15 passed, 0 failed, run twice**: injected failure before COMMIT leaves zero claims and no marker; another org can still use the GSTIN; 20 concurrent connections, one tenant, exactly 1 STARTED; 15 rounds of two tenants racing for the same GSTIN+store, always one winner, no deadlock |
| RLS checks with a non-owner role (psql) | read/update/insert across tenants blocked; no context = 0 rows |

Not tested at all: Postgres-backed store through the real `pg` driver and HTTP routes (no `pg`/`express` installed), the React UI, backups and restore, real Razorpay/Resend calls, full account deletion, production secrets. Run `npm ci && npm run lint && npm test && npm run build` in CI before merging.

Note: `scripts/dev/` is excluded from `tsconfig.json` so these standalone verification scripts do not affect `npm run lint`; run them directly with `node --experimental-strip-types` (see headers in each file).
