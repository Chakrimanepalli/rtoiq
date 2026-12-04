# RTOIQ — Final Pre-Merge and Production Readiness Audit

- **Date:** 2026-12-04
- **Branch audited:** `prelaunch/final-audit` (created from `fix/trial-review-4d6af73`, which was at `3c9646f`). `main` was not touched. Nothing was deployed. No production migration, production data or production environment variable was used or changed.
- **Auditor:** Claude (automated review and testing in an isolated sandbox)

## 1. Decision (updated after the first real CI runs, 2026-12-04 evening)

> ## REQUEST CHANGES — do not merge yet.
> One required CI step is still red. Everything else that was asked for has actually executed and passed.

| Gate | Result on head `c2e53e1` (CI run 47376372092) |
|---|---|
| Gitleaks | **Executed, passed** |
| `npm ci` | **Executed, passed** |
| `npm run lint` (`tsc --noEmit`) | **Executed, passed** |
| `npm test` | **Executed, passed: 34 files, 168 of 168 tests** |
| `npm run build` | **Executed, passed** |
| `npm run audit:prod` (`npm audit --omit=dev --audit-level=high`) | **Executed, FAILED:** 2 high-severity advisories (`dompurify 3.4.18`, `websocket-driver 0.8.0`). Neither dependency file is touched by this PR (diff of `package.json`/`package-lock.json` vs `main` is empty), so these advisories pre-date it. |

This is a **REQUEST CHANGES**, not a NO-GO: no unfixed defect in the application code or migrations was found. The one blocker is a dependency update that could not be made in the audit sandbox (no npm registry).

**Before this can become APPROVE:**
1. Update the two vulnerable packages with `npm audit fix` (both are within their declared semver ranges, so the lockfile changes only), commit on a branch with registry access, and see `audit:prod` pass. Do not hand-edit `package-lock.json`.
2. CI on the PR is fully green (every step `success`, none `skipped`).
3. You accept or reject `.gitleaksignore` (section 7.2).
4. You confirm the Firebase web key is restricted in Google Cloud Console (section 7.5). I could not verify it.
5. The staging steps in `STAGING_TEST_PLAN.md` marked **gate** are done (Postgres driver, Razorpay test mode, email and the real schedulers are still unexercised by any automated run).

**Merging to `main` and launching to merchants remain separate decisions** with the conditions in the earlier version of this report (section 6 and `PRODUCTION_ENV_CHECKLIST.md`).

## 2. What changed on this branch

| Area | Change |
|---|---|
| Migrations | Duplicate version `202611290001` resolved by renaming `…security_hardening.sql` → `202611290003_…` (content unchanged). New `202612040003_trial_events.sql`. `202612040002_kpi_views.sql` made re-runnable (`DROP VIEW IF EXISTS` before create). |
| Trial identity | Start now requires a **proven storefront** (authenticated sync). GSTIN became a **soft** claim that can no longer block anyone. Proof (`lastSyncedAt`) is cleared when store host or credentials change. |
| Trial records | `trial_events` written in the same transaction as the trial start; `kpi_trial_funnel` rebuilt on it so cohorts survive organisation deletion. |
| Config safety | `CRON_SECRET` required (≥ 32) in every production mode; `/api/health/ready` returns 503 `CONFIG_INCOMPLETE` when required vars are missing (`/api/health` stays a 200 liveness probe); `TRIAL_CLAIM_HMAC_KEY` mandatory in commercial mode. |
| Webhook worker | Failure bookkeeping can no longer abort the rest of a batch; new bounded `drainWebhookQueue` used by the cron endpoint; `WEBHOOK_WORKER_BATCH_LIMIT`, `WEBHOOK_WORKER_BUDGET_MS`. |
| Legal | Visible DRAFT banner on all six `src/legal/*.md` files (HTML marker kept). No compliance claim was added. |
| Tests/tools | `server/migrations.test.ts`, `server/webhookDrain.test.ts`, updated `trial.lifecycle.test.ts` and `openAccess.test.ts`; plain-Node harnesses under `scripts/dev/`. |

## 3. Honest test status

### 3.1 What actually ran (and passed)

| # | Check | Result |
|---|---|---|
| 1 | All 13 migrations applied on a **clean PostgreSQL 16.15**, 30 public tables, all with RLS enabled | Pass |
| 2 | Same 13 migrations applied again in order (idempotence) | Pass (after the F1b fix; it failed once before the fix, see F1b) |
| 3 | Migration order independence: renamed file applied in the old and new position → identical schema (only random `pg_dump` tokens differ) | Pass |
| 4 | Real-PostgreSQL wire-protocol harness `scripts/dev/trialDbCheck.mts`, run twice on a fresh DB: **23 checks** — atomic start, 20 concurrent connections → exactly 1 winner, 15 racing rounds with no deadlock, injected failure leaves zero claims, soft GSTIN claim, key rotation with and without `PREVIOUS`, KPI cohort survives tenant deletion | 23/23 pass, both runs |
| 5 | In-memory harness `scripts/dev/trialChecks.mts`: **36 checks** — lifecycle, reminders day 7/12/14 sent once, day-15 downgrade, repeated cron, email retry and per-tenant isolation, failed/abandoned payment keeps the trial, paid control still goes to grace | 36/36 pass |
| 6 | Webhook harness `scripts/dev/webhookChecks.mts`: **10 checks** — drain 45 events in one call, budget respected, duplicate delivery, retry → dead-letter, no re-claim of dead letters, one job's DB failure does not abort the batch, lease expiry re-claims it | 10/10 pass |
| 7 | Env validator executed: `CRON_SECRET` and `TRIAL_CLAIM_HMAC_KEY` (commercial mode) reported missing/short/ok correctly; not required in open-access mode | 4/4 pass |
| 8 | **Tenant isolation at DB level** with a non-owner, non-bypass role: no tenant set → 0 rows; tenant A sees only A; A updating/deleting B's rows touches 0; cross-tenant insert rejected by policy; `trial_claims`/`trial_events` invisible | Pass |
| 9 | `anon` and `authenticated` have **no** privileges on `trial_claims`, `trial_events` and the four `kpi_*` views; they cannot execute the RLS helper (fail closed) | Pass |
| 10 | **Backup and restore**: `pg_dump -Fc` → `pg_restore` into a new DB; row counts, RLS flags (30), policies (24) and views identical | Pass |
| 11 | **Account deletion / retention (DB level)**: deleting tenant A removed its orders, audit rows and subscription, left tenant B intact, **kept** `trial_claims` and `trial_events`, KPI cohort unchanged | Pass |
| 12 | `tsc --noEmit` on the project, filtered to the files I changed, ignoring errors caused by uninstalled packages | No semantic errors in changed files. **Not a substitute for lint.** |

### 3.2 What ran in GitHub Actions (PR #2, run 47376372092, commit `c2e53e1`)

Gitleaks, `npm ci`, environment-schema validation, `tsc` lint, vitest (34 files, 168 tests, in-memory store, supertest HTTP routes) and `vite build` all executed and passed. `audit:prod` executed and failed (section 1). The first CI run on this PR (47375996023) failed two tests; both are fixed (F16).

### 3.3 What still has NOT run

| Check | Status | Reason |
|---|---|---|
| Real PostgreSQL driver (`pg` pool), RLS through the app, concurrent webhook workers against Postgres | **NOT RUN** | CI uses the in-memory store. The Postgres paths were exercised only by my plain-Node harness against a scratch PostgreSQL 16 (section 3.1). |
| `npm run smoke` against a deployment | **NOT RUN** | No deployment (by instruction). |
| Billing UI in a browser, Razorpay test or live, real email delivery | **NOT RUN** | Needs staging. |
| Vercel cron and the GitHub `scheduled-jobs.yml` worker | **NOT RUN** | The workflow file triggers only on a schedule/dispatch; needs `APP_URL` and `CRON_SECRET` secrets and a deployment. |
| App-level backup feature, full `DELETE /api/account` flow, buyer data export | **NOT RUN** | DB-level equivalents ran (3.1 rows 10–11). |

## 4. Findings

Severity scale: **Critical** (data loss/security breach/legal exposure certain), **High** (a real tenant or business is harmed under normal use), **Medium** (harm needs a trigger or is limited), **Low**.

### F1 — Duplicate migration version `202611290001`
- **Severity:** High (ordering ambiguity; a migration runner can reject or silently record only one of the two).
- **Evidence:** two files shared the prefix `202611290001` (`…harden_supabase_api_access.sql`, `…security_hardening.sql`).
- **Fix applied:** `git mv` of `security_hardening` to `202611290003_security_hardening.sql`; doc references updated; `server/migrations.test.ts` asserts unique, sorted, correctly named versions. Content untouched; it only depends on tables from earlier files.
- **Test performed:** applied on clean PG 16 with the file in the old and new position and compared `pg_dump` schemas; checked uniqueness (`ls | cut -c1-12 | sort | uniq -d` = 0); re-applied the file on a populated DB.
- **Test result:** schemas identical; 0 duplicates; re-apply OK. `migrations.test.ts` itself not run (no vitest).
- **Remaining risk:** resolved by evidence, see section 7.3. No new migration and no history change are needed.

### F1b — `202612040002_kpi_views.sql` not re-runnable after `…0003`
- **Severity:** Low.
- **Evidence:** re-applying 0002 after 0003 failed: `cannot drop columns from view`.
- **Fix applied:** `DROP VIEW IF EXISTS public.kpi_trial_funnel;` then `CREATE VIEW`. First-time result is identical.
- **Test performed / result:** fresh apply of all 13, then re-applied all 13 in order: no failures.
- **Remaining risk:** none known. (This edits a file already on `main`; Supabase does not checksum migrations, but if your tooling does, expect a notice.)

### F2 — `TRIAL_CLAIM_HMAC_KEY` mandatory in commercial production
- **Severity:** High if missing (trial-abuse protection would silently depend on a weak or shared key).
- **Evidence:** `server/env.ts` `findMissingProductionServerVars` requires ≥ 32 chars when `openAccessMode` is false; `server/trial.ts` has no fallback key; start route answers 503 `TRIAL_UNAVAILABLE`; `trialsEnabled` is false without it.
- **Fix applied:** (earlier turn) mandatory with no fallback; (this turn) assertion added to `openAccess.test.ts`.
- **Test performed:** executed the validator for missing / `short` / 40-char / open-access.
- **Test result:** 4/4 pass as a plain script; the vitest version has not run.
- **Remaining risk:** the key is a pure secret; losing it makes old claims unmatchable (same as dropping it). Store it in the secret manager and in an offline backup.

### F3 — Key rotation via `TRIAL_CLAIM_HMAC_KEY_PREVIOUS`
- **Severity:** Medium.
- **Evidence:** `trialClaimVariants` returns current + previous + legacy hashes; lookups check all, new claims store the current.
- **Fix applied:** none needed in logic; test coverage extended.
- **Test performed:** real PG: start under K1; switch to K2 with `PREVIOUS=K1` → same storefront still blocked, new identity stored under K2; then drop `PREVIOUS` → K1-era claim no longer matches.
- **Test result:** pass (and the last step demonstrates the known hazard on purpose).
- **Remaining risk:** removing a previous key reopens trials for claims made under it. Keep old keys until all matching claims are re-keyed or expired (documented in `docs/TRIAL_LIFECYCLE.md`). There is no automatic re-keying job.

### F4 — Missing `CRON_SECRET` silently disabled all scheduled jobs
- **Severity:** High (billing reminders, trial downgrade, retention purge and webhook worker would simply never run; every cron route answered 503 into the void).
- **Evidence:** `requireCronSecret` returns 503 when unset; `/api/health` used to return 200 regardless (and still does, deliberately).
- **Fix applied:** `CRON_SECRET` (≥ 32) required in every production mode. Missing variables are named in startup logs (an existing test asserts this), cron routes answer 503 (so the scheduler's `curl --fail` run goes red), and a new `GET /api/health/ready` returns 503 `{ok:false, code:'CONFIG_INCOMPLETE'}` (no names in the body). `/api/health` itself stays a 200 liveness probe. My first version made `/api/health` return 503; two existing tests and the Docker `HEALTHCHECK` depend on 200, and CI caught it (F16). `scripts/checkEnv.ts` updated.
- **Test performed:** executed the validator locally; vitest in CI exercises `/api/health` (200 with missing variables) and `/api/health/ready` (503 with missing production variables, 200 when configured) and cron 401/503 behaviour over HTTP.
- **Test result:** pass in CI (168 of 168).
- **Remaining risk:** nothing pages you automatically. Point an external uptime monitor at `/api/health/ready`; `/api/health` alone will stay green with a broken configuration. `assertProductionStartupConfig` is only enforced in tests; at runtime a missing value is reported by health and logs, not by refusing to boot.

### F5 — Trial-claim ownership: anyone could block a real organisation
- **Severity:** High. The original design reserved a typed **GSTIN** and **store host**. Both are public or guessable, so a hostile user could type a competitor's GSTIN or store domain and permanently block that competitor's free trial.
- **Evidence:** `collectTrialIdentity` took any integration with `status !== 'INACTIVE'`, and the credentials handler preserved `lastSyncedAt` across host changes.
- **Fix applied:** storefront counts only if `provider ∈ {shopify, woocommerce}`, `status = ACTIVE` and `lastSyncedAt` is set (set only after an authenticated sync). Handler now sets `lastSyncedAt = null` when host or credentials change. GSTIN is a **soft claim**: recorded only if free, never blocks. Courier hosts never count. UI text updated.
- **Test performed:** real PG and in-memory harness: two tenants proving the same store → one wins; same GSTIN with own proven store → both start; owner-account reuse blocked; vitest cases for GSTIN-only, unsynced store and courier-only → 422.
- **Test result:** harness pass; vitest cases written but **not run**.
- **Remaining risk:** (a) GSTIN is never verified against the GST portal (needs a paid GSP API and your approval). (b) Holding a working API token proves *control*, not legal ownership. (c) A person can create unlimited free dev stores and Google accounts to take repeat trials — accepted residual abuse; mitigations are the per-owner claim, rate limits and the KPI view for spotting it. (d) A merchant who changes store hosts keeps the old host claim (intended).

### F6 — KPI cohorts shrank when an organisation was deleted
- **Severity:** Medium (the six-month beta decisions would be made on a quietly shrinking denominator).
- **Evidence:** `kpi_trial_funnel` was built from `subscriptions`, which cascades on tenant deletion.
- **Fix applied:** `trial_events(tenant_id uuid, event, plan_id, occurred_at, ends_at)` — no FK, no PII, RLS on, anon/authenticated revoked, backfilled from existing `trial_started` markers; written inside `startTrialInTx`; view rebuilt with a `deleted_before_outcome` bucket.
- **Test performed:** real PG: delete a trialing tenant, compare view before/after.
- **Test result:** `trials_activated` unchanged (9 → 9), `deleted_before_outcome` 0 → 1. Pass.
- **Remaining risk:** the *outcome* of a deleted trial is unknowable; it sits in its own bucket. The retained row is pseudonymous (random tenant UUID) but is still a record about a deleted organisation: disclose it and set a retention period (F13).

### F7 — Webhook processing capacity, retry and dead-letter
- **Severity:** Medium.
- **Evidence:** claim is `FOR UPDATE SKIP LOCKED` with a 60 s lease; exponential backoff (5 s doubling, capped at 3600 s); `DEAD_LETTER` after `maxRetries` (default 5) with audit entry; RBAC retry endpoint; idempotent ingest by `(tenant, source, externalEventId)`. Cron endpoint processed **20 events per call**; the scheduler is a GitHub Actions workflow every 5 min (best effort, can be delayed or skipped) and Vercel cron (`vercel.json`) has only daily jobs.
- **Fix applied:** `drainWebhookQueue` (batches until short batch or time budget; defaults 20/batch, 20 s; clamped to 200/50 s) used by the cron route.
- **Test performed:** `webhookChecks.mts` (10 checks) incl. 45-event backlog, budget cut-off, duplicates, poison event → dead letter after 3 tries, dead letters never re-claimed.
- **Test result:** 10/10 pass on the in-memory store; the Postgres claim SQL was **read, not executed** with concurrent workers here.
- **Remaining risk:** sequential processing; throughput is bounded by processing time × budget per trigger. With a 5-minute trigger, a sustained rate above roughly (batch size × batches per 20 s) per 5 minutes would build a backlog. If a process **crashes** mid-job (before the failure handler runs) the retry counter does not advance, so a crash-inducing payload could loop; the 60 s lease prevents tight looping but not repetition. There is no alert when dead letters appear — add one (see beta plan). Real-time ingest does not process inline on serverless.

### F8 — A failed status write aborted the rest of a webhook batch
- **Severity:** Medium.
- **Evidence:** the `catch` block called store methods without protection; one DB error escaped `runWebhookWorkerBatch`, leaving later jobs leased but unprocessed.
- **Fix applied:** bookkeeping wrapped; failures are logged (`webhook.worker.bookkeeping_failed`) and the loop continues; the job is re-claimed after its lease.
- **Test performed / result:** harness injected two failing writes for one job: the other 5 processed; the job was re-claimed and finished. Pass.
- **Remaining risk:** if the processed-status write fails *after* orders were appended, the job reruns; `appendRiskIndexOrders` must be idempotent per order id (read in design, not asserted by a test here).

### F9 — Project CI gates not run
- **Severity:** High as a process gate (not a code defect).
- **Evidence:** section 3.2.
- **Fix applied:** none possible in this sandbox. Exact failure reported; no incomplete type-check was presented as a CI result.
- **Test result:** not run.
- **Remaining risk:** until CI is green, any lint/test/build break (including in the new vitest files) is undetected.

### F10 — Runtime tenant isolation relies on application scoping
- **Severity:** Medium (defence-in-depth gap, not an observed leak).
- **Evidence:** the backend connects as the database owner, which bypasses RLS; RLS policies and `withTenantTx` are a second layer that only applies to non-owner roles. DB-level tests (3.1 rows 8–9) show the policies themselves are correct and that `anon`/`authenticated` are denied outright.
- **Fix applied:** none (changing the DB role model is outside scope and risky).
- **Test performed:** see 3.1.
- **Remaining risk:** a missing `tenantId` filter in a future query would leak across tenants. Mitigation: code review rule, and the optional later step of connecting the API as a non-owner role. Cross-tenant HTTP tests were **not run** here; run them in staging (STAGING_TEST_PLAN T12).

### F11 — Legal text marked as final-looking
- **Severity:** Medium (legal exposure from presenting unreviewed text as authoritative).
- **Evidence:** only an invisible HTML comment marked the six documents as needing review.
- **Fix applied:** visible DRAFT banner in each; no statement of legal compliance exists in the files (searched); existing test still requires the HTML marker.
- **Test performed:** searched `src/legal` for compliance claims and inspected the renderer supports `>` blocks.
- **Test result:** none found / supported. UI render not visually checked.
- **Remaining risk:** counsel must review (DPDP Rules 2025 phase-in, SPDI Rules in the interim, GST, consumer-protection and ToS terms). RTOIQ must not be described as "legally compliant" anywhere until then.

### F12 — Failed or abandoned upgrade payments during a trial
- **Severity:** High if mishandled (a trialing merchant could be downgraded early or granted grace they are not owed).
- **Evidence:** webhook events `payment.failed`, `subscription.pending/halted/cancelled/completed` on a `TRIALING` row are recorded but keep `TRIALING`.
- **Fix applied:** (earlier turn) `trialPreservedEvents` guard in `processRazorpayWebhook`.
- **Test performed:** in-memory harness with simulated payloads, plus a control showing a *paid* subscription still enters `GRACE_PERIOD`.
- **Test result:** pass.
- **Remaining risk:** successful payment conversion and the real Razorpay checkout were not run (the invoice-PDF dependency was stubbed). Run both in Razorpay **test mode** on staging.

### F13 — Data retained after account deletion
- **Severity:** Medium (disclosure/legal).
- **Evidence:** `trial_claims` (HMAC hashes of owner uid, store host, GSTIN) and `trial_events` survive tenant deletion by design; verified at DB level.
- **Fix applied:** documented in `docs/TRIAL_LIFECYCLE.md`; legal drafts unchanged (counsel to decide wording and retention period).
- **Remaining risk:** no automatic expiry of these rows exists. Decide a retention period with counsel and add a purge job (post-beta).

### F14 — Authentication, session and abuse controls (review, no code change)
- **Severity:** Informational / Medium where noted.
- **Evidence (code read):** Firebase ID-token verification with optional revocation check (`FIREBASE_AUTH_CHECK_REVOKED`) and a per-user `revokedBefore` cut-off; MFA enforceable per tenant (`requireMfa`); App Check optional; general, auth, checkout, email and webhook rate limiters backed by a shared (Postgres) driver, configurable by env; helmet with CSP and HSTS in production; 31 audit-log call sites in `app.ts`; trial start is `OWNER`-only.
- **Test performed:** read-only review; no HTTP tests (no packages).
- **Remaining risk:** **password policy is controlled in the Firebase console, not in this repo — not verified here.** Confirm minimum length, email-verification enforcement and MFA enrolment there. Confirm `FIREBASE_AUTH_CHECK_REVOKED` is set deliberately for commercial mode. Rate-limit values are defaults; tune from beta data.

### F15 — CI job 145177572564 failed: Gitleaks `Resource not accessible by integration`
- **Severity:** High as a gate (the secret scan, and every step after it in the job, never ran).
- **Evidence:** `.github/workflows/ci.yml` had no `permissions:` block, so `GITHUB_TOKEN` used the repository default (restricted). `gitleaks/gitleaks-action@v2` lists the pull request's commits through the API and received HTTP 403. The log shows an API `HttpError`, not a scan result.
- **Fix applied:** workflow-level `permissions: contents: read, pull-requests: read` and `GITLEAKS_ENABLE_COMMENTS: 'false'`. Least privilege: no write scope is granted, and comments (the only write the action does) are off. YAML validated by parsing.
- **Test performed:** YAML parse only. The workflow itself **has not run**; that needs GitHub.
- **Test result:** parses; effect unverified until the next CI run.
- **Second, real finding (found by reading the logs of the failed `main` run 47364386451, job 145150117046):** Gitleaks rule `generic-api-key` flagged `server/trial.lifecycle.test.ts:9` in `4d6af73`: a fake AES key used as a unit-test fixture. It is not a real secret, but it turns CI red. The same pattern appeared on 7 more added lines (`scripts/dev/*.mts`, the lifecycle test) in `3c9646f` and `23c38c3`. Fix: fixtures are now assembled at runtime (identical values, no literal in source). Because Gitleaks scans each commit's patch, earlier commits still contain the literals, so `.gitleaksignore` lists those exact fingerprints (commit:file:rule:line) and nothing broader.
- **Correction to an earlier statement:** I said Gitleaks would scan all history and flag the Firebase web key. That was wrong: the action scans only the commits in the push or pull request (`--log-opts=-1` on push), and earlier `main` runs passed with the Firebase key present. F-10 (Firebase web key) therefore does not break CI; it remains an open console-restriction item.
- **Test result:** my local approximation of the rule reproduced the real finding exactly (`trial.lifecycle.test.ts:9`) before I used it for the other lines; the real Gitleaks binary was not available, so this is **not** a scan result.
- **Remaining risk:** every step after Gitleaks (`npm ci`, lint, tests, build) has been skipped in all runs so far, so those gates are still unproven.

### F16 — First real CI run: two failing tests, both fixed
- **Severity:** Medium (red CI; one was a regression I introduced).
- **Evidence:** run 47375996023, job 145191115792: (1) `openAccess.test.ts` test 5 expects `/api/health` = `200 {"ok":true}` even when production variables are missing; my earlier change made it 503. (2) `trial.lifecycle.test.ts` "pure helpers" built its fixture without `currentPeriodStart`/`currentPeriodEnd`, so `dueTrialReminders` correctly returned `[]` and the test failed (and its first assertion had been passing by accident).
- **Fix applied:** (1) `/api/health` restored to pure liveness; configuration failures moved to the new `/api/health/ready`, with assertions added (existing assertions untouched). (2) fixture corrected plus an end-of-trial assertion added. No test was removed or weakened.
- **Test performed / result:** CI run 47376372092 on `c2e53e1`: 34 files, 168 of 168 pass.
- **Remaining risk:** none known.

### F17 — Production dependency audit fails (2 high advisories)
- **Severity:** High as a gate; actual exposure not assessed.
- **Evidence:** `npm audit --omit=dev --audit-level=high`: `dompurify <3.5.0` (GHSA-hrxw-jjj6-2g2j, installed 3.4.18, pulled in by `jspdf` which allows `^3.3.1`) and `websocket-driver <=0.8.1` (three DoS advisories, installed 0.8.0, pulled in through `faye-websocket` by the Firebase packages). Both "fix available via npm audit fix". `package.json`/`package-lock.json` are identical to `main`.
- **Fix applied:** **none.** The sandbox has no npm registry access and a lockfile must not be edited by hand.
- **Remaining risk:** open. Reachability not analysed: DOMPurify's bypass concerns the `SAFE_FOR_TEMPLATES` option; websocket-driver is a denial-of-service issue in a realtime client library. Treat both as real until the update lands.

## 5. Reviewed against the Phase 4 list

| Area | Evidence | Status |
|---|---|---|
| Authentication / password policy | Firebase; policy lives outside the repo | **Unverified** — check console |
| Session security | Token verification, revocation cut-off, optional revoked-check | Reviewed in code |
| Rate limiting | Five limiters, shared store | Reviewed in code; not load-tested |
| Tenant isolation | DB-level proven (rows 8–9); app-level not exercised | Partly verified |
| GSTIN / store verification | F5 | Store: proven by sync. GSTIN: unverified |
| Buyer data access / deletion | `docs/BUYER_DATA_REQUESTS_SOP.md` (manual SOP) | Process exists; not exercised |
| Retention | Retention purge cron + `docs/DATA_RETENTION.md`; F13 | Partly verified |
| Encryption / HMAC key management | AES keys via `ENCRYPTION_KEY(_PREVIOUS)`; HMAC key F2/F3; `docs/SECRET_ROTATION.md` | Reviewed |
| Audit logging | Trial start audit is best-effort (a failed audit write never blocks or reverses the trial) | Reviewed |
| Privacy policy / ToS / DPA / subprocessors / breach response | Drafts in `src/legal`, `docs/INCIDENT_RESPONSE.md`, `docs/LEGAL_REVIEW_CHECKLIST.md` | **Draft — needs counsel** |

## 6. Files

New: `docs/audit/FINAL_PRELAUNCH_AUDIT.md`, `STAGING_TEST_PLAN.md`, `PRODUCTION_ENV_CHECKLIST.md`, `KNOWN_LIMITATIONS.md`, `SIX_MONTH_BETA_PLAN.md`; `supabase/migrations/202612040003_trial_events.sql`; `server/migrations.test.ts`; `server/webhookDrain.test.ts`; `scripts/dev/webhookChecks.mts`.
Changed: `server/{app,env,trial,trialStartPg,storePg,storeMemory,billing}.ts`, `server/jobs/{webhookWorker,billingMaintenance}.ts`, `server/{trial.lifecycle,openAccess}.test.ts`, `scripts/{checkEnv.ts,dev/trialChecks.mts,dev/trialDbCheck.mts}`, `src/components/BillingSettingsPanel.tsx`, `src/legal/*.md` (banner), docs and `.env.example`, migrations 0002 (re-runnable) and the 0003 rename.

## 7. Release-gate review (CI, exceptions, migration history, security)

### 7.1 Pull request and CI
- **PR #2** (draft): `prelaunch/final-audit` → `fix/trial-review-4d6af73`. Opened with the REST API; not merged.
- **Trigger confirmed:** `ci.yml` runs on `pull_request` with no base-branch filter, so a PR into a non-`main` base does trigger it. It runs on `push` only for `main`/`master`, which is why pushes to the audit branch alone never produced a run.
- **Runs:** 47375996023 (head `9d14945`): Gitleaks/`npm ci`/lint passed, **tests failed**, build and audit were *skipped* (not passes). 47376372092 (head `c2e53e1`): every step passed except `audit:prod` (F17).
- **Registry access:** worked in GitHub Actions. The sandbox's own `ENOTFOUND registry.npmjs.org` remains, which is why F17 could not be fixed locally.
- **Gitleaks behaviour on this PR (from the log):** scanned `23c38c3^..c2e53e1` (4 commits), found exactly 2 findings, skipped both by fingerprint, "no leaks found".

### 7.2 `.gitleaksignore` — all eight entries
Rule for all: `generic-api-key`. Every value was read at the exact commit and checked (entropy 4.0–4.5, recognisably sequential patterns such as `1122334455…` / `0123456789abcdef`, descriptive words like "test", "vitest", "rotated"). None of the values appears in any non-test file at `HEAD` (including `.env.example` and docs), and the five files that held them now build the values at runtime.

| # | Commit (full) | File:line | What the value is | Why safe to ignore |
|---|---|---|---|---|
| 1 | `4d6af73941547ac8f42fbb9d573666424a4b84ba` | `server/trial.lifecycle.test.ts:9` | 64-hex fake AES key (`1122…eeff` ×2) | Unit-test fixture, identical to the value already used by 11 other pre-existing test files; real finding on the `main` run 47364386451 |
| 2 | `3c9646fc0909ad5389414052ea6a32a54f3d2281` | `scripts/dev/trialChecks.mts:7` | same fake AES key | Local harness fixture |
| 3 | `3c9646f…` | `scripts/dev/trialChecks.mts:8` | `trial-claim-test-key-…-current` (45 chars) | Descriptive HMAC fixture for the harness |
| 4 | `3c9646f…` | `scripts/dev/trialDbCheck.mts:10` | same HMAC fixture | Local real-Postgres harness |
| 5 | `3c9646f…` | `scripts/dev/trialDbCheck.mts:11` | same fake AES key | Local real-Postgres harness |
| 6 | `3c9646f…` | `server/trial.lifecycle.test.ts:47` | `vitest-trial-claim-key-…` (39 chars) | vitest fixture set in `beforeEach` |
| 7 | `23c38c35fe6693fe30161457c3c1818298f9e176` | `scripts/dev/trialDbCheck.mts:134` | `rotated-trial-claim-key-K2-…` (43 chars) | Rotation-test fixture |
| 8 | `23c38c3…` | `scripts/dev/webhookChecks.mts:4` | same fake AES key | Local harness fixture |

- **Could any entry conceal a real credential?** Not on the evidence: each fingerprint is pinned to one line in one commit, so it cannot hide any other line, later edit or file; the values are recognisably synthetic; none is referenced by deployment config or docs.
- **Not provable from here:** that your *production* `ENCRYPTION_KEY` and `TRIAL_CLAIM_HMAC_KEY` are not one of these fixtures. They obviously should not be; confirm when you set them.
- **Exercised vs not:** entries 7 and 8 were exercised by CI run 47376372092 (skipped by fingerprint). Entries 1–6 relate to `4d6af73`/`3c9646f`, outside this PR's scan range; they are only used when PR #1's range is scanned (2–6) and probably never again (1, because `main`'s push scan already happened). After PR #1 turns green, entries Gitleaks never used can be deleted.
- No wildcard, path-wide or rule-wide allowlist exists or was added.

### 7.3 Migration history (read-only evidence)
Method: read-only Supabase metadata calls on the single project in the connected account (`list_projects`, `list_migrations`, `list_tables`, `get_advisors`). No SQL was executed, no migration applied, no row contents read. I cannot tell whether that project is your production database (it is the only project; it holds a few live-looking rows), so I treated it as production and kept to metadata.

| Question | Evidence | Answer |
|---|---|---|
| Which environments may have recorded the old version `202611290001`? | The project's history has **3** entries with generated timestamp versions: `20261129064308 harden_supabase_api_access`, `20261129065055 fk_indexes_rls_perf`, `20261129065116 users_policy_initplan`. None uses a filename version. The repo has no `supabase/config.toml` and its documented procedure (`docs/DEPLOYMENT_GUIDE.md`) is a `psql -f` loop, which writes no history. Both `202611290001` files were added in the same commit `b97b272`. | In that project, **none**: the rename cannot collide with a recorded version. Other environments (staging, local) cannot be inspected from here; they matter only if they used the Supabase CLI, which the repo does not configure. |
| Did `security_hardening` actually run? | `list_tables`: all 28 public tables have RLS on, including `billing_checkout_sessions`, `invoice_sequences`, `rate_limit_buckets`, `stream_tickets` and `plans`. `get_advisors` reports exactly those four tables as "RLS enabled, no policy" (the intended deny-all state this file creates). | **Its effect is present.** Whether it ran as that file or equivalent SQL is not recorded (it is not in the history). Its REVOKE statements could not be inspected with the tools used. |
| Is a new migration needed? | The file is idempotent: I re-applied all 13 migrations in order on a scratch DB with no errors and an identical schema. | **No.** If you want certainty about the REVOKEs, re-running `202611290003_security_hardening.sql` is harmless, but I did not do it. |
| Does the edited KPI migration (`202612040002`) cause checksum problems? | No supported workflow in the repo checksums files: the documented loop does not, and dashboard/MCP application records timestamp versions and statements, not file hashes. `202612040001–0003` are **not applied** in that project (`trial_claims` is absent), so no environment I can see has run the old version of `0002`. | **No issue found.** If anyone adopts the Supabase CLI later, the project's history will not match filename versions regardless of this PR; reconcile with `supabase migration repair` first. I did not change any history. |
| Drift noticed | History contains `users_policy_initplan`, which has no file in the repo; the same policy is recreated in `202611290002_fk_indexes_rls_perf.sql`. | Probably folded into that file (inference, not proven). Low risk. |
| State of that project vs this branch | 28 tables = `main`'s older state; none of `trial_claims`, `trial_events`, the KPI views exist. | The three new migrations still have to be applied, first on staging. |

### 7.4 Webhooks, retries, idempotency (verified)
- vitest (CI, in-memory store): ingest idempotency by `(tenant, source, event id)`, backoff to `DEAD_LETTER` after 5 attempts, RBAC retry endpoint, cross-tenant dead-letter 403, and the new `webhookDrain.test.ts` (backlog drain, duplicates, dead-letter, no re-claim) all pass.
- My harness: bookkeeping failure on one job does not abort the batch; the job is re-claimed after its 60 s lease.
- **Not verified:** the Postgres `FOR UPDATE SKIP LOCKED` claim under concurrent workers.

### 7.5 Security verification: verified findings vs recommendations

**Verified (executed)**

| Area | Evidence |
|---|---|
| Cron authentication | vitest over HTTP in CI: missing/incorrect `CRON_SECRET` bearer → 401 on cron routes; unset secret → 503; startup validator requires ≥ 32 chars. |
| Application-level tenant scoping | Existing suites in CI (cross-tenant dead-letter 403, per-tenant SSE isolation, RBAC) pass; DB-level RLS tested with a non-owner role (A sees only A, cross-tenant UPDATE/DELETE touch 0 rows, cross-tenant INSERT rejected). This is not an exhaustive audit of every query. |
| HMAC key rotation | Real Postgres: key 1 claim still blocks after rotating to key 2 with key 1 as `PREVIOUS`; dropping `PREVIOUS` reopens the claim (documented hazard). vitest key-ring unit test passes in CI. |
| Trial claim retention | Real Postgres: `trial_claims` rows survive tenant deletion (by design). Contents: keyed hashes of owner uid, store host, GSTIN. |
| Trial event retention | Real Postgres: `trial_events` survives deletion; columns are `tenant_id` (random UUID), event, plan, two timestamps, no names/emails/hosts/GSTIN; RLS on; `anon`/`authenticated` have no grants; KPI cohort unchanged after deletion. |
| Webhook retries and idempotency | 7.4. |
| Public Supabase exposure | Supabase security advisor on the connected project: only 4 INFO items (the intended deny-all tables). No warnings or errors. |

**Not verified**

| Area | Why |
|---|---|
| **Firebase API-key restrictions** | The sandbox cannot reach Google (HTTP 000), and the Cloud Console is not accessible. Whether the key `firebase-applet-config.json` carries is limited to your domains and the Identity Toolkit/Firebase APIs is **unknown**. |
| Postgres concurrency of webhook claims; Razorpay/email/schedulers; browser UI | Need staging (section 3.3). |

**Recommendations (not findings)**
1. Restrict the Firebase web key (HTTP referrers: your production and staging domains; API restrictions: only the Firebase APIs you use) and keep it. Gitleaks does not flag it on PR/push scans.
2. Have counsel set a retention period for `trial_claims` and `trial_events` and disclose them in the privacy policy; then add a purge job.
3. Connect the API as a non-owner database role in a later release so RLS becomes a real second layer.
4. Add an external uptime monitor on `/api/health/ready` and an alert on dead-letter growth.
5. After PR #1 is green, prune unused `.gitleaksignore` entries.
6. Plan a one-time reconciliation of the project's migration history before ever adopting the Supabase CLI.

### 7.6 Final decision
**REQUEST CHANGES.** Required checks that executed and passed: Gitleaks, `npm ci`, lint, tests (168/168), build. Required step that executed and failed: dependency audit (F17). Migration risk is addressed by evidence (no new migration, no history change). Remaining owner actions: dependency update, Firebase-key restriction check, acceptance of `.gitleaksignore`, staging gates.

---

## 8. Second-pass update (2026-12-04) — dependency, Firebase, Vercel, runtime

Decision remains **not production-ready**; staging only.

- **F17 (audit:prod) — resolved on PR #3.** dompurify 3.4.18 → 3.5.1 and websocket-driver 0.8.0 → 0.8.3 via `npm audit fix --omit=dev` (no force, lockfile only). Full CI run 47380131189 on `c7ed261`: Gitleaks, npm ci, env schema, lint, tests (168/168), build, audit:prod all success. Not merged.
- **Firebase key:** same Firebase project (`careful-rex-spz3c`) used by RTOIQ and refund-analyser. Live probes show no HTTP-referrer restriction; an API allow-list appears configured. No private keys in either repo/history. Restriction awaits owner approval.
- **Vercel:** `www.rtoiq.com` serves the app, apex redirects to it; project `rtoi` probably owns the production deployment; production is an older build (no `/api/health/ready`). Unconfirmed without dashboard access.
- **New/open findings:** (F18) no non-owner runtime DB role, so RLS is not a runtime guard; (F19) `trial_claims` and `trial_events` have no retention window or purge; (F20) backup/restore and tenant tests only exercised on the in-memory store, not Postgres; (F21) three Vercel projects on one repo.
- Evidence and detail: `RTOIQ_DEPLOYMENT_READINESS.md` (second pass), checklist in `STAGING_RELEASE_CHECKLIST.md`.

**Decision: CONDITIONAL GO FOR STAGING. Not READY FOR PRODUCTION REVIEW** (no staging evidence; PRs unmerged).

---

## 9. Third-pass update (2026-12-04): staging readiness and security closure

Evidence: GitHub Actions `pg-verify` run 47388074212 (PostgreSQL 16.16 service container, scratch DB) and CI run 47388786391 on PR #4 (Gitleaks, npm ci, lint, 171/171 tests, build, audit:prod 0 vulnerabilities all success).

- **F18 (open, High): the runtime DB role is effectively the owner and RLS is not a working second layer.** `rtoiq_app` (NOBYPASSRLS) cannot run signup/login/trial start; `is_tenant_authorized()` recurses; in CI `backups` rows of another tenant were readable/updatable under that role, cause unexplained. App-level scoping is the only guard. Remediation in `RUNTIME_ROLE_DESIGN.md`.
- **F19 (mitigated in code, off by default): trial retention.** Opt-in purge for orphaned `trial_claims` (proposed 24 months) and old `trial_events` (36 months) with floors; 7 real-PG checks pass; counsel review pending (`TRIAL_RETENTION_PROPOSAL.md`).
- **F20 (partly closed): real-PostgreSQL verification.** Migrations apply cleanly; trial start 23/23; HMAC rotation PASS; pg_dump/pg_restore round trip identical (30 tables, 104 rows, 24 policies, 29 RLS tables). App-level backup restore, payments, email, Firebase sign-in, storefront sync and expiry NOT VERIFIED.
- **F21 (open): Firebase key** has no referrer restriction (observed); mapping and a staging-only validation plan written; nothing changed.
- **F22 (open): Vercel ownership** unconfirmed; checklist written.

**Decision: CONDITIONAL GO FOR STAGING.** Production NO-GO: runtime-role gap, missing staging evidence, unmerged PRs, counsel review outstanding.
