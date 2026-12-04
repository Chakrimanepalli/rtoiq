-- Migration: close the remaining public-schema tables that had no Row-Level Security.
--
-- Tables billing_checkout_sessions, invoice_sequences, rate_limit_buckets and
-- stream_tickets are only ever touched by the backend (server/storePg.ts) using the
-- database owner role (e.g. Supabase `postgres`, which bypasses RLS). They must never be
-- reachable through Supabase's public REST/GraphQL API with the anon or authenticated keys.
--
-- ENABLE ROW LEVEL SECURITY with no policy = deny-all for every non-owner role.
-- The REVOKE is a second layer so access stays closed even if RLS is switched off by mistake.
-- Safe to re-run.

ALTER TABLE public.billing_checkout_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoice_sequences         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rate_limit_buckets        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stream_tickets            ENABLE ROW LEVEL SECURITY;

-- The plan catalogue is public pricing data: readable by everyone, writable by nobody
-- except the owner role (migrations / backend).
ALTER TABLE public.plans ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS plans_public_read ON public.plans;
CREATE POLICY plans_public_read ON public.plans FOR SELECT USING (true);

DO $$
DECLARE
  r text;
  t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY[
        'billing_checkout_sessions', 'invoice_sequences', 'rate_limit_buckets', 'stream_tickets'
      ] LOOP
        EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I', t, r);
      END LOOP;
      EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.plans FROM %I', r);
    END IF;
  END LOOP;
END $$;
