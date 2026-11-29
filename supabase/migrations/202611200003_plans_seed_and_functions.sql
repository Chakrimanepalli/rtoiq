-- Migration 0003: Plan Catalog Seed, Atomic Quota Consumption & Data Retention Jobs

INSERT INTO public.plans (
  id, name, badge, tagline,
  price_inr_monthly, price_inr_annual_monthly, price_usd_monthly, price_usd_annual_monthly,
  max_orders_per_month, max_workspaces, max_team_members,
  max_webhooks_per_month, max_risk_checks_per_month, max_emails_per_month,
  features, active
)
VALUES
  (
    'FREE', 'Free', '', 'Starter diagnostic workspace for early D2C stores',
    0, 0, 0, 0,
    500, 1, 1, 0, 50, 0,
    '{"liveSyncWebhooks":false,"emailAlerts":false,"actionQueuesExport":false,"serverBackups":false,"checkoutRiskApi":false,"automatedPlaybooks":false}'::jsonb,
    TRUE
  ),
  (
    'PRO', 'Pro', 'Most Popular', 'Live webhooks, action exports, backups & multi-seat ops',
    2499, 1999, 39, 29,
    25000, 5, 5, 10000, 2500, 500,
    '{"liveSyncWebhooks":true,"emailAlerts":true,"actionQueuesExport":true,"serverBackups":true,"checkoutRiskApi":false,"automatedPlaybooks":false}'::jsonb,
    TRUE
  ),
  (
    'BUSINESS', 'Business', 'Growth Teams', 'Real-time Checkout COD API, automated playbooks & larger scale',
    4999, 3999, 79, 63,
    150000, 15, 20, 100000, 50000, 5000,
    '{"liveSyncWebhooks":true,"emailAlerts":true,"actionQueuesExport":true,"serverBackups":true,"checkoutRiskApi":true,"automatedPlaybooks":true}'::jsonb,
    TRUE
  ),
  (
    'ENTERPRISE', 'Enterprise', 'No Limits', 'Unlimited scale, agencies, SSO/MFA policy & priority SLA',
    9999, 7999, 149, 119,
    NULL, NULL, NULL, NULL, NULL, NULL,
    '{"liveSyncWebhooks":true,"emailAlerts":true,"actionQueuesExport":true,"serverBackups":true,"checkoutRiskApi":true,"automatedPlaybooks":true}'::jsonb,
    TRUE
  )
ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  badge = EXCLUDED.badge,
  tagline = EXCLUDED.tagline,
  price_inr_monthly = EXCLUDED.price_inr_monthly,
  price_inr_annual_monthly = EXCLUDED.price_inr_annual_monthly,
  price_usd_monthly = EXCLUDED.price_usd_monthly,
  price_usd_annual_monthly = EXCLUDED.price_usd_annual_monthly,
  max_orders_per_month = EXCLUDED.max_orders_per_month,
  max_workspaces = EXCLUDED.max_workspaces,
  max_team_members = EXCLUDED.max_team_members,
  max_webhooks_per_month = EXCLUDED.max_webhooks_per_month,
  max_risk_checks_per_month = EXCLUDED.max_risk_checks_per_month,
  max_emails_per_month = EXCLUDED.max_emails_per_month,
  features = EXCLUDED.features,
  active = EXCLUDED.active;

-- Atomic monthly quota consumption function (prevents race-condition quota bypasses)
CREATE OR REPLACE FUNCTION public.consume_tenant_quota_atomic(
  p_tenant_id UUID,
  p_period_month TEXT,
  p_metric TEXT,
  p_delta INTEGER,
  p_limit INTEGER
)
RETURNS TABLE (allowed BOOLEAN, current_usage INTEGER, limit_value INTEGER)
LANGUAGE plpgsql
AS $$
DECLARE
  v_val INTEGER;
BEGIN
  IF p_delta < 0 THEN
    RAISE EXCEPTION 'Delta must be non-negative';
  END IF;

  INSERT INTO public.usage_records (tenant_id, period_month)
  VALUES (p_tenant_id, p_period_month)
  ON CONFLICT (tenant_id, period_month) DO NOTHING;

  -- Lock usage row for this tenant & month
  SELECT
    CASE p_metric
      WHEN 'orders_ingested' THEN ur.orders_ingested
      WHEN 'risk_checks_executed' THEN ur.risk_checks_executed
      WHEN 'webhooks_processed' THEN ur.webhooks_processed
      WHEN 'emails_sent' THEN ur.emails_sent
      WHEN 'backups_created' THEN ur.backups_created
      ELSE 0
    END
  INTO v_val
  FROM public.usage_records ur
  WHERE ur.tenant_id = p_tenant_id AND ur.period_month = p_period_month
  FOR UPDATE;

  IF p_limit IS NOT NULL AND (v_val + p_delta) > p_limit THEN
    RETURN QUERY SELECT FALSE, v_val, p_limit;
    RETURN;
  END IF;

  IF p_metric = 'orders_ingested' THEN
    UPDATE public.usage_records SET orders_ingested = orders_ingested + p_delta WHERE tenant_id = p_tenant_id AND period_month = p_period_month RETURNING orders_ingested INTO v_val;
  ELSIF p_metric = 'risk_checks_executed' THEN
    UPDATE public.usage_records SET risk_checks_executed = risk_checks_executed + p_delta WHERE tenant_id = p_tenant_id AND period_month = p_period_month RETURNING risk_checks_executed INTO v_val;
  ELSIF p_metric = 'webhooks_processed' THEN
    UPDATE public.usage_records SET webhooks_processed = webhooks_processed + p_delta WHERE tenant_id = p_tenant_id AND period_month = p_period_month RETURNING webhooks_processed INTO v_val;
  ELSIF p_metric = 'emails_sent' THEN
    UPDATE public.usage_records SET emails_sent = emails_sent + p_delta WHERE tenant_id = p_tenant_id AND period_month = p_period_month RETURNING emails_sent INTO v_val;
  ELSIF p_metric = 'backups_created' THEN
    UPDATE public.usage_records SET backups_created = backups_created + p_delta WHERE tenant_id = p_tenant_id AND period_month = p_period_month RETURNING backups_created INTO v_val;
  ELSE
    RAISE EXCEPTION 'Unknown quota metric: %', p_metric;
  END IF;

  RETURN QUERY SELECT TRUE, v_val, p_limit;
END;
$$;

-- Retention cleanup functions (scheduled via Supabase pg_cron or operational worker)
CREATE OR REPLACE FUNCTION public.purge_expired_operational_records()
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
  v_backups_deleted INTEGER := 0;
  v_webhooks_deleted INTEGER := 0;
  v_invites_expired INTEGER := 0;
BEGIN
  DELETE FROM public.backups WHERE expires_at < NOW() OR deleted_at < NOW() - INTERVAL '30 days';
  GET DIAGNOSTICS v_backups_deleted = ROW_COUNT;

  DELETE FROM public.webhook_events WHERE received_at < NOW() - INTERVAL '90 days' AND status IN ('PROCESSED', 'DEAD_LETTER');
  GET DIAGNOSTICS v_webhooks_deleted = ROW_COUNT;

  UPDATE public.tenant_invitations
  SET status = 'EXPIRED'
  WHERE status = 'PENDING' AND expires_at < NOW();
  GET DIAGNOSTICS v_invites_expired = ROW_COUNT;

  RETURN jsonb_build_object(
    'backupsDeleted', v_backups_deleted,
    'webhookEventsDeleted', v_webhooks_deleted,
    'invitationsExpired', v_invites_expired
  );
END;
$$;
