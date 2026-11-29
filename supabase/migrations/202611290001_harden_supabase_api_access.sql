-- Harden the Supabase-exposed API surface.
-- The RTOIQ server connects with DATABASE_URL as the table owner (postgres), so
-- it keeps full access. The public Supabase REST API (anon / authenticated keys)
-- is never used by the app, so it gets no access to tables or functions.

-- 1. Pin search_path on every function (Supabase lint 0011).
ALTER FUNCTION public.set_updated_at() SET search_path = public, pg_temp;
ALTER FUNCTION public.current_app_tenant_id() SET search_path = public, pg_temp;
ALTER FUNCTION public.current_app_user_id() SET search_path = public, pg_temp;
ALTER FUNCTION public.is_tenant_authorized(uuid) SET search_path = public, pg_temp;
ALTER FUNCTION public.consume_tenant_quota_atomic(uuid, text, text, integer, integer) SET search_path = public, pg_temp;
ALTER FUNCTION public.purge_expired_operational_records() SET search_path = public, pg_temp;
ALTER FUNCTION public.next_gst_document_sequence(text, text) SET search_path = public, pg_temp;
ALTER FUNCTION public.consume_rate_limit_bucket(text, bigint) SET search_path = public, pg_temp;

-- 2. Functions: only the server role may execute them (lints 0028 / 0029).
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;

-- 3. Tables / sequences: no access through the Supabase REST API.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;
