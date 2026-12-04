# RTOIQ — Vercel deployment readiness and pre-launch re-verification

Scope: RTOIQ only (`Chakrimanepalli/rtoiq`). The `refund-analyser` Vercel failures are in `VERCEL_FAILURE_INVESTIGATION.md`.
Date: 2026-12-04. Reviewed branch: `prelaunch/final-audit` @ `04d9957` (PR #2, draft, base `fix/trial-review-4d6af73`).
`main` is `4d6af73` and was not modified. No deployment, production migration, production env change or secret rotation was done.

## Decision

**RTOIQ: CONDITIONAL GO FOR STAGING** (preview/staging only). **Production: NO-GO.**
Reasons: the required CI job `verify` is not fully green (`npm run audit:prod` fails), the staging gate has not been run,
and Firebase key restrictions, backup/restore and counsel review are unverified. Not declared production-ready.

## 1. Actual repo and CI state (read from GitHub)

| Ref | Commit | CI `verify` | Where it fails | Vercel status |
|---|---|---|---|---|
| `main` | `4d6af73` | failure | Gitleaks (historic test-key fixtures) | success on 3 Vercel projects |
| `fix/trial-review-4d6af73` | `3c9646f` | failure | Gitleaks | success on 3 Vercel projects |
| `prelaunch/final-audit` | `04d9957` | failure | `audit:prod` only | success on 3 Vercel projects |

For `04d9957` (run 47377034623), actually executed and passed: Gitleaks, `npm ci`, env-schema validation, `npm run lint` (tsc), `npm test` (34 files, 168/168), `npm run build`.
**Failed:** `npm run audit:prod` — `dompurify <3.5.0` (via jspdf) and `websocket-driver <=0.8.1` (via faye-websocket); pre-existing, needs `npm audit fix` with registry access (not applied here).
Migration validation is covered by `server/migrations.test.ts` (ran in the 168) and by a local scratch-Postgres apply in earlier work; there is no separate migration CI job.
Skipped jobs are not counted as passed.

## 2. Vercel readiness checklist (from repo files; dashboard not readable from here)

| Item | Status | Evidence / gap |
|---|---|---|
| Correct GitHub repo connected | Likely yes | Vercel posts statuses on `Chakrimanepalli/rtoiq` commits. **Gap:** statuses come from **three** Vercel projects (`rtoiqq`, `rtoiq`, `rtoi`). Confirm which one serves `rtoiq.com` and disconnect/delete the stale two (duplicate cron/env surface). |
| Production branch | Unverified | Expect `main`; confirm in Settings → Git. |
| Preview deployments | Working | All three projects report success on feature branches. |
| Root directory | Unverified | Repo root has `package.json` and `vercel.json`; expect `./`. |
| Install / build / output | Matches repo | `vercel.json`: `installCommand: npm install`, `buildCommand: npm run build` (= `tsx scripts/buildSeoPages.ts && vite build`), `framework: null`. Suggest `npm ci` for reproducible installs once the lock is clean. |
| Node version | Gap | `engines.node = 24.x`; no `.nvmrc`. CI uses 24. Confirm Vercel project Node.js Version = 24.x. |
| Env vars separate prod vs preview | Unverified | Cannot read. Use `docs/audit/PRODUCTION_ENV_CHECKLIST.md`; preview must use a separate DB/Firebase project and test Razorpay/Stripe keys. |
| Required secrets present (names only) | Unverified | Must exist in Production scope: `CRON_SECRET` (≥32), `TRIAL_CLAIM_HMAC_KEY` (≥32, commercial mode), DB URL, encryption key, payment keys/webhook secrets, Firebase admin creds. The app fails readiness if missing (see below). |
| DB connectivity | Unverified on Vercel | Local scratch Postgres 16 only. Verify via `/api/health/ready` on staging. |
| Cron config and auth | Partly verified | `vercel.json` crons: retention-purge 02:00, billing-maintenance 02:30. Code enforces `CRON_SECRET` (min 32) in prod; tested in `openAccess.test.ts`. The 5‑minute webhook worker runs from GitHub Actions `scheduled-jobs.yml` (needs repo secrets `APP_URL`, `CRON_SECRET`; `curl --fail`). Not yet observed running. |
| Deployment health checks | Implemented | `/api/health` = liveness (200). `/api/health/ready` = 503 `CONFIG_INCOMPLETE` when required prod vars are missing. Point uptime monitoring at `/ready`, not `/health`. |

## 3. The 10 risks, rechecked against current code

| # | Risk | Status | Evidence | Remaining |
|---|---|---|---|---|
| 1 | Duplicate migration version / renamed history | Mitigated | 13 unique filenames; `security_hardening` renamed to `202611290003`; read-only Supabase history shows no collision and its effects present. | Adopting Supabase CLI needs history reconciliation first. |
| 2 | Edited KPI migration | Mitigated | `kpi_trial_funnel` now `DROP VIEW IF EXISTS` before create; no checksum workflow exists. | Trial migrations unapplied on the checked project; apply on staging first. |
| 3 | `TRIAL_CLAIM_HMAC_KEY` and rotation | Mitigated in code | Key ring with `_PREVIOUS` and legacy lookup; required ≥32 in commercial prod. | Rotation drill not executed on staging. |
| 4 | `CRON_SECRET` enforcement | Mitigated | Required in all prod modes; tests pass. | Confirm value set in Vercel + GitHub secret. |
| 5 | App-level tenant isolation (owner role bypasses RLS) | Open, by design | Tenant scoping in app code; RLS helper fails closed for anon/authenticated. | Needs a non-owner runtime role or an explicit cross-tenant test on staging. |
| 6 | Webhook retry/backlog | Mitigated | `SKIP LOCKED`, 60 s lease, backoff, DEAD_LETTER, bounded `drainWebhookQueue`; `webhookDrain.test.ts` passes. | No dead-letter alerting; observe in staging. |
| 7 | Trial claim retention / pseudonymous disclosure | Documented | HMAC-hashed claims; disclosure in draft legal docs. | Retention period and legal wording need counsel review. |
| 8 | Firebase API key restrictions | **Unverified** | Google network blocked here. Same key fingerprint also appears in refund-analyser history. | Owner must check referrer/API restrictions and App Check. |
| 9 | Trial event KPI retention | Mitigated | `trial_events` is PII-free, no FK, survives deletion; backfilled. | Retention window not defined. |
| 10 | Account deletion and backup/restore | Partly | Deletion paths and `deleted_before_outcome` covered by tests. | No backup/restore drill evidence. |

## 4. Issues (required per-issue fields)

**R1. `audit:prod` fails in CI.** Project RTOIQ · `prelaunch/final-audit` @ `04d9957` · Evidence: CI run 47377034623 · Root cause: vulnerable transitive `dompurify`, `websocket-driver` · Severity: High (blocks green CI) · Fix: `npm audit fix` with registry, re-run CI · Applied: No · Tests executed: CI step ran and failed · Remaining: CI not green.

**R2. Gitleaks fails on `main` and `fix/trial-review-4d6af73`.** Evidence: failing step in runs 47364386451 and 47372149039 · Root cause: historic fake-key fixtures; fixed only on `prelaunch/final-audit` (exact-fingerprint `.gitleaksignore`, 8 entries, all `generic-api-key`, test fixtures) · Severity: Medium · Fix: merge PR #2 after review · Applied: on audit branch only · Tests: Gitleaks passed on `04d9957` · Remaining: owner must accept the 8 ignores.

**R3. Three Vercel projects on one repo.** Evidence: commit statuses `Vercel – rtoiqq`, `Vercel – rtoiq`, `Vercel – rtoi` · Severity: Medium (config drift, duplicate crons/secrets) · Fix: keep one production project, remove others · Applied: No (cannot access Vercel) · Remaining: unknown which holds env vars.

**R4. Node 24 not pinned for Vercel.** Severity: Low–Medium · Fix: set Vercel Node 24.x, add `.nvmrc` · Applied: No.

**R5. Firebase key restrictions unverified (risk 8).** Severity: Medium · Owner action.

**R6. No staging verification yet.** Severity: High for production · Run `STAGING_TEST_PLAN.md`.

## 5. Not done / cannot be done from here
No Vercel dashboard or env read; no npm registry; no Google network; no production DB access; no deployment.
