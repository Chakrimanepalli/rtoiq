-- Operator-only, aggregate KPI views for the 6-month free-trial feedback period.
-- Additive and read-only: creates views only; no table is changed and no PII is exposed
-- (counts and tenant UUIDs only). Not reachable by anon/authenticated roles.
-- NOT measured here (no data captured yet): risk-flag overrides, COD confirmation outcomes,
-- false-positive rate, support requests. See docs/KPI_DASHBOARD_REQUIREMENTS.md.

-- DROP first: migration 202612040003 later redefines this view with different columns, and this file must stay re-runnable.
DROP VIEW IF EXISTS public.kpi_trial_funnel;
CREATE VIEW public.kpi_trial_funnel AS
SELECT
  date_trunc('week', (s.notices_sent->>'trial_started')::timestamptz) AS cohort_week,
  COUNT(*) AS trials_activated,
  COUNT(*) FILTER (WHERE s.status IN ('ACTIVE','AUTHENTICATED') AND s.plan_id <> 'FREE') AS converted_to_paid,
  COUNT(*) FILTER (WHERE s.status = 'TRIALING' AND s.current_period_end > NOW()) AS still_in_trial,
  COUNT(*) FILTER (WHERE s.status = 'EXPIRED' OR (s.plan_id = 'FREE' AND s.notices_sent ? 'trial_ended')) AS expired_unconverted
FROM public.subscriptions s
WHERE s.notices_sent ? 'trial_started'
GROUP BY 1;

CREATE OR REPLACE VIEW public.kpi_subscription_status AS
SELECT plan_id, status, COUNT(*) AS tenants
FROM public.subscriptions
GROUP BY plan_id, status;

CREATE OR REPLACE VIEW public.kpi_tenant_usage_monthly AS
SELECT
  u.period_month,
  COUNT(*) FILTER (WHERE u.orders_ingested > 0 OR u.risk_checks_executed > 0) AS active_merchants,
  SUM(u.orders_ingested) AS orders_analysed,
  SUM(u.risk_checks_executed) AS risk_checks,
  SUM(u.webhooks_processed) AS webhooks_processed,
  SUM(u.emails_sent) AS alert_emails_sent,
  SUM(u.backups_created) AS backups_created
FROM public.usage_records u
GROUP BY u.period_month;

-- Recorded delivery outcomes per merchant (from imported/synced order_status).
-- RTO rate here is a merchant-wide descriptive number, NOT proof of RTO reduction:
-- a reduction claim needs a pre-RTOIQ baseline and a comparable cohort.
CREATE OR REPLACE VIEW public.kpi_order_outcomes_by_tenant AS
SELECT
  o.tenant_id,
  date_trunc('month', o.order_date)::date AS order_month,
  COUNT(*) AS orders,
  COUNT(*) FILTER (WHERE o.order_status = 'RTO') AS rto_orders,
  COUNT(*) FILTER (WHERE o.order_status = 'Returned') AS returned_orders,
  COUNT(*) FILTER (WHERE o.order_status = 'Delivered') AS delivered_orders,
  COUNT(*) FILTER (WHERE o.payment_mode = 'COD') AS cod_orders,
  COUNT(*) FILTER (WHERE o.payment_mode = 'COD' AND o.order_status = 'RTO') AS cod_rto_orders,
  ROUND(100.0 * COUNT(*) FILTER (WHERE o.order_status = 'RTO') / NULLIF(COUNT(*), 0), 2) AS rto_rate_pct
FROM public.orders o
WHERE o.deleted_at IS NULL
GROUP BY o.tenant_id, date_trunc('month', o.order_date);

DO $$
DECLARE v TEXT;
BEGIN
  FOREACH v IN ARRAY ARRAY['kpi_trial_funnel','kpi_subscription_status','kpi_tenant_usage_monthly','kpi_order_outcomes_by_tenant']
  LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM anon', v);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM authenticated', v);
    END IF;
  END LOOP;
END $$;
