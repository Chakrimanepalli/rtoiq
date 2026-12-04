-- Durable, PII-free record of trial starts so KPI cohorts survive organisation deletion.
-- Additive: new table + a rebuilt KPI view. Holds only an opaque tenant UUID and timestamps.
-- No FK to tenants on purpose (the row must outlive the organisation); backend-only like trial_claims.

CREATE TABLE IF NOT EXISTS public.trial_events (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id   UUID        NOT NULL,
  event       TEXT        NOT NULL CHECK (event IN ('started')),
  plan_id     TEXT        NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL,
  ends_at     TIMESTAMPTZ NOT NULL,
  CONSTRAINT uq_trial_events_tenant_event UNIQUE (tenant_id, event)
);

CREATE INDEX IF NOT EXISTS idx_trial_events_occurred ON public.trial_events (occurred_at);

ALTER TABLE public.trial_events ENABLE ROW LEVEL SECURITY;

-- Backfill trials that started before this table existed (idempotent).
INSERT INTO public.trial_events (tenant_id, event, plan_id, occurred_at, ends_at)
SELECT s.tenant_id, 'started', 'PRO',
       (s.notices_sent->>'trial_started')::timestamptz,
       (s.notices_sent->>'trial_started')::timestamptz + INTERVAL '14 days'
FROM public.subscriptions s
WHERE s.notices_sent ? 'trial_started'
ON CONFLICT (tenant_id, event) DO NOTHING;

-- Cohorts now come from trial_events, so a deleted organisation still counts as an activated trial.
DROP VIEW IF EXISTS public.kpi_trial_funnel;
CREATE VIEW public.kpi_trial_funnel AS
SELECT
  date_trunc('week', e.occurred_at) AS cohort_week,
  COUNT(*) AS trials_activated,
  COUNT(*) FILTER (WHERE s.status IN ('ACTIVE','AUTHENTICATED') AND s.plan_id <> 'FREE') AS converted_to_paid,
  COUNT(*) FILTER (WHERE s.status = 'TRIALING' AND s.current_period_end > NOW()) AS still_in_trial,
  COUNT(*) FILTER (WHERE s.tenant_id IS NOT NULL AND s.plan_id = 'FREE'
                     AND s.status IN ('EXPIRED','CANCELED','COMPLETED','HALTED')) AS expired_unconverted,
  COUNT(*) FILTER (WHERE s.tenant_id IS NULL) AS deleted_before_outcome
FROM public.trial_events e
LEFT JOIN public.subscriptions s ON s.tenant_id = e.tenant_id
WHERE e.event = 'started'
GROUP BY 1;

DO $$
DECLARE r TEXT;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON TABLE public.trial_events FROM %I', r);
      EXECUTE format('REVOKE ALL ON TABLE public.kpi_trial_funnel FROM %I', r);
    END IF;
  END LOOP;
END $$;
