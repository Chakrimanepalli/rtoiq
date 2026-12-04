# RTOIQ — Final Pre-Merge and Production Readiness Audit

- **Date:** 2026-12-04
- **Branch audited:** `prelaunch/final-audit` (created from `fix/trial-review-4d6af73`, which was at `3c9646f`). `main` was not touched. Nothing was deployed. No production migration, production data or production environment variable was used or changed.
- **Auditor:** Claude (automated review and testing in an isolated sandbox)

## 1. Decision

> ## CONDITIONAL GO — for deployment to a **staging** environment only.
> ## NOT cleared to merge into `main` or to launch to merchants yet.

No defect found by this audit is left unfixed that would block *staging*. Merging and launching are blocked by one hard gate and a short list of conditions, because the project's own CI gates could not be run here (section 3). Claiming readiness without them would break the rule "do not claim a test passed unless it actually ran".

**Must happen before merging to `main`** (all must be true):

1. CI is green on this branch: the Gitleaks step (F15; decide on the Firebase key) then `npm ci`, `npm run lint`, `npm test`, `npm run build` (GitHub Actions is enough). I could not run them. Expect to fix small things the sandbox could not see (see 3.2).
2. Migrations are applied to a **staging** database in filename order (13 files, ending `202612040003_trial_events.sql`) and the staging migration history is checked for the renamed file (section 4, F1).
3. `docs/audit/STAGING_TEST_PLAN.md` is executed on staging and every row is recorded pass/fail, in particular the items marked **gate**.
4. Staging env vars match `docs/audit/PRODUCTION_ENV_CHECKLIST.md`, including `CRON_SECRET` (≥ 32 chars) and `TRIAL_CLAIM_HMAC_KEY` (≥ 32 chars).

**Must happen before launching to real merchants:**

5. Items 1–4 on the production-equivalent configuration, with `/api/health` returning 200 and an uptime monitor on it.
6. Qualified Indian legal counsel reviews `src/legal/*.md` (they carry a visible DRAFT banner now) and the points in `docs/LEGAL_REVIEW_CHECKLIST.md`; privacy policy discloses retained trial-abuse and KPI records (F6, F13).
7. Razorpay **test-mode** trial → upgrade, failed payment and abandoned payment flows have been run on staging (never charge real merchants to test).
8. A scheduler that actually runs `/api/cron/webhook-worker` at least every 5 minutes is confirmed on the chosen host (F7).

## 2. What changed on this branch

| Area | Change |
|---|---|
| Migrations | Duplicate version `202611290001` resolved by renaming `…security_hardening.sql` → `202611290003_…` (content unchanged). New `202612040003_trial_events.sql`. `202612040002_kpi_views.sql` made re-runnable (`DROP VIEW IF EXISTS` before create). |
| Trial identity | Start now requires a **proven storefront** (authenticated sync). GSTIN became a **soft** claim that can no longer block anyone. Proof (`lastSyncedAt`) is cleared when store host or credentials change. |
| Trial records | `trial_events` written in the same transaction as the trial start; `kpi_trial_funnel` rebuilt on it so cohorts survive organisation deletion. |
| Config safety | `CRON_SECRET` required (≥ 32) in every production mode; `/api/health` returns 503 `CONFIG_INCOMPLETE` when required vars are missing; `TRIAL_CLAIM_HMAC_KEY` mandatory in commercial mode. |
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

### 3.2 What did NOT run — exact reasons

| Check | Status | Reason |
|---|---|---|
| `npm ci` | **FAILED** | `getaddrinfo ENOTFOUND registry.npmjs.org` (sandbox has no npm registry access). Also printed "Exit handler never called". |
| `npm run lint` | **NOT RUN** | Needs `npm ci`. `tsc` without installed type packages is not equivalent and is not reported as a pass. |
| `npm test` (vitest, incl. the new `migrations.test.ts`, `webhookDrain.test.ts`, updated `trial.lifecycle.test.ts`, `openAccess.test.ts`) | **NOT RUN** | Needs `npm ci`. The new/changed vitest files have never executed. The plain-Node harnesses mirror their logic, but a harness pass is not a vitest pass. |
| `npm run build` | **NOT RUN** | Needs `npm ci` (vite, React). |
| `npm run smoke` | **NOT RUN** | Needs a deployed URL. |
| Real HTTP routes through Express, auth/OWNER permission checks, billing UI | **NOT RUN** | Express/supertest/Firebase packages unavailable. The OWNER guard on trial start was read in code, not exercised. |
| `/api/health` 503 path, cron HTTP authentication (401/503) | **NOT RUN over HTTP** | Same. Validator logic ran; the route itself did not. |
| Successful payment conversion, failed/abandoned payments with real Razorpay | **NOT RUN against Razorpay** | Only simulated webhook payloads in the in-memory harness; a PDF-invoice dependency was stubbed. |
| Email delivery (Resend) | **NOT RUN** | Retry behaviour tested with an injected failing sender only. |
| Vercel scheduled jobs, GitHub webhook-worker workflow | **NOT RUN** | No deployment. |
| App-level backup feature, full `DELETE /api/account` flow, buyer data export | **NOT RUN** | Needs the app. DB-level equivalents ran (rows 10–11). |

## 4. Findings

Severity scale: **Critical** (data loss/security breach/legal exposure certain), **High** (a real tenant or business is harmed under normal use), **Medium** (harm needs a trigger or is limited), **Low**.

### F1 — Duplicate migration version `202611290001`
- **Severity:** High (ordering ambiguity; a migration runner can reject or silently record only one of the two).
- **Evidence:** two files shared the prefix `202611290001` (`…harden_supabase_api_access.sql`, `…security_hardening.sql`).
- **Fix applied:** `git mv` of `security_hardening` to `202611290003_security_hardening.sql`; doc references updated; `server/migrations.test.ts` asserts unique, sorted, correctly named versions. Content untouched; it only depends on tables from earlier files.
- **Test performed:** applied on clean PG 16 with the file in the old and new position and compared `pg_dump` schemas; checked uniqueness (`ls | cut -c1-12 | sort | uniq -d` = 0); re-applied the file on a populated DB.
- **Test result:** schemas identical; 0 duplicates; re-apply OK. `migrations.test.ts` itself not run (no vitest).
- **Remaining risk:** an environment that already recorded `202611290001` for the *other* file may or may not have run `security_hardening` (history tables keep one row per version). **Before staging:** run `select version, name from supabase_migrations.schema_migrations order by 1;` and, if `security_hardening` was never applied, apply it. Because it is re-runnable, applying it twice is safe.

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
- **Evidence:** `requireCronSecret` returns 503 when unset; `/api/health` used to return 200 regardless.
- **Fix applied:** `CRON_SECRET` (≥ 32) required in every production mode; `/api/health` returns 503 `CONFIG_INCOMPLETE` listing the *names* (never values) of missing variables; `scripts/checkEnv.ts` updated.
- **Test performed:** executed the validator; asserted the startup assertion in code.
- **Test result:** validator pass. HTTP behaviour of `/api/health` **not exercised**.
- **Remaining risk:** the Docker `HEALTHCHECK` calls `/api/health`, so an incomplete config now marks the container **unhealthy** (intended, but an orchestrator may restart-loop it; it will not serve traffic correctly anyway). Vercel does not use the endpoint, so add an external uptime monitor on it. `assertProductionStartupConfig` is only enforced in tests; at runtime a missing value is reported by health and logs, not by refusing to boot.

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
