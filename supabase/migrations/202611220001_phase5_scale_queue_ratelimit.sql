-- Migration 0007 (Phase 5): Distributed Webhook Worker Queue, Shared Rate Limit Store & Cross-Instance SSE Tickets

-- 1. Extend webhook_events with durable worker queue state, backoff scheduling, and dead-letter fields
ALTER TABLE public.webhook_events
  ADD COLUMN IF NOT EXISTS raw_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS next_retry_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS locked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS locked_by TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS max_retries INTEGER NOT NULL DEFAULT 5,
  ADD COLUMN IF NOT EXISTS dead_lettered_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_webhook_events_queue_claim
  ON public.webhook_events (next_retry_at ASC, received_at ASC)
  WHERE status IN ('RECEIVED', 'RETRYING');

CREATE INDEX IF NOT EXISTS idx_webhook_events_dead_letter
  ON public.webhook_events (tenant_id, dead_lettered_at DESC)
  WHERE status = 'DEAD_LETTER';

-- 2. Shared Cross-Instance Rate-Limit Buckets (Postgres-backed express-rate-limit store)
CREATE TABLE IF NOT EXISTS public.rate_limit_buckets (
  bucket_key TEXT PRIMARY KEY,
  hits INTEGER NOT NULL DEFAULT 0,
  reset_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_limit_buckets_reset_at
  ON public.rate_limit_buckets (reset_at ASC);

CREATE OR REPLACE FUNCTION public.consume_rate_limit_bucket(
  p_key TEXT,
  p_window_ms BIGINT
)
RETURNS TABLE(hits INTEGER, reset_epoch_ms BIGINT)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_now TIMESTAMPTZ := clock_timestamp();
  v_reset TIMESTAMPTZ := v_now + (GREATEST(1000, p_window_ms) || ' milliseconds')::INTERVAL;
  v_hits INTEGER;
  v_actual_reset TIMESTAMPTZ;
BEGIN
  INSERT INTO public.rate_limit_buckets (bucket_key, hits, reset_at)
  VALUES (p_key, 1, v_reset)
  ON CONFLICT (bucket_key) DO UPDATE SET
    hits = CASE
      WHEN public.rate_limit_buckets.reset_at <= v_now THEN 1
      ELSE public.rate_limit_buckets.hits + 1
    END,
    reset_at = CASE
      WHEN public.rate_limit_buckets.reset_at <= v_now THEN v_reset
      ELSE public.rate_limit_buckets.reset_at
    END
  RETURNING public.rate_limit_buckets.hits, public.rate_limit_buckets.reset_at
  INTO v_hits, v_actual_reset;

  hits := v_hits;
  reset_epoch_ms := (EXTRACT(EPOCH FROM v_actual_reset) * 1000)::BIGINT;
  RETURN NEXT;
END;
$$;

-- 3. Single-Use Cross-Instance SSE Stream Tickets
CREATE TABLE IF NOT EXISTS public.stream_tickets (
  ticket_hash TEXT PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  workspace_id UUID NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_stream_tickets_expires_at
  ON public.stream_tickets (expires_at ASC);
