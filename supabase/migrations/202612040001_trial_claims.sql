-- Migration: abuse-prevention ledger for the 14-day free trial (additive, safe to re-run).
--
-- One row per pseudonymised identity key (HMAC of tenant id, owner account, GSTIN or store host).
-- A key can be held by only one tenant, so a second organisation re-using the same GSTIN,
-- store domain or owner account cannot start another trial.
-- No foreign key on purpose: the row must survive tenant deletion, otherwise deleting an
-- account and re-registering would grant a fresh trial. Values are one-way hashes, not personal data.
-- Backend-only: RLS on with no policy, and no access for Supabase's public roles.

CREATE TABLE IF NOT EXISTS public.trial_claims (
  claim_key  TEXT PRIMARY KEY,
  tenant_id  UUID NOT NULL,
  claimed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_trial_claims_tenant ON public.trial_claims (tenant_id);

ALTER TABLE public.trial_claims ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON TABLE public.trial_claims FROM %I', r);
    END IF;
  END LOOP;
END $$;
