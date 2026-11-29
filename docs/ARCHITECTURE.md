# RTOIQ System Architecture (Target Commercial Multi-Tenant SaaS)

## High-Level Topology

```
┌─────────────────────────────────────────────────────────────────────────┐
│ Client Browser (React 19 + Vite + Tailwind)                             │
│  • Firebase Auth Client SDK (Google Sign-In / Email+Password / MFA)     │
│  • UI-only Preferences in localStorage (theme, currency, PII mask flag) │
│  • Zero raw PII, orders, or secrets persisted in localStorage           │
│  • Analytics Engine + WebWorker CSV Pipeline (deterministic scoring)    │
└───────────────┬─────────────────────────────────────────┬───────────────┘
                │ HTTPS + Bearer Firebase ID Token        │
                ▼                                         ▼
┌───────────────────────────────────────┐   ┌─────────────────────────────┐
│ Express API Server (server/app.ts)    │   │ Firestore (Real-time UI     │
│ Vercel Serverless / Node 22 Runtime   │   │ Sync Compatibility Layer)   │
│                                       │   │ Strict ownerId == uid rules │
│ Middleware Pipeline:                  │   └─────────────────────────────┘
│  1. Request ID + Structured Logger    │
│  2. Helmet CSP/HSTS + Strict CORS     │
│  3. Raw-body capture (webhooks/billing)│
│  4. Tiered Rate Limiters              │
│  5. Auth: firebase-admin verifyIdToken│
│     + DB disabled/revoked/MFA checks  │
│  6. Tenant/Workspace RBAC Resolution  │
│  7. Zod Input Schema Validation       │
└───────┬───────────────────┬───────────┘
        │                   │
        │ Parameterized SQL │ External Providers (Server-side only)
        │ + Tenant Context  ├──► Razorpay API & Signed Webhooks
        ▼                   ├──► Shopify Admin REST / WooCommerce v3
┌───────────────────────┐   ├──► Resend HTTPS API / Nodemailer SMTP
│ Supabase PostgreSQL   │   └──► Sentry Error Tracking (PII scrubbed)
│  • RLS Enabled        │
│  • AES-256-GCM Secrets│
│  • Atomic Quotas      │
│  • Webhook Idempotency│
│  • Encrypted Backups  │
└───────────────────────┘
```

## Key Architectural Principles

1. **Zero Client Trust**:
   - Client never selects `ownerId`, `tenantId`, `role`, or `plan` authoritatively.
   - Backend resolves `userId` from verified Firebase JWT, resolves `tenantId` & `workspaceId` from `tenant_members`/`workspace_members` in PostgreSQL, and enforces RBAC (`OWNER`, `ADMIN`, `ANALYST`, `VIEWER`) before data access.
2. **Fail-Closed Production Defaults**:
   - Missing `FIREBASE_PROJECT_ID` / `DATABASE_URL` / `ENCRYPTION_KEY` / `CORS_ALLOWED_ORIGINS` prevents insecure startup in `production`.
   - Missing webhook secrets or Razorpay webhook secrets return `503` (never accept unsigned payloads in production).
3. **Tenant-Isolated Streaming & Analytics**:
   - SSE uses short-lived single-use stream tickets (`POST /api/integrations/stream-ticket`) bound to `(userId, tenantId, workspaceId)`, avoiding JWT exposure in URLs and isolating broadcasts strictly to `sseClientsByTenant.get(tenantId)`.
   - Checkout Risk API (`/api/risk/check`) scopes order index queries by `tenant_id` (and optional `workspace_id`) and accepts tenant-scoped API keys (`X-Tenant-Api-Key`) hashed with SHA-256 in PostgreSQL.
4. **Preserved Deterministic Analytics Core**:
   - `src/utils/riskEngine.ts`, `src/utils/importPipeline.ts`, `src/utils/dataCleaningEngine.ts`, `src/utils/salesMetrics.ts`, `src/utils/exportReports.ts`, and `server/checkoutRisk.ts` retain their validated scoring rules (heuristic 0–100 / 2–98 indicators, never framed as calibrated probabilities).
