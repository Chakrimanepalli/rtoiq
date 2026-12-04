# RTOIQ — Vercel deployment readiness and pre-launch re-verification

Scope: RTOIQ only (`Chakrimanepalli/rtoiq`). The `refund-analyser` Vercel failures are in `VERCEL_FAILURE_INVESTIGATION.md`.
Date: 2026-12-04. Reviewed branch: `prelaunch/final-audit` @ `04d9957` (PR #2, draft, base `fix/trial-review-4d6af73`).
`main` is `4d6af73` and was not modified. No deployment, production migration, production env change or secret rotation was done.

## Decision

**RTOIQ: CONDITIONAL GO FOR STAGING** (staging only; second pass 2026-12-04). **Production: NO-GO.**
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

---

# Second pass — 2026-12-04 (branch `fix/dependency-audit-4a`, PR #3 draft, head `c7ed261`)

Results are reported per area. Evidence is from GitHub Actions runs and read-only HTTP probes; nothing was deployed or changed in production.

## A. Dependency audit — RESOLVED IN CI (not merged)
- Before: 2 high advisories in prod deps. `dompurify` 3.4.18 (`<3.5.0`, SAFE_FOR_TEMPLATES bypass) is pulled in by `jspdf@4.2.1` (declares `^3.3.1`); `websocket-driver` 0.8.0 (`<=0.8.1`, memory exhaustion) comes from `faye-websocket@0.11.4` (declares `>=0.5.1`), required by `@firebase/database`. Both transitive, neither direct.
- Registry: dompurify latest 3.5.1, websocket-driver latest 0.8.3. Both are inside the existing semver ranges, so no `package.json` edit, no `--force`, no override was needed.
- Fix: `npm audit fix --omit=dev` run by npm in CI (lockfile not hand-edited). Commit `2788f31`: lockfile only, 6 insertions / 2 deletions: dompurify 3.4.18 → 3.5.1, websocket-driver 0.8.0 → 0.8.3.
- Verified: in the generating job, `npm ci`, lint, tests (34 files, 168/168), build, `audit:prod` (0 vulnerabilities). Independently, **PR #3 CI run 47380131189 on `c7ed261`: every step success** — Gitleaks, npm ci, env-schema, lint, tests, build, audit:prod.
- Feature risk: dompurify minor bump affects PDF export through jspdf; no test exercises PDF export. Manually generate one PDF report in staging.
- Remaining: PR #3 not merged (owner decision). The temporary diagnostic workflow was added and removed on the branch.

## B. Firebase security — PARTLY VERIFIED, owner action required
- Same Firebase project in both repos: `projectId careful-rex-spz3c` (same `appId`, `authDomain`, Firestore database id). The key is shared because both apps are the same Firebase web app; it appears intentional, not a copy of a different project. Different earlier key (`AIzaSyDXTF…nI40`) is the one refund-analyser refuses as leaked.
- Key fingerprint `AIzaSy…t3Pg` (masked). Live probes from a GitHub runner (no key printed):
  - Identity Toolkit accepted the key with **no referrer, an invalid referrer (`example.invalid`), rtoiq.com and the Firebase auth domain** alike (all HTTP 400 `INVALID_ID_TOKEN`, i.e. the key was accepted). **No HTTP-referrer application restriction is configured.**
  - Maps Geocoding with the key returned "This API key is not authorized to use this service or API… API restrictions", so **an API allow-list appears to be set**. I did not enumerate which APIs are allowed.
- Privileged credentials: none found. No `service_account`/`private_key` material in RTOIQ or refund-analyser tracked files or history (only the placeholder `FIREBASE_PRIVATE_KEY="-----BEGIN…\n...` in docs and regexes in tests). Gitleaks passes.
- Not verified: App Check enforcement, Firestore rules in the deployed project, OAuth client restrictions.
- Recommendation (needs your approval, **not done**): add HTTP-referrer restrictions (`rtoiq.com/*`, `www.rtoiq.com/*`, `careful-rex-spz3c.firebaseapp.com/*`, plus staging/preview hosts and `localhost` for dev) and confirm the API list is limited to Identity Toolkit/Secure Token/Firebase services you use. Changing a live key can break sign-in; test on staging first.

## C. Vercel configuration — PARTLY VERIFIED
Dashboard/API access is not available here; findings come from public probes and GitHub statuses.
- `rtoiq.com` → HTTP 308 to `https://www.rtoiq.com/` (served by Vercel). `www.rtoiq.com` is canonical and serves the app (`/api/health` 200). DNS: apex A `216.198.79.1`, `www` CNAME to apex. Nameservers: `dns-parking.com` (Hostinger).
- `www.rtoiq.com` serves the **same build (bundle `index-CpVeSmof.js`) as `rtoi.vercel.app`**, while `rtoiq.vercel.app` and `rtoiqq.vercel.app` return `DEPLOYMENT_NOT_FOUND`. This suggests project **`rtoi`** is the one holding the production deployment/domains. This is a hint, not proof (three projects build the same repo and would share a bundle hash). **Confirm in Dashboard → Domains.**
- Production is running an older build: `/api/health/ready` returns 404 on `www.rtoiq.com`, because that endpoint exists only on the unmerged branches.
- Note: refund-analyser's `vercel.json` redirects `www.rtoiq.com` → apex, the opposite of the live behavior, so that project must not have rtoiq.com attached (it would loop).
- From repo files (unchanged): production branch expected `main`; root `./`; install `npm install`; build `npm run build`; `engines.node 24.x`; crons retention-purge 02:00, billing-maintenance 02:30.
- Unverifiable here: production branch setting, root directory, Node version, preview config, env-var presence per scope. Owner checklist in `FINAL_ACTION_PLAN.md`. No project deleted, no domain changed.

## D. Runtime security
| Item | Result | Evidence |
|---|---|---|
| Application-level tenant scoping | Partly verified | `resolveTenantContext`/`tenantAuthz` on routes; backup/RBAC tests pass **against the in-memory store only** (`resetMemoryStoreForTests`). No Postgres-level cross-tenant test. |
| Runtime DB role | **Open** | No migration or doc creates a non-owner `NOBYPASSRLS` runtime role; the app uses whatever `DATABASE_URL` role it is given (owner by default), so RLS does not protect against an app bug. App-level scoping is the only runtime guard. |
| Trial claim retention | **Open** | `trial_claims` rows are kept indefinitely after deletion by design; no purge job or stated retention window in code or docs (docs say "list in Privacy Policy, get counsel's view"). |
| Trial event retention | **Open** | `trial_events` likewise indefinite, PII-free. Define a window (e.g. aggregate after N months) with counsel. |
| HMAC key rotation | Code verified | Key ring with `_PREVIOUS` and legacy lookup, tests pass. Rotation drill not run on staging. |
| Cron authentication | Verified in code/tests | `requireCronSecret` on all cron routes; `CRON_SECRET` ≥32 required in prod; `/api/health/ready` flags missing config. Live: not callable here. |
| Webhook idempotency | Verified in tests | Unique (tenant, source, externalEventId); `webhookDrain.test.ts`, `security.webhooks-billing.test.ts` pass. Not run against staging Postgres. |
| Backup and restore via the app | **Not verified end to end** | Routes `/api/backups` and `/api/backups/:id/restore` exist (pre-restore snapshot, audit log) and are tested on the in-memory store only. Needs staging run on Postgres with the real storage driver (`BACKUP_STORAGE_DRIVER`), plus a platform-level restore drill. |

## E. Staging readiness — NOT READY TO CLAIM
A full checklist is in `STAGING_RELEASE_CHECKLIST.md` (16 test rows, preconditions, exit criteria). No staging run exists, so every functional item (signup, sync, trial, payments, reminders, webhooks, deletion, restore) is **unverified**.

## Final decision (second pass)
**CONDITIONAL GO FOR STAGING.** CI is now green on PR #3 (`c7ed261`), but PR #3, PR #2 and PR #1 are unmerged, production still runs an older build, and there is no staging evidence. Not "READY FOR PRODUCTION REVIEW".

---

# Third pass — 2026-12-04 (branch `fix/staging-closure`, PR #4 draft; PR #3 dependency fix below it)

## Results by area
| Area | Result | Basis |
|---|---|---|
| 1. Dependency audit | **PASS (CI)** | PR #3 `c7ed261` and PR #4 `e0e97d7`: audit:prod 0 vulnerabilities, 171/171 tests. Unmerged. |
| 2. Firebase security | **NOT VERIFIED / action needed** | Usage mapped in `FIREBASE_USAGE_AND_VALIDATION.md`; no referrer restriction observed; no privileged credentials found; staging plan written, not run; nothing changed. |
| 3. Vercel configuration | **NOT VERIFIED** | Probable production project `rtoi`; exact deployment, Node version, env vars need the dashboard. Checklist in `VERCEL_OWNERSHIP_CHECKLIST.md`. |
| 4. Runtime security | **FAIL / open** | Non-owner role cannot run the app (RLS recursion, no-context paths, trial tables); `backups` cross-tenant visibility seen in CI and unexplained. Trial retention implemented opt-in (off). Backup/restore at platform level PASS on scratch; app-level restore NOT VERIFIED. |
| 5. Staging readiness | **Checklist ready; 8 of 16 rows PASS (several partial), 7 NOT VERIFIED, 1 FAIL** | `STAGING_RELEASE_CHECKLIST.md` section 4. |

## What changed in the repo (separate branch, no main, no merge)
- `supabase/roles/runtime_role.sql` (manual role), `supabase/roles/proposed_rls_helper_fix.sql` (proposal, scratch-only).
- `server/trialRetention.ts`, `purgeTrialRecords()` in both stores, nightly job hook: opt-in, default off.
- `scripts/dev/pgRuntimeRoleCheck.mts`, `pgRetentionCheck.mts`, workflow `.github/workflows/pg-verify.yml` (scratch DB; triggers only on pushes to this branch).
- Docs: `RUNTIME_ROLE_DESIGN.md`, `TRIAL_RETENTION_PROPOSAL.md`, `FIREBASE_USAGE_AND_VALIDATION.md`, `VERCEL_OWNERSHIP_CHECKLIST.md`.

## Decision
**CONDITIONAL GO FOR STAGING** (see `FINAL_ACTION_PLAN.md`). Production remains NO-GO.
