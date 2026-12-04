# Vercel ownership verification checklist: `rtoi`, `rtoiq`, `rtoiqq` (team devmsdp)

Read-only. Do not delete projects, change domains or edit env vars until the owner has completed and approved this list.

## Evidence already collected (public probes + GitHub commit statuses, 2026-12-04)
- Deployment targets on `main` (commit `4d6af73`): `vercel.com/devmsdp/rtoi/BtVLx9os…`, `…/rtoiq/aX4BPYAj…`, `…/rtoiqq/6xErMdT8…` — all three build the same repo and report "Deployment has completed".
- `https://rtoiq.com/` → HTTP 308 to `https://www.rtoiq.com/`; `www.rtoiq.com` serves the app (`/api/health` 200, `/api/health/ready` 404 = older build). DNS: apex A `216.198.79.1` (Vercel), `www` CNAME → apex. Nameservers `dns-parking.com`.
- Bundle `assets/index-CpVeSmof.js` is served by both `www.rtoiq.com` and `rtoi.vercel.app`; `rtoiq.vercel.app` and `rtoiqq.vercel.app` return `DEPLOYMENT_NOT_FOUND`.
- Conclusion (probable, not proven): `rtoi` holds the production deployment and the custom domains. The identical bundle hash is also expected from three builds of one commit, so this needs the dashboard to confirm.
- refund-analyser's `vercel.json` redirects `www.rtoiq.com` → apex, the opposite of live behaviour, so `rtoiq.com` must not be attached to the refund-analyser project.

## Checklist for the owner (read-only commands/pages)
For each of `rtoi`, `rtoiq`, `rtoiqq` record the answer; do not paste secret values.
1. Dashboard → project → Settings → Domains: which project lists `rtoiq.com` and `www.rtoiq.com`, which is "Production", which redirect (apex → www) is configured.
2. Settings → Git: connected repo (`Chakrimanepalli/rtoiq`), **Production Branch** (expect `main`), Ignored Build Step, "Create preview deployments" on.
3. Settings → General: **Root Directory** (expect `./`), Framework (None), **Node.js Version** (expect 24.x), Build/Install/Output overrides vs `vercel.json` (`npm install`, `npm run build`).
4. Deployments → Production: the exact deployment id, commit SHA, creation time, "Current"; compare with `4d6af73`.
5. Settings → Environment Variables: list **names and scopes only** (Production / Preview / Development). Confirm presence in Production of `CRON_SECRET`, `TRIAL_CLAIM_HMAC_KEY`, `DATABASE_URL`, `ENCRYPTION_KEY`, Firebase admin vars, payment keys; and that Preview uses separate staging values.
6. Settings → Cron Jobs: `retention-purge` (02:00) and `billing-maintenance` (02:30) listed, in only ONE project.
7. Settings → Deployment Protection: preview protection on; production public.
8. Observability/Logs for production: last 24 h errors for `/api/health` and `/api/cron/*`.
9. Decision (owner): keep one production project, then disconnect the Git integration or pause the other two. Deleting is a separate, explicit approval.
CLI equivalents (read-only): `vercel project ls`, `vercel domains inspect rtoiq.com`, `vercel inspect www.rtoiq.com`, `vercel env ls` (names only).

Status: NOT VERIFIED (no Vercel access from this environment). Cannot identify the exact production deployment or its Node version.
