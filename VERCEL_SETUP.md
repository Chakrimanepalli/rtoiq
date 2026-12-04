# Deploying RTOIQ (`rtoiq.com`) in Open-Access Production on Vercel

> **Target Topology:** Vercel static frontend + serverless API (`/api/*`) paired with external managed **PostgreSQL** (`DATABASE_URL`, e.g. Neon or Supabase), **Firebase Authentication + App Check**, and (optionally) **Redis** (`REDIS_URL`) for distributed rate limiting.
> For persistent in-process WebSocket/SSE fan-out or continuous sub-second webhook worker polling without external triggers, use the included `Dockerfile` on a long-running Node 22+ host (Cloud Run, Railway, Render, or Fly.io).

---

## 1. Required Production Environment Variables (Open-Access Mode)

Configure all of the following in **Vercel Project Settings -> Environment Variables (Production)**. Production startup fails closed if any required server variable is missing.

### Server Runtime & Fail-Closed Security
- `APP_ENV=production`
- `NODE_ENV=production`
- `RTOIQ_OPEN_ACCESS=true` *(must be explicitly `"true"` or `"false"` in production; no silent default)*
- `PUBLIC_APP_URL=https://www.rtoiq.com` *(must be `https://`)*
- `CORS_ALLOWED_ORIGINS=https://www.rtoiq.com,https://www.rtoiq.com`
- `DATABASE_URL=postgres://...` *(mandatory even in open-access mode; in-memory fallback is disabled in production)*
- `DATABASE_SSL=true`
- `ENCRYPTION_KEY=<64-hex-or-base64-32-byte-secret>` *(mandatory; generate with `openssl rand -hex 32`)*
- `TRIAL_CLAIM_HMAC_KEY=<random >=32 chars>` *(required when `RTOIQ_OPEN_ACCESS=false`; `openssl rand -hex 32`; separate from `ENCRYPTION_KEY`; see `docs/TRIAL_LIFECYCLE.md` before rotating)*
- `CRON_SECRET=<random-32+-byte-secret>` *(mandatory; Vercel Cron sends `Authorization: Bearer <CRON_SECRET>` to `/api/cron/*`)*
- `REQUIRE_WEBHOOK_SECRETS=true`
- `SECURITY_CONTACT_EMAIL=security@rtoiq.com`
- `REDIS_URL=rediss://...` *(optional if Postgres `DATABASE_URL` is configured, since the rate limiter automatically falls back to shared Postgres buckets)*

### Firebase Auth & App Check (Server + Client)
- `FIREBASE_PROJECT_ID=<your-firebase-project-id>`
- `FIREBASE_CLIENT_EMAIL=<service-account-email>` *(recommended for revocation/App Check admin verification)*
- `FIREBASE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n"`
- `FIREBASE_AUTH_CHECK_REVOKED=true`
- `REQUIRE_APP_CHECK=true` *(enforces `X-Firebase-AppCheck` token verification on all browser/Firebase-session routes (`/api/auth/session`, `/api/auth/consent`, `/api/account/*`, `/api/tenants`, workspaces, invites, API keys, backups, connector sync, `/api/risk/sync-index`, `/api/risk/check` with Bearer auth, and email alerts); `X-Api-Key`/`X-Tenant-Api-Key` headers never bypass App Check on other routes, and only server-to-server `POST /api/risk/check` authenticated with a valid scoped API key omits App Check)*
- `VITE_PUBLIC_DEMO=false`
- `VITE_FIREBASE_API_KEY=...`
- `VITE_FIREBASE_AUTH_DOMAIN=rtoiq.com` *(or `<project>.firebaseapp.com`)*
- `VITE_FIREBASE_PROJECT_ID=...`
- `VITE_FIREBASE_APP_ID=...`
- `VITE_FIREBASE_STORAGE_BUCKET=...`
- `VITE_FIREBASE_MESSAGING_SENDER_ID=...`
- `VITE_FIREBASE_FIRESTORE_DATABASE_ID=...` *(if using a named Firestore database)*
- `VITE_FIREBASE_APP_CHECK_SITE_KEY=<recaptcha-v3-or-enterprise-site-key>`
- `VITE_FIREBASE_APP_CHECK_ENTERPRISE=false` *(set `"true"` only if using reCAPTCHA Enterprise)*

---

## 2. Proxy Trust, Cron Jobs & Webhook Delivery on Vercel

- **Trust Proxy (`app.set('trust proxy', 1)`):** Configured for a single trusted reverse proxy hop (Vercel Edge). If you place Cloudflare or another proxy CDN in front of Vercel, update `trust proxy` depth accordingly so rate-limit IP extraction (`req.ip`) cannot be spoofed.
- **Data Retention & Soft-Delete Purge Cron:** `vercel.json` schedules `GET /api/cron/retention-purge` daily at `02:00 UTC` (`0 2 * * *`). Set `CRON_SECRET` in Vercel so only authenticated Vercel Cron invocations are accepted (`Authorization: Bearer $CRON_SECRET`).
- **Webhook Queue Worker (`/api/cron/webhook-worker`):** Long-lived `setInterval` workers and persistent SSE connections do not stay alive between Vercel serverless invocations. Either trigger `POST /api/cron/webhook-worker` (with `Authorization: Bearer $CRON_SECRET`) on a 1–5 minute external scheduler, or host the API container using the included `Dockerfile`.

---

## 3. Domain & Webhook Setup for `rtoiq.com`

1. Attach `rtoiq.com` and `www.rtoiq.com` in Vercel (redirecting `www` -> `https://www.rtoiq.com`).
2. Add `rtoiq.com` and `www.rtoiq.com` in **Firebase Console -> Authentication -> Settings -> Authorized Domains**.
3. Copy tenant-scoped webhook endpoints from **Storefront Connections** inside the app:
   - Shopify Orders: `https://www.rtoiq.com/api/webhooks/t/<orgSlug>/shopify/orders`
   - WooCommerce Orders: `https://www.rtoiq.com/api/webhooks/t/<orgSlug>/woocommerce/orders`
   - Shiprocket NDR: `https://www.rtoiq.com/api/webhooks/t/<orgSlug>/shiprocket/ndr`
   - Delhivery NDR: `https://www.rtoiq.com/api/webhooks/t/<orgSlug>/delhivery/ndr`
   - Pre-Dispatch Checkout COD Risk API: `POST https://www.rtoiq.com/api/risk/check`
