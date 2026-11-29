-- Migration 0002: Row-Level Security (RLS) Policies for Multi-Tenant Isolation
-- Enforces strict tenant isolation using app.current_tenant_id (set per transaction by backend)
-- as well as Supabase auth.uid() membership verification for direct client contexts.

CREATE OR REPLACE FUNCTION public.current_app_tenant_id()
RETURNS UUID
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(current_setting('app.current_tenant_id', true), '')::UUID;
$$;

CREATE OR REPLACE FUNCTION public.current_app_user_id()
RETURNS UUID
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(current_setting('app.current_user_id', true), '')::UUID;
$$;

-- Helper: true if caller session matches the tenant OR Supabase JWT uid is an active tenant member
CREATE OR REPLACE FUNCTION public.is_tenant_authorized(target_tenant_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
AS $$
  SELECT
    (public.current_app_tenant_id() IS NOT NULL AND public.current_app_tenant_id() = target_tenant_id)
    OR EXISTS (
      SELECT 1
      FROM public.tenant_members tm
      JOIN public.users u ON u.id = tm.user_id
      WHERE tm.tenant_id = target_tenant_id
        AND tm.status = 'ACTIVE'
        AND tm.deleted_at IS NULL
        AND u.deleted_at IS NULL
        AND (
          u.id = public.current_app_user_id()
          OR u.firebase_uid = COALESCE(NULLIF(current_setting('request.jwt.claim.sub', true), ''), '')
        )
    );
$$;

-- Enable & Force RLS across all tenant-scoped tables
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_risk_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.integrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscription_entitlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.usage_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.backups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.risk_index_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_api_keys ENABLE ROW LEVEL SECURITY;

-- Users policy: user may only view/edit own row
DROP POLICY IF EXISTS users_self_isolation ON public.users;
CREATE POLICY users_self_isolation ON public.users
  USING (
    id = public.current_app_user_id()
    OR firebase_uid = COALESCE(NULLIF(current_setting('request.jwt.claim.sub', true), ''), '')
  )
  WITH CHECK (
    id = public.current_app_user_id()
    OR firebase_uid = COALESCE(NULLIF(current_setting('request.jwt.claim.sub', true), ''), '')
  );

-- Tenants policy
DROP POLICY IF EXISTS tenants_member_isolation ON public.tenants;
CREATE POLICY tenants_member_isolation ON public.tenants
  USING (public.is_tenant_authorized(id))
  WITH CHECK (public.is_tenant_authorized(id));

-- Standard tenant_id isolation policies
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'tenant_members','tenant_invitations','workspaces','workspace_members',
    'customers','customer_risk_profiles','orders','reviews','notifications',
    'integrations','webhook_events','subscriptions','subscription_entitlements',
    'payment_events','invoices','usage_records','backups','audit_logs',
    'email_deliveries','risk_index_orders','tenant_api_keys'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I;', tbl || '_tenant_isolation', tbl);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I USING (public.is_tenant_authorized(tenant_id)) WITH CHECK (public.is_tenant_authorized(tenant_id));',
      tbl || '_tenant_isolation',
      tbl
    );
  END LOOP;
END;
$$;
