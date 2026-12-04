# RTOIQ — Production Environment Checklist

For use on the **launch day change window**. This audit changed no environment variables anywhere. Set values in Vercel / your secret manager, never in git. "Gate" = the app reports a configuration failure (HTTP 503 on `/api/health`) or refuses a feature without it.

## A. Mandatory for commercial launch (open access OFF)

| Variable | Rule | Gate behaviour if wrong |
|---|---|---|
| `RTOIQ_OPEN_ACCESS` | `false` for commercial mode (`true` turns billing and trials off) | `/api/health/ready` 503 if not a valid boolean |
| `APP_ENV`, `NODE_ENV` | `production` | |
| `PUBLIC_APP_URL` | `https://…` | `/api/health/ready` 503 |
| `CORS_ALLOWED_ORIGINS` | explicit list, https only | `/api/health/ready` 503 |
| `DATABASE_URL` (+ `DATABASE_SSL`) | production Postgres, TLS on | `/api/health/ready` 503 |
| `ENCRYPTION_KEY` | 32-byte hex/base64; `ENCRYPTION_KEY_PREVIOUS` kept after rotation | `/api/health/ready` 503 |
| `CRON_SECRET` | **≥ 32 random chars**; identical in Vercel and in GitHub secret `CRON_SECRET` | `/api/health/ready` 503 `CONFIG_INCOMPLETE`; all cron routes 503 |
| `TRIAL_CLAIM_HMAC_KEY` | **≥ 32 random chars, dedicated** (do not reuse `ENCRYPTION_KEY`); back it up offline | `/api/health/ready` 503; trials disabled (503 `TRIAL_UNAVAILABLE`) |
| `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` | service account | `/api/health/ready` 503 |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | **live** keys only on launch; test keys everywhere else | billing unavailable |
| `RAZORPAY_PLAN_*` | plan ids for Pro/Business (monthly/annual) | checkout fails for that plan |
| `SELLER_LEGAL_NAME`, `SELLER_ADDRESS`, `SELLER_GSTIN`, `SELLER_STATE_CODE` | registered entity details printed on GST invoices (confirm with your CA) | invoices wrong |
| `RESEND_API_KEY` (or SMTP set) and a verified sender domain | trial reminders and billing mail | reminders fail and retry; see summary |
| `REQUIRE_WEBHOOK_SECRETS` | `true` | unsigned webhooks accepted if false |
| Webhook secrets for connectors in use | `SHOPIFY_WEBHOOK_SECRET`, `WOOCOMMERCE_WEBHOOK_SECRET`, `SHIPROCKET_WEBHOOK_TOKEN`, `DELHIVERY_WEBHOOK_TOKEN` | those sources rejected |
| `VITE_FIREBASE_*` | build-time public client config | sign-in broken |

## B. Strongly recommended

| Variable | Recommendation |
|---|---|
| `FIREBASE_AUTH_CHECK_REVOKED` | `true` in commercial mode (revoked sessions stop working immediately; costs one extra Firebase call per request) |
| `REQUIRE_APP_CHECK` + `VITE_FIREBASE_APP_CHECK_SITE_KEY` | enable once App Check is configured in Firebase |
| `SENTRY_DSN` | error tracking |
| `SECURITY_CONTACT_EMAIL` | used by `/.well-known/security.txt` |
| `BACKUP_STORAGE_DRIVER` + provider backups / PITR | confirm your Supabase plan includes point-in-time recovery |
| `REDIS_URL` | only if you move rate limiting to Redis; default is Postgres |
| `WEBHOOK_WORKER_BATCH_LIMIT` (20), `WEBHOOK_WORKER_BUDGET_MS` (20000) | keep budget **below the function timeout** of the host (Vercel default functions are shorter on Hobby) |

## C. Must be unset / off

| Item | Why |
|---|---|
| Any test or sandbox Razorpay key in production | real-money flows must use live keys; test keys must never reach production |
| `RTOIQ_OPEN_ACCESS=true` together with expectations of billing or trials | open access disables both |
| `VITE_PUBLIC_DEMO` | demo mode must be off |
| `TRIAL_CLAIM_HMAC_KEY_PREVIOUS` | leave empty until you actually rotate; once set, **keep** it |

## D. Scheduling

| Job | Where | Frequency | Check |
|---|---|---|---|
| `/api/cron/retention-purge` | `vercel.json` | daily 02:00 | |
| `/api/cron/billing-maintenance` | `vercel.json` | daily 02:30 | trial reminders and day-15 downgrade depend on it |
| `/api/cron/webhook-worker` | `.github/workflows/scheduled-jobs.yml` (secrets `APP_URL`, `CRON_SECRET`) | every 5 min, best effort | confirm runs; consider a paid scheduler, Supabase pg_cron or an always-on worker if events must be near real time |

Vercel Hobby plans limit cron frequency and function duration; confirm your plan allows what you rely on.

## E. Database

1. Back up the production DB **before** applying anything.
2. Apply migrations in filename order (13 files; last is `202612040003_trial_events.sql`) using the same tooling you use today; resolve the F1 note (renamed `202611290003_security_hardening`) first.
3. After applying: `select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and not c.relrowsecurity;` → expect 0.
4. Confirm `anon` and `authenticated` have no grants on `trial_claims`, `trial_events`, `kpi_*`.

## F. Verification after setting variables (no production data changed)

1. `GET /api/health` → 200 (liveness) and `GET /api/health/ready` → 200 (configuration complete).
2. `GET /api/cron/billing-maintenance` with a wrong secret → 401 (not 503).
3. `npm run smoke` with `BASE_URL=https://rtoiq.com`.
4. External uptime monitor on `/api/health/ready`, alerting to a phone.

## G. Secrets hygiene

Rotate `CRON_SECRET` if it was ever pasted in a chat or ticket. Follow `docs/SECRET_ROTATION.md`. Never rotate `TRIAL_CLAIM_HMAC_KEY` without moving the old value to `…_PREVIOUS`.
