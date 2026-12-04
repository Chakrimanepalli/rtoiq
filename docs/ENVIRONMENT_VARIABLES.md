# Environment Variables Reference

All runtime secrets are read server-side via `server/env.ts`. Never expose server-only keys with a `VITE_` prefix.

## Server Runtime & Security
| Variable | Required in Prod | Description |
|---|---|---|
| `APP_ENV` | Yes | `local`, `staging`, or `production`. Controls fail-closed guards and HSTS. |
| `NODE_ENV` | Yes | Set to `production` in deployed builds. |
| `PORT` | No | Listening port (defaults to `3000`). |
| `RTOIQ_OPEN_ACCESS` | Yes | Must be explicitly `true` (free open-access mode) or `false` (commercial billing mode). Startup fails closed if missing or invalid in production. |
| `PUBLIC_APP_URL` | Yes | Canonical HTTPS origin (`https://www.rtoiq.com`). |
| `CORS_ALLOWED_ORIGINS` | Yes | Comma-separated origin allowlist (`https://www.rtoiq.com,https://www.rtoiq.com`). |
| `DATABASE_URL` | Yes | PostgreSQL connection string (`postgres://...`). Mandatory in production even in open-access mode; in-memory store is disabled in production. |
| `DATABASE_SSL` | No | Defaults to `true` (`rejectUnauthorized: false` for managed pools; set `false` only for private VPC). |
| `ENCRYPTION_KEY` | Yes | 64-char hex or base64 32-byte key (`openssl rand -hex 32`) for AES-256-GCM secrets & backups. Ephemeral fallback keys are disabled in production. |
| `TRIAL_CLAIM_HMAC_KEY` | Yes when `RTOIQ_OPEN_ACCESS=false` | Random secret (>= 32 chars, `openssl rand -hex 32`) that pseudonymises free-trial abuse-prevention claims. Separate from `ENCRYPTION_KEY`. No fallback: trials return 503 and production startup fails without it. Rotate only as described in `docs/TRIAL_LIFECYCLE.md`. |
| `TRIAL_CLAIM_HMAC_KEY_PREVIOUS` | Rotation | Comma-separated earlier trial-claim keys, used for lookup only so old claims keep blocking repeat trials. Do not remove while old claims should still count. |
| `ENCRYPTION_KEY_ID` | No | Active key version identifier embedded in `v2:<keyId>:...` ciphertext (defaults to `k1`). |
| `ENCRYPTION_KEY_PREVIOUS_ID` / `ENCRYPTION_KEY_PREVIOUS` | Rotation | Previous key version kept temporarily during zero-downtime `ENCRYPTION_KEY` rotation. |
| `ENCRYPTION_KEYS_JSON` | Rotation | Optional JSON map (`{"k1":"...","k2":"..."}`) of historic keys for decryption during migration. |
| `CRON_SECRET` | Yes | Shared secret protecting `/api/cron/retention-purge` and `/api/cron/webhook-worker` (`Authorization: Bearer <CRON_SECRET>`). |
| `REDIS_URL` | Optional | `redis://` or `rediss://` endpoint for distributed rate limiting (rate limiter automatically uses shared Postgres buckets when `DATABASE_URL` is configured). |
| `WEBHOOK_WORKER_ENABLED` | No | Set `false` on serverless hosts or when running a standalone worker (`default: true`). |
| `WEBHOOK_WORKER_INTERVAL_MS` | No | Queue claim poll interval in milliseconds (`default: 1000`). |
| `WEBHOOK_WORKER_BATCH_LIMIT` | No | Events claimed per batch by the cron drain (`default: 20`, max 200). |
| `WEBHOOK_WORKER_BUDGET_MS` | No | Max wall time one `/api/cron/webhook-worker` call keeps draining (`default: 20000`, max 50000; keep below the platform function timeout). |
| `RATE_LIMIT_*_MAX` | Optional | Override default window caps (`GENERAL`, `AUTH`, `CHECKOUT`, `EMAIL`, `WEBHOOK`, `EXPORT`, `SYNC`). |
| `REQUIRE_WEBHOOK_SECRETS` | Prod auto | Defaults to `true` in staging/production. Forces `503` if webhook secret is missing. |
| `SECURITY_CONTACT_EMAIL` | Recommended | Monitored disclosure email served in `/.well-known/security.txt` (defaults to `security@rtoiq.com`). |

## Authentication & App Check (Firebase Admin)
| Variable | Required in Prod | Description |
|---|---|---|
| `FIREBASE_PROJECT_ID` | Yes | Firebase project ID matching JWT `aud` and `iss`. |
| `FIREBASE_CLIENT_EMAIL` | Recommended (Req if `RTOIQ_OPEN_ACCESS=false`) | Service account email for Firebase Admin token revocation & App Check verification. |
| `FIREBASE_PRIVATE_KEY` | Recommended (Req if `RTOIQ_OPEN_ACCESS=false`) | PEM private key (escaped `\n` supported). |
| `FIREBASE_AUTH_CHECK_REVOKED` | Recommended | Set `true` to validate token revocation against Firebase Admin. |
| `REQUIRE_APP_CHECK` | Recommended (`true`) | When `true`, enforces `X-Firebase-AppCheck` verification on all browser/Firebase-token routes (auth session, consent, export/deletion, tenant/workspace/invite/API-key/backup creation, connector sync, `/api/risk/sync-index`, `/api/risk/check` when using Bearer auth, and email alerts); `X-Api-Key` / `X-Tenant-Api-Key` headers never bypass App Check on other routes, and only `POST /api/risk/check` authenticated with a valid scoped API key omits App Check. |

## Billing & GST Invoicing (Required Only When `RTOIQ_OPEN_ACCESS=false`)
| Variable | Required when Commercial | Description |
|---|---|---|
| `RAZORPAY_KEY_ID` | Yes | Live Razorpay Key ID. |
| `RAZORPAY_KEY_SECRET` | Yes | Live Razorpay Key Secret for `/v1/subscriptions` and payment HMAC verification. |
| `RAZORPAY_WEBHOOK_SECRET` | Yes | Signing secret for `X-Razorpay-Signature` verification at `/api/billing/webhook`. |
| `RAZORPAY_PLAN_PRO_MONTHLY` / `ANNUAL` | Yes | Razorpay plan IDs for Pro INR plans. |
| `RAZORPAY_PLAN_BUSINESS_MONTHLY` / `ANNUAL` | Yes | Razorpay plan IDs for Business INR plans. |
| `RAZORPAY_PLAN_ENTERPRISE_*`, `RAZORPAY_PLAN_*_USD` | Optional | Optional Enterprise / USD Razorpay plan IDs. |
| `SELLER_LEGAL_NAME`, `SELLER_ADDRESS`, `SELLER_GSTIN`, `SELLER_STATE_CODE` | Yes | Registered seller entity details printed on Indian GST invoices. |
| `SELLER_SAC_CODE`, `GST_RATE_PERCENT`, `INVOICE_PREFIX` | No | Defaults: `998314`, `18`, `RTOIQ`. |

## Observability, Backups & Email
| Variable | Required in Prod | Description |
|---|---|---|
| `SENTRY_DSN` | Recommended | Sentry error DSN; PII/auth headers are scrubbed via `beforeSend`. |
| `BACKUP_STORAGE_DRIVER` | No | `postgres_encrypted` (default) or `s3_presigned`. |
| `S3_BACKUP_BUCKET` | Optional | Target bucket when `BACKUP_STORAGE_DRIVER=s3_presigned`. |
| `ALERT_FROM_EMAIL` | Optional | Sender address for outbound risk alert emails. |
| `RESEND_API_KEY` | Optional | Resend HTTP API key for outbound risk alerts. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS` | Optional | SMTP transport fallback if Resend is not configured. |

## Frontend Client (`VITE_*` — Public Bundle)
| Variable | Required | Description |
|---|---|---|
| `VITE_PUBLIC_DEMO` | Yes (`false`) | Keep `false` in production so Firebase Auth + backend session enforcement stays active. |
| `VITE_FIREBASE_API_KEY` | Yes | Public Firebase Web API key (restrict by HTTP referrer in Google Cloud Console). |
| `VITE_FIREBASE_AUTH_DOMAIN` | Yes | Firebase Auth domain (`rtoiq.com` or `<project>.firebaseapp.com`). |
| `VITE_FIREBASE_PROJECT_ID` | Yes | Firebase project ID. |
| `VITE_FIREBASE_STORAGE_BUCKET` | Yes | Firebase storage bucket. |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Yes | Firebase sender ID. |
| `VITE_FIREBASE_APP_ID` | Yes | Firebase Web App ID. |
| `VITE_FIREBASE_FIRESTORE_DATABASE_ID` | Optional | Custom Firestore database ID if not `(default)`. |
| `VITE_FIREBASE_APP_CHECK_SITE_KEY` | Recommended | Public reCAPTCHA v3 or Enterprise site key used by client Firebase App Check SDK. |
| `VITE_FIREBASE_APP_CHECK_ENTERPRISE` | Optional | Set `true` when `VITE_FIREBASE_APP_CHECK_SITE_KEY` is a reCAPTCHA Enterprise key (`false` for reCAPTCHA v3). |
