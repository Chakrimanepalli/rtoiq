-- Migration 0001: Multi-tenant Commercial B2B SaaS Schema for RTOIQ / ReturnShield
-- Target Engine: PostgreSQL 15+ (Supabase)

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Shared updated_at trigger
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

-- 1. Users (anchored to Firebase Auth UID)
CREATE TABLE IF NOT EXISTS public.users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  firebase_uid TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL UNIQUE,
  email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  display_name TEXT NOT NULL DEFAULT 'Store Owner',
  mfa_enrolled BOOLEAN NOT NULL DEFAULT FALSE,
  disabled_at TIMESTAMPTZ,
  revoked_before TIMESTAMPTZ,
  active_tenant_id UUID,
  dpdp_consent_at TIMESTAMPTZ,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_users_email_len CHECK (char_length(email) BETWEEN 3 AND 254),
  CONSTRAINT chk_users_display_len CHECK (char_length(display_name) BETWEEN 1 AND 120)
);

CREATE INDEX IF NOT EXISTS idx_users_firebase_uid ON public.users (firebase_uid) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_users_email ON public.users (lower(email)) WHERE deleted_at IS NULL;

-- 2. Tenants (Organizations)
CREATE TABLE IF NOT EXISTS public.tenants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  owner_user_id UUID NOT NULL REFERENCES public.users(id),
  billing_email TEXT,
  default_currency TEXT NOT NULL DEFAULT 'INR',
  require_mfa BOOLEAN NOT NULL DEFAULT FALSE,
  retention_days_orders INTEGER NOT NULL DEFAULT 365,
  retention_days_audit INTEGER NOT NULL DEFAULT 365,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_tenants_slug CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$'),
  CONSTRAINT chk_tenants_retention CHECK (retention_days_orders >= 30 AND retention_days_audit >= 90)
);

CREATE INDEX IF NOT EXISTS idx_tenants_owner ON public.tenants (owner_user_id) WHERE deleted_at IS NULL;

-- 3. Tenant Members (Organization RBAC)
CREATE TABLE IF NOT EXISTS public.tenant_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  email_alerts_opt_in BOOLEAN NOT NULL DEFAULT TRUE,
  invited_by UUID REFERENCES public.users(id),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_tenant_member UNIQUE (tenant_id, user_id),
  CONSTRAINT chk_tenant_member_role CHECK (role IN ('OWNER', 'ADMIN', 'ANALYST', 'VIEWER')),
  CONSTRAINT chk_tenant_member_status CHECK (status IN ('ACTIVE', 'SUSPENDED', 'REVOKED'))
);

CREATE INDEX IF NOT EXISTS idx_tenant_members_tenant ON public.tenant_members (tenant_id, status) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_tenant_members_user ON public.tenant_members (user_id, status) WHERE deleted_at IS NULL;

-- 4. Tenant Invitations (Expiring HMAC-hashed invite tokens)
CREATE TABLE IF NOT EXISTS public.tenant_invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'PENDING',
  invited_by UUID NOT NULL REFERENCES public.users(id),
  expires_at TIMESTAMPTZ NOT NULL,
  accepted_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_invite_role CHECK (role IN ('ADMIN', 'ANALYST', 'VIEWER')),
  CONSTRAINT chk_invite_status CHECK (status IN ('PENDING', 'ACCEPTED', 'REVOKED', 'EXPIRED'))
);

CREATE INDEX IF NOT EXISTS idx_tenant_invitations_tenant ON public.tenant_invitations (tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_tenant_invitations_email ON public.tenant_invitations (lower(email), status);

-- 5. Workspaces (Storefronts within a Tenant)
CREATE TABLE IF NOT EXISTS public.workspaces (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  currency_code TEXT NOT NULL DEFAULT 'INR',
  high_risk_threshold INTEGER NOT NULL DEFAULT 50,
  rto_alert_threshold INTEGER NOT NULL DEFAULT 20,
  high_cod_verify_amount NUMERIC(14,2) NOT NULL DEFAULT 2500,
  playbook_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  alert_mail_config JSONB NOT NULL DEFAULT '{"emailAlertsEnabled":true,"minSeverity":"high","recipients":[]}'::jsonb,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_workspace_tenant_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_workspace_tenant_slug UNIQUE (tenant_id, slug),
  CONSTRAINT chk_ws_thresholds CHECK (
    high_risk_threshold BETWEEN 25 AND 90 AND
    rto_alert_threshold BETWEEN 5 AND 80 AND
    high_cod_verify_amount >= 0
  )
);

CREATE INDEX IF NOT EXISTS idx_workspaces_tenant ON public.workspaces (tenant_id) WHERE deleted_at IS NULL;

-- 6. Workspace Members (Optional fine-grained workspace override / membership)
CREATE TABLE IF NOT EXISTS public.workspace_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  workspace_id UUID NOT NULL,
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  role_override TEXT,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT fk_ws_member_workspace FOREIGN KEY (tenant_id, workspace_id)
    REFERENCES public.workspaces(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT uq_workspace_member UNIQUE (workspace_id, user_id),
  CONSTRAINT chk_ws_role_override CHECK (
    role_override IS NULL OR role_override IN ('OWNER', 'ADMIN', 'ANALYST', 'VIEWER')
  )
);

CREATE INDEX IF NOT EXISTS idx_workspace_members_tenant_ws ON public.workspace_members (tenant_id, workspace_id);

-- 7. Customers (Normalized tenant-scoped customer entity)
CREATE TABLE IF NOT EXISTS public.customers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  workspace_id UUID NOT NULL,
  external_customer_id TEXT NOT NULL,
  phone_hash TEXT,
  phone_masked TEXT,
  address_hash TEXT,
  pincode TEXT DEFAULT '',
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT fk_customer_workspace FOREIGN KEY (tenant_id, workspace_id)
    REFERENCES public.workspaces(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT uq_customer_tenant_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_customer_ws_external UNIQUE (tenant_id, workspace_id, external_customer_id)
);

CREATE INDEX IF NOT EXISTS idx_customers_tenant_ws ON public.customers (tenant_id, workspace_id);
CREATE INDEX IF NOT EXISTS idx_customers_phone_hash ON public.customers (tenant_id, phone_hash) WHERE phone_hash IS NOT NULL;

-- 8. Customer Risk Profiles
CREATE TABLE IF NOT EXISTS public.customer_risk_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  workspace_id UUID NOT NULL,
  customer_pk UUID NOT NULL,
  external_customer_id TEXT NOT NULL,
  risk_score INTEGER NOT NULL DEFAULT 0,
  rto_heuristic_score INTEGER NOT NULL DEFAULT 2,
  risk_band TEXT NOT NULL DEFAULT 'Low',
  total_orders INTEGER NOT NULL DEFAULT 0,
  returns_count INTEGER NOT NULL DEFAULT 0,
  rto_count INTEGER NOT NULL DEFAULT 0,
  ring_accounts_count INTEGER NOT NULL DEFAULT 0,
  reasons JSONB NOT NULL DEFAULT '[]'::jsonb,
  computed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT fk_crp_workspace FOREIGN KEY (tenant_id, workspace_id)
    REFERENCES public.workspaces(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT fk_crp_customer FOREIGN KEY (tenant_id, customer_pk)
    REFERENCES public.customers(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT uq_crp_customer UNIQUE (tenant_id, workspace_id, customer_pk),
  CONSTRAINT chk_crp_scores CHECK (
    risk_score BETWEEN 0 AND 100 AND
    rto_heuristic_score BETWEEN 0 AND 100 AND
    risk_band IN ('Low', 'Medium', 'High')
  )
);

CREATE INDEX IF NOT EXISTS idx_crp_tenant_band ON public.customer_risk_profiles (tenant_id, workspace_id, risk_band, risk_score DESC);

-- 9. Orders (Tenant & Workspace scoped)
CREATE TABLE IF NOT EXISTS public.orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  workspace_id UUID NOT NULL,
  customer_pk UUID,
  external_order_id TEXT NOT NULL,
  external_customer_id TEXT NOT NULL DEFAULT '',
  order_date DATE NOT NULL,
  phone_encrypted TEXT DEFAULT '',
  phone_hash TEXT DEFAULT '',
  address_encrypted TEXT DEFAULT '',
  address_hash TEXT DEFAULT '',
  pincode TEXT NOT NULL DEFAULT '',
  payment_mode TEXT NOT NULL DEFAULT 'PREPAID',
  order_value NUMERIC(14,2) NOT NULL DEFAULT 0,
  order_status TEXT NOT NULL DEFAULT 'Delivered',
  return_flag BOOLEAN NOT NULL DEFAULT FALSE,
  refund_flag BOOLEAN NOT NULL DEFAULT FALSE,
  return_reason TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'csv',
  tracking_number TEXT DEFAULT '',
  high_value_flag BOOLEAN NOT NULL DEFAULT FALSE,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT fk_order_workspace FOREIGN KEY (tenant_id, workspace_id)
    REFERENCES public.workspaces(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT fk_order_customer FOREIGN KEY (tenant_id, customer_pk)
    REFERENCES public.customers(tenant_id, id) ON DELETE SET NULL,
  CONSTRAINT uq_order_tenant_ws_external UNIQUE (tenant_id, workspace_id, external_order_id),
  CONSTRAINT chk_order_value_nonneg CHECK (order_value >= 0),
  CONSTRAINT chk_order_status CHECK (order_status IN ('Delivered', 'Returned', 'RTO', 'Cancelled'))
);

CREATE INDEX IF NOT EXISTS idx_orders_tenant_date ON public.orders (tenant_id, workspace_id, order_date DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_orders_tenant_status ON public.orders (tenant_id, workspace_id, order_status) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_orders_tenant_customer ON public.orders (tenant_id, workspace_id, external_customer_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_orders_tenant_pincode ON public.orders (tenant_id, workspace_id, pincode) WHERE deleted_at IS NULL;

-- 10. Reviews (Human analyst dispositions)
CREATE TABLE IF NOT EXISTS public.reviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  workspace_id UUID NOT NULL,
  customer_pk UUID,
  external_customer_id TEXT NOT NULL,
  decision TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  risk_score_at_review INTEGER NOT NULL DEFAULT 0,
  reviewed_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT fk_review_workspace FOREIGN KEY (tenant_id, workspace_id)
    REFERENCES public.workspaces(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT fk_review_customer FOREIGN KEY (tenant_id, customer_pk)
    REFERENCES public.customers(tenant_id, id) ON DELETE SET NULL,
  CONSTRAINT uq_review_tenant_ws_customer UNIQUE (tenant_id, workspace_id, external_customer_id),
  CONSTRAINT chk_review_decision CHECK (decision IN ('approved', 'watchlist', 'cod_restricted', 'manual_verification')),
  CONSTRAINT chk_review_notes_len CHECK (char_length(notes) <= 500),
  CONSTRAINT chk_review_score CHECK (risk_score_at_review BETWEEN 0 AND 100)
);

CREATE INDEX IF NOT EXISTS idx_reviews_tenant_ws ON public.reviews (tenant_id, workspace_id) WHERE deleted_at IS NULL;

-- 11. Notifications
CREATE TABLE IF NOT EXISTS public.notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  workspace_id UUID NOT NULL,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  severity TEXT NOT NULL,
  category TEXT NOT NULL,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT fk_notif_workspace FOREIGN KEY (tenant_id, workspace_id)
    REFERENCES public.workspaces(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT chk_notif_severity CHECK (severity IN ('high', 'medium', 'low', 'info')),
  CONSTRAINT chk_notif_category CHECK (category IN ('risk_spike', 'rto_surge', 'identity_cluster', 'system'))
);

CREATE INDEX IF NOT EXISTS idx_notifications_tenant_unread ON public.notifications (tenant_id, workspace_id, is_read, created_at DESC) WHERE deleted_at IS NULL;

-- 12. Integrations (Per-tenant AES-256-GCM encrypted credentials)
CREATE TABLE IF NOT EXISTS public.integrations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  workspace_id UUID NOT NULL,
  provider TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'INACTIVE',
  store_host TEXT DEFAULT '',
  credentials_encrypted TEXT DEFAULT '',
  webhook_secret_encrypted TEXT DEFAULT '',
  credentials_mask TEXT DEFAULT '',
  webhook_secret_mask TEXT DEFAULT '',
  last_synced_at TIMESTAMPTZ,
  last_error TEXT DEFAULT '',
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT fk_integration_workspace FOREIGN KEY (tenant_id, workspace_id)
    REFERENCES public.workspaces(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT uq_integration_tenant_ws_provider UNIQUE (tenant_id, workspace_id, provider),
  CONSTRAINT chk_integration_provider CHECK (provider IN ('shopify', 'woocommerce', 'shiprocket', 'delhivery')),
  CONSTRAINT chk_integration_status CHECK (status IN ('ACTIVE', 'INACTIVE', 'ERROR'))
);

CREATE INDEX IF NOT EXISTS idx_integrations_tenant ON public.integrations (tenant_id, workspace_id) WHERE deleted_at IS NULL;

-- 13. Webhook Events (Idempotency, Deduplication, Replay & Retry Status)
CREATE TABLE IF NOT EXISTS public.webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  workspace_id UUID,
  source TEXT NOT NULL,
  topic TEXT NOT NULL,
  external_event_id TEXT NOT NULL,
  payload_sha256 TEXT NOT NULL,
  verified BOOLEAN NOT NULL DEFAULT FALSE,
  signature_note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'PROCESSED',
  retry_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT DEFAULT '',
  orders_processed INTEGER NOT NULL DEFAULT 0,
  summary TEXT NOT NULL DEFAULT '',
  normalized_orders JSONB NOT NULL DEFAULT '[]'::jsonb,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT fk_webhook_workspace FOREIGN KEY (tenant_id, workspace_id)
    REFERENCES public.workspaces(tenant_id, id) ON DELETE SET NULL,
  CONSTRAINT uq_webhook_idempotency UNIQUE (tenant_id, source, external_event_id),
  CONSTRAINT chk_webhook_source CHECK (source IN ('shopify', 'woocommerce', 'shiprocket', 'delhivery')),
  CONSTRAINT chk_webhook_status CHECK (status IN ('RECEIVED', 'PROCESSED', 'FAILED', 'RETRYING', 'DEAD_LETTER'))
);

CREATE INDEX IF NOT EXISTS idx_webhook_events_tenant_time ON public.webhook_events (tenant_id, received_at DESC);
CREATE INDEX IF NOT EXISTS idx_webhook_events_status ON public.webhook_events (tenant_id, status);

-- 14. Plans (Canonical commercial SaaS tiers)
CREATE TABLE IF NOT EXISTS public.plans (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  badge TEXT DEFAULT '',
  tagline TEXT NOT NULL,
  price_inr_monthly INTEGER NOT NULL,
  price_inr_annual_monthly INTEGER NOT NULL,
  price_usd_monthly INTEGER NOT NULL,
  price_usd_annual_monthly INTEGER NOT NULL,
  max_orders_per_month INTEGER,
  max_workspaces INTEGER,
  max_team_members INTEGER,
  max_webhooks_per_month INTEGER,
  max_risk_checks_per_month INTEGER,
  max_emails_per_month INTEGER,
  features JSONB NOT NULL DEFAULT '{}'::jsonb,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_plan_id CHECK (id IN ('FREE', 'PRO', 'BUSINESS', 'ENTERPRISE'))
);

-- 15. Subscriptions (Razorpay-backed per tenant)
CREATE TABLE IF NOT EXISTS public.subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL UNIQUE REFERENCES public.tenants(id) ON DELETE CASCADE,
  plan_id TEXT NOT NULL REFERENCES public.plans(id),
  billing_cycle TEXT NOT NULL DEFAULT 'MONTHLY',
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  provider TEXT NOT NULL DEFAULT 'razorpay',
  provider_customer_id TEXT DEFAULT '',
  provider_subscription_id TEXT DEFAULT '',
  provider_order_id TEXT DEFAULT '',
  current_period_start TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  current_period_end TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '30 days'),
  grace_period_ends_at TIMESTAMPTZ,
  cancel_at_period_end BOOLEAN NOT NULL DEFAULT FALSE,
  canceled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_sub_cycle CHECK (billing_cycle IN ('MONTHLY', 'ANNUAL')),
  CONSTRAINT chk_sub_status CHECK (status IN ('ACTIVE', 'TRIALING', 'PAST_DUE', 'GRACE_PERIOD', 'CANCELED', 'EXPIRED'))
);

CREATE INDEX IF NOT EXISTS idx_subscriptions_status ON public.subscriptions (status, current_period_end);

-- 16. Subscription Entitlements (Materialized snapshot / enterprise overrides)
CREATE TABLE IF NOT EXISTS public.subscription_entitlements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL UNIQUE REFERENCES public.tenants(id) ON DELETE CASCADE,
  plan_id TEXT NOT NULL REFERENCES public.plans(id),
  max_orders_per_month INTEGER,
  max_workspaces INTEGER,
  max_team_members INTEGER,
  max_webhooks_per_month INTEGER,
  max_risk_checks_per_month INTEGER,
  max_emails_per_month INTEGER,
  live_sync_webhooks BOOLEAN NOT NULL DEFAULT FALSE,
  email_alerts BOOLEAN NOT NULL DEFAULT FALSE,
  action_queues_export BOOLEAN NOT NULL DEFAULT FALSE,
  server_backups BOOLEAN NOT NULL DEFAULT FALSE,
  checkout_risk_api BOOLEAN NOT NULL DEFAULT FALSE,
  automated_playbooks BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 17. Payment Events (Razorpay webhook & checkout idempotency ledger)
CREATE TABLE IF NOT EXISTS public.payment_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID REFERENCES public.tenants(id) ON DELETE SET NULL,
  provider TEXT NOT NULL DEFAULT 'razorpay',
  provider_event_id TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  provider_payment_id TEXT DEFAULT '',
  provider_order_id TEXT DEFAULT '',
  provider_subscription_id TEXT DEFAULT '',
  amount_minor INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'INR',
  signature_verified BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'PROCESSED',
  raw_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_payment_amt CHECK (amount_minor >= 0)
);

CREATE INDEX IF NOT EXISTS idx_payment_events_tenant ON public.payment_events (tenant_id, created_at DESC);

-- 18. Invoices
CREATE TABLE IF NOT EXISTS public.invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  subscription_id UUID REFERENCES public.subscriptions(id) ON DELETE SET NULL,
  invoice_number TEXT NOT NULL UNIQUE,
  plan_id TEXT NOT NULL REFERENCES public.plans(id),
  billing_cycle TEXT NOT NULL DEFAULT 'MONTHLY',
  amount_minor INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'INR',
  status TEXT NOT NULL DEFAULT 'PAID',
  provider_payment_id TEXT DEFAULT '',
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_invoice_amt CHECK (amount_minor >= 0),
  CONSTRAINT chk_invoice_status CHECK (status IN ('DRAFT', 'OPEN', 'PAID', 'REFUNDED', 'VOID'))
);

CREATE INDEX IF NOT EXISTS idx_invoices_tenant ON public.invoices (tenant_id, issued_at DESC);

-- 19. Usage Records (Monthly atomic metering per tenant)
CREATE TABLE IF NOT EXISTS public.usage_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  period_month TEXT NOT NULL, -- YYYY-MM
  orders_ingested INTEGER NOT NULL DEFAULT 0,
  risk_checks_executed INTEGER NOT NULL DEFAULT 0,
  webhooks_processed INTEGER NOT NULL DEFAULT 0,
  emails_sent INTEGER NOT NULL DEFAULT 0,
  backups_created INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_usage_tenant_month UNIQUE (tenant_id, period_month),
  CONSTRAINT chk_usage_period CHECK (period_month ~ '^\d{4}-\d{2}$'),
  CONSTRAINT chk_usage_nonneg CHECK (
    orders_ingested >= 0 AND
    risk_checks_executed >= 0 AND
    webhooks_processed >= 0 AND
    emails_sent >= 0 AND
    backups_created >= 0
  )
);

CREATE INDEX IF NOT EXISTS idx_usage_tenant_month ON public.usage_records (tenant_id, period_month);

-- 20. Backups (Encrypted workspace snapshots + optional S3/Supabase storage reference)
CREATE TABLE IF NOT EXISTS public.backups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  workspace_id UUID,
  created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  backup_type TEXT NOT NULL,
  store_name TEXT NOT NULL,
  record_counts JSONB NOT NULL DEFAULT '{}'::jsonb,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  checksum_sha256 TEXT NOT NULL DEFAULT '',
  storage_backend TEXT NOT NULL DEFAULT 'postgres_encrypted',
  storage_key TEXT DEFAULT '',
  payload_encrypted TEXT DEFAULT '',
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '30 days'),
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT fk_backup_workspace FOREIGN KEY (tenant_id, workspace_id)
    REFERENCES public.workspaces(tenant_id, id) ON DELETE SET NULL,
  CONSTRAINT chk_backup_type CHECK (backup_type IN ('manual', 'pre_import', 'pre_restore', 'scheduled')),
  CONSTRAINT chk_backup_size CHECK (size_bytes >= 0)
);

CREATE INDEX IF NOT EXISTS idx_backups_tenant_created ON public.backups (tenant_id, created_at DESC) WHERE deleted_at IS NULL;

-- 21. Audit Logs (Append-only security & operator audit trail, PII-redacted)
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  workspace_id UUID,
  actor_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  actor_label TEXT NOT NULL,
  actor_role TEXT NOT NULL DEFAULT 'SYSTEM',
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL DEFAULT '',
  resource_id TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  ip_hash TEXT DEFAULT '',
  request_id TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_tenant_created ON public.audit_logs (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON public.audit_logs (tenant_id, action);

-- 22. Email Deliveries (Tenant-scoped dispatch log)
CREATE TABLE IF NOT EXISTS public.email_deliveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  workspace_id UUID,
  sent_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  recipient_count INTEGER NOT NULL DEFAULT 0,
  recipients_masked JSONB NOT NULL DEFAULT '[]'::jsonb,
  subject TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'info',
  provider TEXT NOT NULL DEFAULT 'none',
  delivered BOOLEAN NOT NULL DEFAULT FALSE,
  status_note TEXT NOT NULL DEFAULT '',
  provider_message_id TEXT DEFAULT '',
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_email_severity CHECK (severity IN ('high', 'medium', 'low', 'info'))
);

CREATE INDEX IF NOT EXISTS idx_email_deliveries_tenant ON public.email_deliveries (tenant_id, sent_at DESC);

-- 23. Risk Index Orders (Tenant-scoped fast lookup cache for /api/risk/check)
CREATE TABLE IF NOT EXISTS public.risk_index_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  workspace_id UUID NOT NULL,
  external_order_id TEXT NOT NULL,
  order_date TEXT NOT NULL DEFAULT '',
  external_customer_id TEXT NOT NULL DEFAULT '',
  phone_digits TEXT NOT NULL DEFAULT '',
  address_normalized TEXT NOT NULL DEFAULT '',
  pincode TEXT NOT NULL DEFAULT '',
  payment_mode TEXT NOT NULL DEFAULT 'PREPAID',
  order_value NUMERIC(14,2) NOT NULL DEFAULT 0,
  order_status TEXT NOT NULL DEFAULT 'Delivered',
  return_flag BOOLEAN NOT NULL DEFAULT FALSE,
  refund_flag BOOLEAN NOT NULL DEFAULT FALSE,
  return_reason TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT fk_risk_idx_workspace FOREIGN KEY (tenant_id, workspace_id)
    REFERENCES public.workspaces(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT uq_risk_idx_order UNIQUE (tenant_id, workspace_id, external_order_id)
);

CREATE INDEX IF NOT EXISTS idx_risk_idx_tenant_ws ON public.risk_index_orders (tenant_id, workspace_id);
CREATE INDEX IF NOT EXISTS idx_risk_idx_phone ON public.risk_index_orders (tenant_id, workspace_id, phone_digits) WHERE phone_digits <> '';
CREATE INDEX IF NOT EXISTS idx_risk_idx_pincode ON public.risk_index_orders (tenant_id, workspace_id, pincode) WHERE pincode <> '';

-- 24. Tenant Scoped API Keys (replaces insecure global API_AUTH_TOKEN)
CREATE TABLE IF NOT EXISTS public.tenant_api_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  workspace_id UUID NOT NULL,
  name TEXT NOT NULL,
  key_prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  scopes TEXT[] NOT NULL DEFAULT ARRAY['risk:check'],
  created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  last_used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT fk_api_key_workspace FOREIGN KEY (tenant_id, workspace_id)
    REFERENCES public.workspaces(tenant_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_tenant_api_keys_tenant ON public.tenant_api_keys (tenant_id) WHERE revoked_at IS NULL;

-- Attach updated_at triggers
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'users','tenants','tenant_members','tenant_invitations','workspaces',
    'workspace_members','customers','customer_risk_profiles','orders','reviews',
    'notifications','integrations','webhook_events','plans','subscriptions',
    'subscription_entitlements','payment_events','invoices','usage_records',
    'backups','risk_index_orders','tenant_api_keys'
  ]
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%I_updated_at ON public.%I;', t, t);
    EXECUTE format('CREATE TRIGGER trg_%I_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();', t, t);
  END LOOP;
END;
$$;
