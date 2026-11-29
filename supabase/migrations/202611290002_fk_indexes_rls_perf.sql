-- Performance fixes reported by the Supabase advisor.

-- 1. Cover every foreign key with an index (lint 0001), so joins and
--    ON DELETE checks on the parent tables do not scan the child table.
CREATE INDEX IF NOT EXISTS idx_fk_audit_logs_actor_user_id_fkey ON public.audit_logs (actor_user_id);
CREATE INDEX IF NOT EXISTS idx_fk_backups_created_by_fkey ON public.backups (created_by);
CREATE INDEX IF NOT EXISTS idx_fk_fk_backup_workspace ON public.backups (tenant_id, workspace_id);
CREATE INDEX IF NOT EXISTS idx_fk_billing_checkout_sessions_plan_id_fkey ON public.billing_checkout_sessions (plan_id);
CREATE INDEX IF NOT EXISTS idx_fk_fk_crp_customer ON public.customer_risk_profiles (tenant_id, customer_pk);
CREATE INDEX IF NOT EXISTS idx_fk_email_deliveries_sent_by_fkey ON public.email_deliveries (sent_by);
CREATE INDEX IF NOT EXISTS idx_fk_invoices_plan_id_fkey ON public.invoices (plan_id);
CREATE INDEX IF NOT EXISTS idx_fk_invoices_subscription_id_fkey ON public.invoices (subscription_id);
CREATE INDEX IF NOT EXISTS idx_fk_fk_order_customer ON public.orders (tenant_id, customer_pk);
CREATE INDEX IF NOT EXISTS idx_fk_fk_review_customer ON public.reviews (tenant_id, customer_pk);
CREATE INDEX IF NOT EXISTS idx_fk_reviews_reviewed_by_fkey ON public.reviews (reviewed_by);
CREATE INDEX IF NOT EXISTS idx_fk_stream_tickets_tenant_id_fkey ON public.stream_tickets (tenant_id);
CREATE INDEX IF NOT EXISTS idx_fk_stream_tickets_user_id_fkey ON public.stream_tickets (user_id);
CREATE INDEX IF NOT EXISTS idx_fk_subscription_entitlements_plan_id_fkey ON public.subscription_entitlements (plan_id);
CREATE INDEX IF NOT EXISTS idx_fk_subscriptions_plan_id_fkey ON public.subscriptions (plan_id);
CREATE INDEX IF NOT EXISTS idx_fk_subscriptions_scheduled_plan_id_fkey ON public.subscriptions (scheduled_plan_id);
CREATE INDEX IF NOT EXISTS idx_fk_fk_api_key_workspace ON public.tenant_api_keys (tenant_id, workspace_id);
CREATE INDEX IF NOT EXISTS idx_fk_tenant_api_keys_created_by_fkey ON public.tenant_api_keys (created_by);
CREATE INDEX IF NOT EXISTS idx_fk_tenant_invitations_invited_by_fkey ON public.tenant_invitations (invited_by);
CREATE INDEX IF NOT EXISTS idx_fk_tenant_members_invited_by_fkey ON public.tenant_members (invited_by);
CREATE INDEX IF NOT EXISTS idx_fk_fk_webhook_workspace ON public.webhook_events (tenant_id, workspace_id);
CREATE INDEX IF NOT EXISTS idx_fk_workspace_members_user_id_fkey ON public.workspace_members (user_id);

-- 2. Evaluate the session settings once per query, not once per row (lint 0003).
--    Same rule as before, only wrapped in (SELECT ...).
DROP POLICY IF EXISTS users_self_isolation ON public.users;
CREATE POLICY users_self_isolation ON public.users
  USING (
    id = (SELECT public.current_app_user_id())
    OR firebase_uid = COALESCE(NULLIF((SELECT current_setting('request.jwt.claim.sub', true)), ''), '')
  )
  WITH CHECK (
    id = (SELECT public.current_app_user_id())
    OR firebase_uid = COALESCE(NULLIF((SELECT current_setting('request.jwt.claim.sub', true)), ''), '')
  );
