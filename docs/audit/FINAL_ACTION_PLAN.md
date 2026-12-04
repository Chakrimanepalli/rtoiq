# Final action plan (2026-12-04)

Two projects, two decisions, kept separate.

| Project | Decision |
|---|---|
| refund-analyser | **ROOT CAUSE IDENTIFIED** (esbuild `^0.25` direct dep vs vite 8 peer `^0.27 \|\| ^0.28`; fixed by merged `202ff1c`; Vercel success on `202ff1c`, `524261a`, `06e0de6`). Failed-deployment log text still not read. |
| RTOIQ | **CONDITIONAL GO FOR STAGING**; production **NO-GO** until CI is green and staging gate passes. |

Details: `VERCEL_FAILURE_INVESTIGATION.md`, `RTOIQ_DEPLOYMENT_READINESS.md`.

## Owner actions, in order

### refund-analyser
1. Paste the install log of the two failed deployments (or `npx vercel inspect <dpl> --logs`) to confirm the first `npm error` line. Also share Vercel Node.js Version, Install Command and Root Directory settings.
2. Fix its GitHub CI: regenerate `package-lock.json` with `npm install` on Node 24 so `npm ci` passes (`Missing: jwks-rsa@3.2.0 from lock file`); set CI Node to 24.
3. Restrict the Firebase API key (shared fingerprint with RTOIQ) in Google Cloud Console.

### RTOIQ
1. With registry access run `npm audit fix` on a branch (dompurify, websocket-driver); confirm `audit:prod` and full `verify` are green.
2. Review and accept (or reject) the 8 exact-fingerprint `.gitleaksignore` entries, then review and merge PR #2 yourself (not done by me).
3. In Vercel: identify the one project serving `rtoiq.com`; remove the other two (`rtoiqq`, `rtoi`); confirm production branch `main`, root `./`, Node 24.x; confirm Production vs Preview env vars are separate and contain `CRON_SECRET`, `TRIAL_CLAIM_HMAC_KEY` (names only checked, never values).
4. Set `APP_URL` and `CRON_SECRET` GitHub secrets for the webhook worker; watch one scheduled run succeed.
5. Staging: apply migrations to a staging DB, run `STAGING_TEST_PLAN.md`, check `/api/health/ready` returns 200, cross-tenant access test, HMAC rotation drill, backup/restore drill.
6. Verify Firebase API key restrictions and App Check.
7. Have counsel review the draft legal documents and trial-claim retention wording.
8. Only after 1–7: re-run this audit and consider production.

## What I changed
Only these three documents, on branch `audit/vercel-deploy-readiness` (from `prelaunch/final-audit`). No code, `main`, env, migrations or deployments were touched, and no secrets appear in these files (key fingerprints are masked).

---

## Second pass (2026-12-04): updated status

| Area | Result |
|---|---|
| 1. Dependency audit | Resolved in CI on PR #3 (`c7ed261`): dompurify → 3.5.1, websocket-driver → 0.8.3, lockfile only, full CI green. Not merged. |
| 2. Firebase security | Same Firebase project in both repos (intentional). API allow-list appears set; **no referrer restriction**. No privileged credentials found. Restriction change awaits your approval. |
| 3. Vercel configuration | `rtoi` probably holds `www.rtoiq.com` (apex → www redirect); `rtoiq`/`rtoiqq` appear to have no production alias. Dashboard confirmation needed. |
| 4. Runtime security | Open: non-owner DB role, trial claim/event retention windows, Postgres-level tenant test, app-level backup/restore on Postgres. |
| 5. Staging readiness | Checklist ready (`STAGING_RELEASE_CHECKLIST.md`); nothing run. |

**Decision: CONDITIONAL GO FOR STAGING.**

### Next owner actions (updated order)
1. Review and merge PR #3 → #2 → #1 chain yourself (I merged nothing). Note PR #3 targets `audit/vercel-deploy-readiness`.
2. Approve (or not) the Firebase referrer restrictions; I can prepare exact values, you apply them in Google Cloud Console.
3. In Vercel, confirm which project owns `rtoiq.com`/`www.rtoiq.com`; then decide about the two others (I deleted nothing).
4. Decide the runtime DB role and retention windows for `trial_claims`/`trial_events`.
5. Stand up staging and run `STAGING_RELEASE_CHECKLIST.md`.
