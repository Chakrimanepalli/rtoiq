# RTOIQ PostgreSQL / Supabase Database Schema

Migrations are located in `supabase/migrations/`:
1. `202611200001_initial_saas_schema.sql`
2. `202611200002_rls_policies.sql`
3. `202611200003_plans_seed_and_functions.sql`
4. `202611210001_phase2_billing_subscriptions.sql`
5. `202611210002_phase3_gst_invoicing.sql`
6. `202611210003_phase4_legal_dpdp_retention.sql`
7. `202611220001_phase5_scale_queue_ratelimit.sql`

## Entity Overview

| Domain | Tables | Isolation & Key Design |
|---|---|---|
| Identity & Sessions | `users`, `stream_tickets` | Anchored on `firebase_uid`; stores `disabled_at`, `revoked_before`, `mfa_enrolled`, `dpdp_consent_at`, `dpdp_consent_version`, `deleted_at`, and `deletion_scheduled_for`. `stream_tickets` stores single-use hashed SSE tokens across instances. |
| Organizations & RBAC | `tenants`, `tenant_members`, `tenant_invitations`, `workspaces`, `workspace_members`, `tenant_api_keys` | Multi-tenant orgs with `OWNER`, `ADMIN`, `ANALYST`, `VIEWER`; expiring SHA-256 invite tokens; configurable per-tenant data retention caps; composite `(tenant_id, id)` unique keys. |
| Core Commerce & Risk | `customers`, `customer_risk_profiles`, `orders`, `reviews`, `notifications`, `risk_index_orders` | Composite `(tenant_id, workspace_id)` and `(tenant_id, customer_pk)` FKs prevent cross-tenant linking at the DB layer; PII encrypted/hashed on persisted server tables. |
| Connectors & Webhooks | `integrations`, `webhook_events` | AES-256-GCM encrypted API/webhook secrets with key-version prefix (`v2:<keyId>:...`); unique `(tenant_id, source, external_event_id)` for idempotency; worker queue columns (`raw_payload`, `next_retry_at`, `locked_at`, `locked_by`, `dead_lettered_at`) claimed via `FOR UPDATE SKIP LOCKED`. |
| Billing & Quotas | `plans`, `subscriptions`, `subscription_entitlements`, `billing_checkout_sessions`, `payment_events`, `invoices`, `invoice_sequences`, `usage_records` | Razorpay-backed subscriptions (`FREE`, `PRO`, `BUSINESS`, `ENTERPRISE`); sequential gap-free GST invoices & credit notes per FY (`Apr-Mar`); unique `provider_event_id` idempotency; `consume_tenant_quota_atomic()` locks `usage_records` row (`FOR UPDATE`). |
| Resilience & Rate Limits | `backups`, `audit_logs`, `email_deliveries`, `rate_limit_buckets` | Encrypted snapshot payloads with integrity checksums; append-only redacted `audit_logs`; cross-instance atomic rate-limit counters (`consume_rate_limit_bucket`). |

## Row Level Security (RLS)

All tenant/user tables enforce `ENABLE ROW LEVEL SECURITY`. Policies validate `public.is_tenant_authorized(tenant_id)`, checking both the server transaction context (`app.current_tenant_id`, `app.current_user_id`) and Supabase JWT `request.jwt.claim.sub`.

## Retention & Erasure

- `server/jobs/dataRetentionPurge.ts` purges expired backups, webhook logs, audit records, and risk-index orders per tenant/plan retention limits (see `docs/DATA_RETENTION.md`).
- Account deletion (`DELETE /api/account`) imposes a 30-day soft-delete window before hard erasure of Postgres, Firestore, and backup records while preserving anonymized statutory GST invoices for 8 years.

