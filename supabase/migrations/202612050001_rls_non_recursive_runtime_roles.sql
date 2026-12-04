-- Non-recursive RLS and least-privilege runtime roles.
--
-- Fixes (verified on PostgreSQL 16, see docs/audit/DATABASE_SECURITY_RUNBOOK.md):
--  1. is_tenant_authorized() was SECURITY INVOKER and read tenant_members/users, whose own policies
--     called it again -> "stack depth limit exceeded" for every non-owner role.
--     It is now SECURITY DEFINER (runs as the schema owner, which is not subject to RLS on its own
--     tables) with a pinned search_path, so policy evaluation never re-enters a policy.
--  2. When a tenant context is set, ONLY that tenant is visible (previously a user context could
--     widen a tenant-scoped transaction to every tenant the user belongs to).
--  3. The unauthenticated Supabase JWT branch (request.jwt.claim.sub) is removed: the Supabase REST
--     roles have no grants (202611290001) and only the server sets context.
--  4. users: self rows (by app.current_user_id or app.current_firebase_uid) plus co-members of the
--     current tenant are readable; only self rows are writable.
--  5. Tables that had RLS with no policy (unreachable for any non-owner) get explicit policies.
--  6. KPI views become security_invoker so they cannot be used to read across tenants.
--  7. Two NOLOGIN roles are created if missing. Passwords/LOGIN are set per environment by
--     supabase/roles/runtime_role.sql, never here:
--       rtoiq_app    tenant runtime role: NOBYPASSRLS, sees only the tenant/user in its transaction context.
--       rtoiq_system system runtime role: NOBYPASSRLS, explicit role-scoped policies on the few
--                    cross-tenant tables background jobs and pre-tenant auth lookups need.
--     The migration role is the schema owner (postgres on Supabase) and is never used by the app
--     once DATABASE_URL points at rtoiq_app.
--
-- Additive and idempotent. Does not disable RLS anywhere. Does not change who the app connects as.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rtoiq_app') THEN
    CREATE ROLE rtoiq_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rtoiq_system') THEN
    CREATE ROLE rtoiq_system NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------
-- Context helpers (set with set_config(..., true) = transaction-scoped, by the server only)
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.current_app_firebase_uid()
RETURNS TEXT
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT NULLIF(current_setting('app.current_firebase_uid', true), '');
$$;

CREATE OR REPLACE FUNCTION public.is_tenant_authorized(target_tenant_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN target_tenant_id IS NULL THEN FALSE
    WHEN public.current_app_tenant_id() IS NOT NULL THEN public.current_app_tenant_id() = target_tenant_id
    WHEN public.current_app_user_id() IS NOT NULL THEN EXISTS (
      SELECT 1
      FROM public.tenant_members tm
      JOIN public.users u ON u.id = tm.user_id
      WHERE tm.tenant_id = target_tenant_id
        AND tm.user_id = public.current_app_user_id()
        AND tm.status = 'ACTIVE'
        AND tm.deleted_at IS NULL
        AND u.deleted_at IS NULL
    )
    ELSE FALSE
  END;
$$;

-- True when the user row may be READ in the current context: self, or a member of the current tenant.
CREATE OR REPLACE FUNCTION public.is_user_visible(target_user_id UUID, target_firebase_uid TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    (public.current_app_user_id() IS NOT NULL AND target_user_id = public.current_app_user_id())
    OR (public.current_app_firebase_uid() IS NOT NULL AND target_firebase_uid = public.current_app_firebase_uid())
    OR (public.current_app_tenant_id() IS NOT NULL AND EXISTS (
          SELECT 1 FROM public.tenant_members tm
          WHERE tm.user_id = target_user_id AND tm.tenant_id = public.current_app_tenant_id()
        ));
$$;

-- Trial-claim conflict probe: answers only "does another tenant hold any of these keys?" for the
-- tenant in the current context, so the tenant role never reads other tenants' claim rows.
CREATE OR REPLACE FUNCTION public.trial_claim_conflict(p_keys TEXT[], p_tenant_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF public.current_app_tenant_id() IS DISTINCT FROM p_tenant_id THEN
    RAISE EXCEPTION 'trial_claim_conflict: tenant context mismatch' USING ERRCODE = '42501';
  END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.trial_claims
    WHERE claim_key = ANY(p_keys) AND tenant_id <> p_tenant_id
  );
END;
$$;

-- Global GST counter: no tenant column, so it runs as owner instead of needing a table policy.
ALTER FUNCTION public.next_gst_document_sequence(text, text) SECURITY DEFINER;

REVOKE EXECUTE ON FUNCTION public.current_app_firebase_uid() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.is_tenant_authorized(uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.is_user_visible(uuid, text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.trial_claim_conflict(text[], uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.next_gst_document_sequence(text, text) FROM PUBLIC;
DO $$
DECLARE r TEXT;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE EXECUTE ON FUNCTION public.current_app_firebase_uid() FROM %I', r);
      EXECUTE format('REVOKE EXECUTE ON FUNCTION public.is_user_visible(uuid, text) FROM %I', r);
      EXECUTE format('REVOKE EXECUTE ON FUNCTION public.trial_claim_conflict(text[], uuid) FROM %I', r);
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------------------------
-- users
-- ---------------------------------------------------------------------------------------------
DROP POLICY IF EXISTS users_self_isolation ON public.users;
DROP POLICY IF EXISTS users_select ON public.users;
DROP POLICY IF EXISTS users_insert ON public.users;
DROP POLICY IF EXISTS users_update ON public.users;
DROP POLICY IF EXISTS users_delete ON public.users;
CREATE POLICY users_select ON public.users FOR SELECT
  USING (public.is_user_visible(id, firebase_uid));
CREATE POLICY users_insert ON public.users FOR INSERT
  WITH CHECK (firebase_uid = public.current_app_firebase_uid() OR id = public.current_app_user_id());
CREATE POLICY users_update ON public.users FOR UPDATE
  USING (id = public.current_app_user_id() OR firebase_uid = public.current_app_firebase_uid())
  WITH CHECK (id = public.current_app_user_id() OR firebase_uid = public.current_app_firebase_uid());
CREATE POLICY users_delete ON public.users FOR DELETE
  USING (id = public.current_app_user_id());

-- ---------------------------------------------------------------------------------------------
-- Tables that previously had RLS enabled and no policy
-- ---------------------------------------------------------------------------------------------
DROP POLICY IF EXISTS billing_checkout_sessions_tenant_isolation ON public.billing_checkout_sessions;
CREATE POLICY billing_checkout_sessions_tenant_isolation ON public.billing_checkout_sessions
  USING (public.is_tenant_authorized(tenant_id)) WITH CHECK (public.is_tenant_authorized(tenant_id));

-- trial_claims: a tenant may insert/see only its own claims; cross-tenant checks go through
-- trial_claim_conflict(). No UPDATE/DELETE for the tenant role.
DROP POLICY IF EXISTS trial_claims_tenant_select ON public.trial_claims;
DROP POLICY IF EXISTS trial_claims_tenant_insert ON public.trial_claims;
CREATE POLICY trial_claims_tenant_select ON public.trial_claims FOR SELECT
  USING (tenant_id = public.current_app_tenant_id());
CREATE POLICY trial_claims_tenant_insert ON public.trial_claims FOR INSERT
  WITH CHECK (tenant_id = public.current_app_tenant_id());

-- trial_events: write-once cohort record for the tenant in context.
DROP POLICY IF EXISTS trial_events_tenant_insert ON public.trial_events;
DROP POLICY IF EXISTS trial_events_tenant_select ON public.trial_events;
CREATE POLICY trial_events_tenant_insert ON public.trial_events FOR INSERT
  WITH CHECK (tenant_id = public.current_app_tenant_id());
CREATE POLICY trial_events_tenant_select ON public.trial_events FOR SELECT
  USING (tenant_id = public.current_app_tenant_id());

-- stream_tickets, rate_limit_buckets, invoice_sequences: system role / SECURITY DEFINER only.

-- ---------------------------------------------------------------------------------------------
-- System role: explicit, role-scoped policies on the cross-tenant tables it needs. Nothing else.
-- ---------------------------------------------------------------------------------------------
DO $$
DECLARE tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'users','tenants','tenant_members','tenant_invitations','tenant_api_keys','webhook_events',
    'subscriptions','billing_checkout_sessions','stream_tickets','rate_limit_buckets',
    'trial_claims','trial_events'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_system_role', tbl);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO rtoiq_system USING (true) WITH CHECK (true)',
                   tbl || '_system_role', tbl);
  END LOOP;
END $$;

-- API-key authentication resolves the key's workspace before any tenant context exists: read-only.
DROP POLICY IF EXISTS workspaces_system_role_read ON public.workspaces;
CREATE POLICY workspaces_system_role_read ON public.workspaces FOR SELECT TO rtoiq_system USING (true);

-- ---------------------------------------------------------------------------------------------
-- KPI views: evaluate RLS as the caller, never as the view owner.
-- ---------------------------------------------------------------------------------------------
DO $$
DECLARE v TEXT;
BEGIN
  FOR v IN SELECT viewname FROM pg_views WHERE schemaname = 'public' AND viewname LIKE 'kpi\_%' LOOP
    EXECUTE format('ALTER VIEW public.%I SET (security_invoker = true)', v);
  END LOOP;
END $$;
