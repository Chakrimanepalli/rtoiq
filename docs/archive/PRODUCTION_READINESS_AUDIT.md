> **HISTORICAL, superseded** — This document describes pre-remediation prototype code prior to multi-tenant PostgreSQL/RLS, Firebase Admin token verification, and Razorpay billing integration. See `docs/DEPLOYMENT_GUIDE.md` and `docs/QA_AUDIT_REPORT.md` for current status.

# RTOIQ — Production Readiness & Security Audit (Pre-Remediation Snapshot)

**Audit Basis**: Direct static and architectural inspection of `server/app.ts`, `server/runtimeStore.ts`, `server/connectors.ts`, `server/emailService.ts`, `server/checkoutRisk.ts`, `src/App.tsx`, `src/firebase.ts`, `src/utils/*`, `src/components/*`, `firestore.rules`, `vercel.json`, and `package.json`.

**Pre-Remediation Verdict**: **NOT PRODUCTION READY**. Critical authentication bypasses, cross-tenant IDOR vulnerabilities, global singleton in-memory/filesystem persistence, unsigned webhook fallbacks, client-side PII/business data storage in `localStorage`, and client-trusted billing limits block commercial multi-tenant SaaS operation.

---

## Severity Matrix & Code Evidence

### CRITICAL

1. **Unauthenticated Sensitive API Endpoints**
   - **Evidence**:
     - `server/app.ts:317` — `GET /api/integrations/status` has no auth middleware; exposes configured storefront hostnames (`storeHost`) and system security posture flags publicly.
     - `server/app.ts:321` — `GET /api/integrations/events` has no auth middleware; returns full `WebhookEventRecord[]` including normalized customer `phone`, `address`, `pincode`, `customerId`, and order values across all stores.
     - `server/app.ts:331` — `GET /api/audit` has no auth middleware; exposes operator audit history (including customer IDs/phones logged by `risk.check`).
     - `server/app.ts:336` — `GET /api/backups` has no auth middleware and filters only by untrusted query parameter `req.query.ownerId`.
     - `server/app.ts:451` — `GET /api/integrations/stream` opens an unauthenticated SSE stream subscribing any network client to real-time `integration_orders` broadcasts across all tenants.
     - `server/app.ts:854` — `GET /api/alerts/email/status` has no auth middleware; exposes `fromEmail`, `smtpHost`, and `recentDeliveries` containing recipient email addresses and alert subjects.

2. **Cross-Tenant IDOR & Trusting Client-Supplied Ownership (`ownerId`)**
   - **Evidence**:
     - `server/app.ts:337, 350` — `GET /api/backups?ownerId=...` and `POST /api/backups` (`body.ownerId`) accept arbitrary caller-supplied `ownerId` without verifying that the authenticated caller belongs to that tenant/workspace.
     - `server/app.ts:383-449` — `GET /api/backups/:id`, `POST /api/backups/:id/restore`, and `DELETE /api/backups/:id` retrieve/modify/delete records globally by `:id` in `runtimeStore.ts` without comparing caller identity against `record.owner_id`. Any authenticated user can read, restore, or delete any other tenant's backup snapshot.
     - `server/app.ts:429` — `POST /api/backups/:id/restore` overwrites the global `riskIndexOrders` with the target backup's orders.

3. **Fail-Open Authentication & Weak Token Verification**
   - **Evidence**:
     - `server/app.ts:63-71, 137-146` — `isLiveApiAuthEnforced()` requires `API_AUTH_TOKEN` or (`VITE_PUBLIC_DEMO === 'false'` and `firebaseApiKey`). Otherwise, `requireLiveAuthIfConfigured` falls through to `req.authActor = 'demo_workspace'` and calls `next()`, silently granting full API access without credentials if misconfigured in staging/production.
     - `server/app.ts:122-126` — `API_AUTH_TOKEN` grants a global `'api_token_client'` identity with no tenant scope or role restriction.
     - `server/app.ts:73-106` — `verifyFirebaseIdToken` relies on Google Identity Toolkit REST `accounts:lookup` with a Web API key rather than `firebase-admin` cryptographic JWT verification (`verifyIdToken`), does not verify `aud`/`iss` cleanly via Admin SDK, caches tokens in process memory for 60s without checking DB session revocation/disablement, and does not enforce verified email or MFA policies.
     - `src/utils/localAccounts.ts:1-271` — Browser-local `localStorage` password-hash account module (`rs_local_accounts_v1`) remains in the codebase (using unsalted/weak FNV-1a fallback if WebCrypto unavailable).

4. **Global Cross-Tenant Singleton Runtime Store (`server/runtimeStore.ts`)**
   - **Evidence**:
     - `server/runtimeStore.ts:64-73` — Single global state (`events`, `emailDeliveries`, `auditLogs`, `riskIndexOrders`, `backups`) persisted to `.data/returnshield-runtime.json` or `/tmp/returnshield-data/returnshield-runtime.json`.
     - `server/app.ts:476-486` — `POST /api/risk/sync-index` replaces the **single global** `riskIndexOrders` array used by `POST /api/risk/check` across all concurrent users/tenants. On serverless/multi-instance deployments (Vercel), `/tmp` is ephemeral and inconsistent across workers while leaking data between tenants hitting the same warm instance.

---

### HIGH

5. **Client-Side `localStorage` Storage of Sensitive Customer PII & Business Data**
   - **Evidence**:
     - `src/utils/persistence.ts:284-286, 383, 447, 488` — Writes raw `orders` (customer phone, shipping address, pincode, order value), `importHistory`, `reviews`, and store settings to `localStorage`.
     - `src/utils/backups.ts:83` — Persists up to 20 complete workspace snapshots (`orders`, `reviews`, `teamMembers`, `alertMailConfig`) in `localStorage`.
     - `src/utils/teamAccess.ts:174, 199, 227` — Stores team member rosters and email alert recipient lists in `localStorage`.
     - `src/utils/workspaces.ts:62, 102, 140, 212` — Stores workspace names, playbook rules, and audit logs in `localStorage`.

6. **Client-Enforced Subscription Plans & Unverified Upgrades (`src/utils/plans.ts`)**
   - **Evidence**:
     - `src/utils/plans.ts:136-159` — Plan tier (`free` / `pro` / `max`) is read from and written to `localStorage` (`rs_plan_*`).
     - `src/App.tsx:367-381` — `handleSelectPlan` immediately unlocks paid features (`pro`/`max`) in client state without payment verification, backend subscription state, or server-side quota enforcement on `/api/risk/check`, `/api/backups`, `/api/alerts/email`, or `/api/integrations/*`.
     - `src/components/PlanLimitsModal.tsx:367` — Exposes `"Activate Pro/Max Preview"` client-side bypass button.

7. **Webhook Security, Multi-Tenancy, & Replay Gaps**
   - **Evidence**:
     - `server/app.ts:642-818` — Webhooks (`/api/webhooks/shopify/orders`, `/woocommerce/orders`, `/shiprocket/ndr`, `/delhivery/ndr`) use single global env secrets, have no tenant routing (`tenant_id`), do not deduplicate `webhook_events` (replay attacks and duplicate courier scans re-trigger processing), do not enforce payload schema validation, and accept unsigned requests when `REQUIRE_WEBHOOK_SECRETS` is unset outside `NODE_ENV=production`.
     - Global env credentials (`SHOPIFY_ACCESS_TOKEN`, `WOOCOMMERCE_CONSUMER_KEY/SECRET`) prevent per-merchant multi-tenant storefront integrations and lack encrypted database credential storage.

8. **Missing API Hardening (CORS, Rate Limiting, Validation, Security Headers)**
   - **Evidence**:
     - `server/app.ts:292-304` — Express app applies a blanket `15mb` JSON body limit on all `/api` routes without route-specific caps, has no `helmet` headers at the Express layer (relying solely on `vercel.json` static headers), has no rate limiting on auth/checkout-risk/email/webhook routes, and has no strict Zod payload validation.
     - `vercel.json:50` — CSP allows `'unsafe-inline'` in `script-src` and `style-src` and lacks `object-src 'none'` / `base-uri 'self'` / `frame-ancestors 'none'`.

---

### MEDIUM

9. **Serverless Concurrency & Non-Atomic State Mutations**
   - `server/runtimeStore.ts` performs read-modify-write JSON file writes without database transactions or optimistic concurrency; order/quota counts are not atomically enforced.
10. **PII in Server Audit Logs & Console**
    - `server/app.ts:521` logs customer IDs/phones directly into `recordServerAudit` (`for ${body.customerId || body.phone}`).
    - `server.ts` / `server/app.ts` lack structured JSON logging with request correlation IDs, PII redaction, and Sentry exception reporting.
11. **Missing Account Lifecycle, Team Invitation Acceptance, & DPDP/GDPR Erasure API**
    - `src/components/TeamAndMailSettings.tsx` simulates role switching in client UI (`Operate / Preview as Team Member` at line 246) rather than enforcing server-resolved organization memberships, expiring invitations, or preventing last-owner removal/self-promotion.
    - No backend account deletion endpoint erasing user data from PostgreSQL and Firebase.
12. **Outdated / Lockfile-less Dependency Tree**
    - `npm audit` cannot run directly because `bun.lock` is present without `package-lock.json` (`ENOLOCK`); `@types/node`, `lucide-react`, and `motion` have newer upstream versions.

---

### LOW

13. **Static Terms Header Text**
    - `src/components/LegalComplianceModal.tsx:37` still renders `'Terms of use (demo)'`.
14. **Health Check Precision**
    - `server/app.ts:306-315` hardcodes `ok: true` and `persistenceBacked: true` regardless of whether a real database or encrypted store is actually connected and healthy.
