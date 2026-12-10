-- RTOIQ least-privilege runtime roles (NOT a migration; never auto-applied).
-- Apply manually, per environment, AFTER all migrations (202612050001 creates both roles NOLOGIN),
-- as the schema owner / migration role:
--   psql "$ADMIN_DATABASE_URL" -v ON_ERROR_STOP=1 \
--        -v app_password="$RTOIQ_APP_PASSWORD" -v system_password="$RTOIQ_SYSTEM_PASSWORD" \
--        -f supabase/roles/runtime_role.sql
-- Then (staging first) set DATABASE_URL to rtoiq_app and SYSTEM_DATABASE_URL to rtoiq_system.
-- Neither role owns any table, so every RLS policy applies to it; NOBYPASSRLS makes that explicit.
-- Never run against production without review and explicit approval.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rtoiq_app') THEN
    CREATE ROLE rtoiq_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rtoiq_system') THEN
    CREATE ROLE rtoiq_system NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
  END IF;
END $$;
ALTER ROLE rtoiq_app    LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT PASSWORD :'app_password';
ALTER ROLE rtoiq_system LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT PASSWORD :'system_password';
-- The two runtime roles must never be members of each other or of the owner.
REVOKE rtoiq_system FROM rtoiq_app;
REVOKE rtoiq_app FROM rtoiq_system;

GRANT USAGE ON SCHEMA public TO rtoiq_app, rtoiq_system;

-- ---------------- tenant runtime role: DML on tenant tables, nothing else ----------------
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM rtoiq_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO rtoiq_app;
-- System-only tables and operator-only KPI views: no access at all for the tenant role.
REVOKE ALL ON public.stream_tickets, public.rate_limit_buckets, public.invoice_sequences FROM rtoiq_app;
DO $$
DECLARE v TEXT;
BEGIN
  FOR v IN SELECT viewname FROM pg_views WHERE schemaname = 'public' AND viewname LIKE 'kpi\_%' LOOP
    EXECUTE format('REVOKE ALL ON public.%I FROM rtoiq_app, rtoiq_system', v);
  END LOOP;
END $$;
-- plans is a public catalogue: read only.
REVOKE INSERT, UPDATE, DELETE ON public.plans FROM rtoiq_app;
-- trial_claims / trial_events: insert + read own (policies), never rewrite history.
REVOKE UPDATE, DELETE ON public.trial_claims, public.trial_events FROM rtoiq_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO rtoiq_app;
GRANT EXECUTE ON FUNCTION
  public.current_app_tenant_id(), public.current_app_user_id(), public.current_app_firebase_uid(),
  public.is_tenant_authorized(uuid), public.is_user_visible(uuid, text),
  public.trial_claim_conflict(text[], uuid), public.next_gst_document_sequence(text, text),
  public.consume_tenant_quota_atomic(uuid, text, text, integer, integer)
TO rtoiq_app;

-- ---------------- system runtime role: only the cross-tenant tables it needs ----------------
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM rtoiq_system;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  public.users, public.tenants, public.tenant_members, public.tenant_invitations,
  public.tenant_api_keys, public.webhook_events, public.subscriptions,
  public.billing_checkout_sessions, public.stream_tickets, public.rate_limit_buckets,
  public.trial_claims, public.trial_events
TO rtoiq_system;
GRANT SELECT ON public.workspaces, public.plans TO rtoiq_system;
-- Payment webhook idempotency record (migration 202612100001): append and read only.
GRANT SELECT, INSERT ON public.payment_events TO rtoiq_system;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO rtoiq_system;
GRANT EXECUTE ON FUNCTION
  public.current_app_tenant_id(), public.current_app_user_id(), public.current_app_firebase_uid(),
  public.is_tenant_authorized(uuid), public.is_user_visible(uuid, text),
  public.consume_rate_limit_bucket(text, bigint)
TO rtoiq_system;

-- Tables created by future migrations get tenant-role DML only; the system role is granted explicitly.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO rtoiq_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO rtoiq_app;

-- Pin the search path so object resolution cannot be hijacked.
ALTER ROLE rtoiq_app    SET search_path = pg_catalog, public;
ALTER ROLE rtoiq_system SET search_path = pg_catalog, public;
