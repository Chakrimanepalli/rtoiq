# Security & Multi-Tenant Remediation Plan

## Phase Execution Roadmap

1. **Dependencies & Tooling**
   - Install `firebase-admin`, `pg`, `zod`, `express-rate-limit`, `helmet`, `cors`, `@sentry/node`, `supertest` (and TypeScript types) in a single atomic package batch.
   - Generate lockfile audit visibility and document in `docs/DEPENDENCY_SECURITY_REPORT.md`.

2. **Database Schema & Row-Level Security (`supabase/migrations/`)**
   - `0001_initial_saas_schema.sql`: Create normalized PostgreSQL tables with UUID PKs, composite `(tenant_id, ...)` foreign keys to prevent cross-tenant linking, check constraints, `created_at`/`updated_at`/`deleted_at` timestamps, and hot-path indexes (`tenant_id`, `order_date`, `customer_id`, `status`, `webhook_events`).
   - `0002_rls_policies.sql`: Enable RLS across all tenant-scoped tables using `app.current_tenant_id` / `auth.uid()` session guards.
   - `0003_plans_seed_and_retention.sql`: Seed canonical SaaS plan definitions (`FREE`, `PRO`, `BUSINESS`, `ENTERPRISE`), retention defaults, and PostgreSQL atomic quota increment/check function.

3. **Fail-Closed Authentication & Session Security (`server/auth.ts`, `server/env.ts`)**
   - Replace REST `accounts:lookup` and unauthenticated demo fallback with `firebase-admin` `verifyIdToken` validating signature, expiry, audience (`projectId`), issuer, `email_verified`, disabled user flag (`users.disabled_at`), session revocation (`decoded.auth_time * 1000 < users.revoked_before`), and optional MFA (`amr` / `sign_in_second_factor`) checks.
   - Remove `localAccounts.ts` from production auth flows and eliminate shared `API_AUTH_TOKEN` global tenant bypasses (replace with tenant-scoped hashed API keys where programmatic checkout API access is needed).
   - Provide `POST /api/auth/session`, `POST /api/auth/logout`, `POST /api/auth/revoke-sessions`, and `DELETE /api/account`.

4. **Multi-Tenant Organization Model & Server RBAC (`server/tenantAuthz.ts`, `server/repositories/tenants.ts`)**
   - Introduce `tenants`, `tenant_members` (`OWNER`, `ADMIN`, `ANALYST`, `VIEWER`), `tenant_invitations` (hashed expiring tokens), `workspaces`, and `workspace_members`.
   - Resolve active tenant and user role **strictly on the server** from PostgreSQL membership (`X-Tenant-Id` / `X-Workspace-Id` headers validated against membership; never trust client `ownerId`).
   - Guard against self-role promotion, unauthorized admin escalation, and removing/demoting the last `OWNER`.

5. **Encryption, Webhook Hardening & Tenant-Isolated APIs (`server/crypto.ts`, `server/app.ts`, `server/repositories/*`)**
   - AES-256-GCM credential encryption (`ENCRYPTION_KEY` 32-byte key) for per-tenant integration secrets (`shopify_webhook_secret`, `shopify_access_token`, `woo_*`, `shiprocket_webhook_token`, `delhivery_webhook_token`) with masked responses (`****1234`) and SSRF host validation.
   - Raw-body HMAC-SHA256 / constant-time token verification (`timingSafeEqual`) per tenant webhook route (`/api/webhooks/:tenantSlug/...` and legacy paths resolved safely), fail-closed when secret missing, persistent `webhook_events` deduplication/idempotency + replay/retry state, and per-tenant SSE channels via single-use expiring stream tickets.
   - Replace global `runtimeStore.ts` with PostgreSQL repositories (`pg` pool + parameterized queries + `test-harness` in-memory SQL adapter only for unit tests when DB URL is absent, never in production).
   - Add Zod validation, `helmet`, strict `cors` allowlist, route-specific body size caps, and rate limiters.

6. **Razorpay Billing, Atomic Quotas & Privacy Compliance (`server/billing.ts`, `src/*`)**
   - Implement `FREE`, `PRO`, `BUSINESS`, `ENTERPRISE` subscription workflows with Razorpay Checkout/Subscription creation, server-side HMAC signature verification (`RAZORPAY_KEY_SECRET`), signed webhook processing (`RAZORPAY_WEBHOOK_SECRET`), idempotent `payment_events`, `invoices`, and atomic PostgreSQL `usage_records` quota checks.
   - Strip all sensitive PII, orders, backups, and secrets from browser `localStorage` (retaining only non-PII UI preferences and explicit synthetic demo state).
   - Update frontend auth, onboarding, workspace switcher, team invitations, encrypted integration settings, Razorpay billing modal, DPDP/GDPR account erasure, and security settings UI.

7. **Observability, Compliance Docs & Security Regression Suite**
   - Add `server/logger.ts` (structured JSON logs + PII scrubbing + Sentry integration).
   - Add automated Vitest + Supertest security tests (Auth, Tenant Isolation, RBAC, Webhooks, Billing/Quotas, Data Privacy) plus performance benchmarks.
   - Complete operational runbooks (`DEPLOYMENT_GUIDE.md`, `ENVIRONMENT_VARIABLES.md`, `DISASTER_RECOVERY.md`, `INCIDENT_RESPONSE.md`, `DATABASE_SCHEMA.md`).
