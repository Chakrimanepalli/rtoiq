-- Migration 0003 (Phase 4): Legal Consent Versioning, 30-Day Soft-Delete Window & Per-Plan Retention Settings

-- 1. Extend users with DPDP consent version and 30-day hard-purge schedule timestamp
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS dpdp_consent_version TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS deletion_scheduled_for TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_users_deletion_scheduled
  ON public.users (deletion_scheduled_for)
  WHERE deleted_at IS NOT NULL AND deletion_scheduled_for IS NOT NULL;

-- 2. Extend tenants with retention controls (webhooks & backups) and 30-day hard-purge schedule timestamp
ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS deletion_scheduled_for TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS retention_days_webhooks INTEGER NOT NULL DEFAULT 90,
  ADD COLUMN IF NOT EXISTS retention_days_backups INTEGER NOT NULL DEFAULT 90;

ALTER TABLE public.tenants
  DROP CONSTRAINT IF EXISTS chk_tenants_retention_wb,
  ADD CONSTRAINT chk_tenants_retention_wb
    CHECK (retention_days_webhooks >= 7 AND retention_days_backups >= 7);

CREATE INDEX IF NOT EXISTS idx_tenants_deletion_scheduled
  ON public.tenants (deletion_scheduled_for)
  WHERE deleted_at IS NOT NULL AND deletion_scheduled_for IS NOT NULL;

-- 3. Purge efficiency indexes for nightly retention worker
CREATE INDEX IF NOT EXISTS idx_backups_expires_at
  ON public.backups (expires_at);

CREATE INDEX IF NOT EXISTS idx_webhook_events_received_at
  ON public.webhook_events (tenant_id, received_at);

-- 4. Note: Invoices (document_type IN ('INVOICE', 'CREDIT_NOTE')) must remain retained for 8 years
--    under Indian GST statutory rules even after tenant deletion; tenant_id FK should SET NULL when
--    a purged tenant is permanently erased after its 30-day grace window.
ALTER TABLE public.invoices
  ALTER COLUMN tenant_id DROP NOT NULL;

ALTER TABLE public.invoices
  DROP CONSTRAINT IF EXISTS invoices_tenant_id_fkey,
  ADD CONSTRAINT invoices_tenant_id_fkey
    FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE SET NULL;
