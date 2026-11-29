# RTOIQ Production Deployment Guide

This guide covers deploying **RTOIQ (`rtoiq.com`)** as a long-running **Node.js 22+ container** (Cloud Run, Railway, Render, or Fly.io) serving both `dist/` and `/api/*` from the same server process, paired with **PostgreSQL (Supabase / Cloud SQL)**, **Firebase Authentication + Firestore**, and **Razorpay Subscriptions**.

> **Important:** Do not deploy the live real-time SSE + worker runtime on stateless serverless functions (e.g., Vercel Functions) without switching real-time streams to polling and moving background workers externally. See `VERCEL_SETUP.md` for details.

## 1. Prerequisites
- **Node.js 22.18+** and `npm` (`package-lock.json` is authoritative)
- **PostgreSQL 15+** database (`DATABASE_URL`)
- **Firebase Project** with Google & Email/Password sign-in enabled, Authorized Domains configured (`rtoiq.com`, `www.rtoiq.com`), and Firebase Admin SDK service account credentials
- **Razorpay Live Account** with API keys, plan IDs, and webhook secret configured
- **32-byte AES-256-GCM encryption key** (`openssl rand -hex 32`)

## 2. Database Provisioning & Migrations
Apply all SQL migrations in `supabase/migrations/` in exact chronological order against your PostgreSQL database before starting the production server:

```bash
for f in supabase/migrations/*.sql; do
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$f"
done
```

Verify that tables (`users`, `tenants`, `tenant_members`, `workspaces`, `subscriptions`, `usage_counters`, `workspace_backups`, `webhook_events`, `audit_logs`, etc.), RLS policies, and quota functions are created cleanly.

## 3. Firebase Configuration
1. **Authorized Domains**: Add `rtoiq.com`, `www.rtoiq.com`, and staging hostnames under Firebase Console -> Authentication -> Settings -> Authorized Domains.
2. **Sign-in Providers**: Enable Google OAuth and Email/Password providers.
3. **Frontend Env Config**: Provide `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID`, and `VITE_FIREBASE_DATABASE_ID` at build time (never commit the live API key into `firebase-applet-config.json`).
4. **Service Account**: Set `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, and `FIREBASE_PRIVATE_KEY` on the server, and set `FIREBASE_AUTH_CHECK_REVOKED=true` so sign-out-all-sessions immediately invalidates active refresh tokens.
5. **Firestore Rules**: Deploy `firestore.rules` via Firebase CLI or AI Studio deployment tooling.

## 4. Razorpay Subscriptions Setup
1. Generate live `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` from Razorpay Dashboard -> Account & Settings -> API Keys.
2. Create subscription plans in Razorpay and configure `RAZORPAY_PLAN_PRO_MONTHLY`, `RAZORPAY_PLAN_PRO_ANNUAL`, `RAZORPAY_PLAN_BUSINESS_MONTHLY`, `RAZORPAY_PLAN_BUSINESS_ANNUAL`, etc.
3. Create a Webhook in Razorpay pointing to `https://www.rtoiq.com/api/billing/webhook` and set `RAZORPAY_WEBHOOK_SECRET`.

## 5. Build & Start Production Container

### Option A: Docker / Docker Compose (Recommended)
Run a multi-stage non-root production container serving `dist/` and `/api/*` together, with Postgres 16 migrations + optional Redis rate-limit store:

```bash
# Local full-stack stack (Postgres + Redis + RTOIQ container on port 3000)
docker compose up --build

# Or build standalone container for Cloud Run / Railway / Render / Fly.io
docker build \
  --build-arg VITE_FIREBASE_API_KEY="$VITE_FIREBASE_API_KEY" \
  --build-arg VITE_FIREBASE_AUTH_DOMAIN="$VITE_FIREBASE_AUTH_DOMAIN" \
  --build-arg VITE_FIREBASE_PROJECT_ID="$VITE_FIREBASE_PROJECT_ID" \
  --build-arg VITE_FIREBASE_STORAGE_BUCKET="$VITE_FIREBASE_STORAGE_BUCKET" \
  --build-arg VITE_FIREBASE_MESSAGING_SENDER_ID="$VITE_FIREBASE_MESSAGING_SENDER_ID" \
  --build-arg VITE_FIREBASE_APP_ID="$VITE_FIREBASE_APP_ID" \
  -t rtoiq:latest .
```

### Option B: Bare Node 22.18+ Process
```bash
npm ci
npm run build
APP_ENV=production NODE_ENV=production npm start
```

> **Horizontal Scale Notes:**
> - **Realtime SSE:** Instances subscribe to Postgres `LISTEN/NOTIFY` (`rtoiq_tenant_events`) so webhook completions pushed on any container fan out strictly to that tenant's SSE connections across all replicas, using single-use `public.stream_tickets`.
> - **Rate Limiting:** Shared via `REDIS_URL` (when set) or `public.consume_rate_limit_bucket` in Postgres across all container replicas. Separate limits protect auth, `/api/risk/check` (keyed by API key), webhooks, exports, and emails.
> - **Webhook Worker Queue:** `/api/webhooks/...` validates signatures, records idempotently by `(tenant_id, source, external_event_id)` in `<2s`, and lets `server/jobs/webhookWorker.ts` claim jobs via `FOR UPDATE SKIP LOCKED` with exponential backoff and dead-letter review in Storefront Connections.
> - **Fail-Closed Startup:** When `APP_ENV=production` or `NODE_ENV=production`, startup validation aborts immediately if required database, encryption, Firebase, Razorpay, GST seller, or CORS configuration is missing.

## 6. Post-Deploy Smoke Checks
1. `GET https://www.rtoiq.com/api/health` -> verify process liveness (`200 OK`, no secrets).
2. `GET https://www.rtoiq.com/api/ready` -> verify real database connectivity and migration readiness.
3. `GET https://www.rtoiq.com/.well-known/security.txt` -> verify RFC 9116 vulnerability contact metadata.
4. Verify CSP, HSTS, and `X-Frame-Options: DENY` headers are present on `GET https://www.rtoiq.com`.
5. Sign in with a verified email account, confirm `POST /api/auth/session` resolves organization + workspace + `FREE` plan, and test a Razorpay subscription/webhook cycle in staging first.

