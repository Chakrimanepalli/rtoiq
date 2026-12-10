-- Payment webhooks are verified by signature and arrive before any tenant context exists. Some events
-- (replays, events for unknown subscriptions) carry no resolvable tenant, so the idempotency record
-- in payment_events must be written and read by the system runtime role, not the tenant role.
-- Found by scripts/dev/appWorkflowPgCheck.mts W43 on a scratch database: a replayed webhook with no
-- tenant failed the tenant RLS check (500) instead of returning duplicate=true.
-- Scope: SELECT + INSERT only. No UPDATE/DELETE, and RLS stays enabled for every other role.
DROP POLICY IF EXISTS payment_events_system_role_read ON public.payment_events;
DROP POLICY IF EXISTS payment_events_system_role_insert ON public.payment_events;
CREATE POLICY payment_events_system_role_read ON public.payment_events FOR SELECT TO rtoiq_system USING (true);
CREATE POLICY payment_events_system_role_insert ON public.payment_events FOR INSERT TO rtoiq_system WITH CHECK (true);
GRANT SELECT, INSERT ON public.payment_events TO rtoiq_system;
