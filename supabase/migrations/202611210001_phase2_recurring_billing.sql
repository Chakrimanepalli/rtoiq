-- Migration 0004 (Phase 2): Razorpay Subscriptions, Recurring Billing State Machine & Checkout Idempotency

-- 1. Sync plans table with current commercial INR/USD catalog prices
UPDATE public.plans SET
  price_inr_monthly = 799,
  price_inr_annual_monthly = 639,
  price_usd_monthly = 12,
  price_usd_annual_monthly = 9
WHERE id = 'PRO';

UPDATE public.plans SET
  price_inr_monthly = 1999,
  price_inr_annual_monthly = 1599,
  price_usd_monthly = 29,
  price_usd_annual_monthly = 23
WHERE id = 'BUSINESS';

UPDATE public.plans SET
  price_inr_monthly = 4499,
  price_inr_annual_monthly = 3599,
  price_usd_monthly = 59,
  price_usd_annual_monthly = 47
WHERE id = 'ENTERPRISE';

-- 2. Extend subscriptions for recurring lifecycle, scheduled downgrades, out-of-order protection & notice deduplication
ALTER TABLE public.subscriptions
  DROP CONSTRAINT IF EXISTS chk_sub_status;

ALTER TABLE public.subscriptions
  ADD CONSTRAINT chk_sub_status CHECK (
    status IN (
      'ACTIVE',
      'AUTHENTICATED',
      'TRIALING',
      'PENDING',
      'PAST_DUE',
      'GRACE_PERIOD',
      'HALTED',
      'CANCELED',
      'COMPLETED',
      'EXPIRED'
    )
  );

ALTER TABLE public.subscriptions
  ADD COLUMN IF NOT EXISTS scheduled_plan_id TEXT REFERENCES public.plans(id),
  ADD COLUMN IF NOT EXISTS scheduled_billing_cycle TEXT,
  ADD COLUMN IF NOT EXISTS last_billing_event_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_billing_event_type TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS notices_sent JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.subscriptions
  DROP CONSTRAINT IF EXISTS chk_sub_scheduled_cycle;

ALTER TABLE public.subscriptions
  ADD CONSTRAINT chk_sub_scheduled_cycle CHECK (
    scheduled_billing_cycle IS NULL OR scheduled_billing_cycle IN ('MONTHLY', 'ANNUAL')
  );

CREATE INDEX IF NOT EXISTS idx_subscriptions_provider_sub_id
  ON public.subscriptions (provider_subscription_id)
  WHERE provider_subscription_id <> '';

CREATE INDEX IF NOT EXISTS idx_subscriptions_provider_order_id
  ON public.subscriptions (provider_order_id)
  WHERE provider_order_id <> '';

-- 3. Billing checkout sessions (double-click idempotency + cross-tenant ownership verification)
CREATE TABLE IF NOT EXISTS public.billing_checkout_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  plan_id TEXT NOT NULL REFERENCES public.plans(id),
  billing_cycle TEXT NOT NULL CHECK (billing_cycle IN ('MONTHLY', 'ANNUAL')),
  currency TEXT NOT NULL CHECK (currency IN ('INR', 'USD')),
  mode TEXT NOT NULL CHECK (mode IN ('razorpay', 'sandbox')),
  kind TEXT NOT NULL CHECK (kind IN ('subscription', 'order')),
  provider_subscription_id TEXT DEFAULT '',
  provider_order_id TEXT DEFAULT '',
  amount_minor INTEGER NOT NULL CHECK (amount_minor >= 0),
  proration_credit_minor INTEGER NOT NULL DEFAULT 0 CHECK (proration_credit_minor >= 0),
  net_amount_minor INTEGER NOT NULL CHECK (net_amount_minor >= 0),
  idempotency_key TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'COMPLETED', 'EXPIRED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_billing_checkout_tenant_idem
  ON public.billing_checkout_sessions (tenant_id, idempotency_key)
  WHERE idempotency_key <> '';

CREATE INDEX IF NOT EXISTS idx_billing_checkout_provider_ids
  ON public.billing_checkout_sessions (provider_subscription_id, provider_order_id);

DROP TRIGGER IF EXISTS trg_billing_checkout_sessions_updated_at ON public.billing_checkout_sessions;
CREATE TRIGGER trg_billing_checkout_sessions_updated_at
  BEFORE UPDATE ON public.billing_checkout_sessions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
