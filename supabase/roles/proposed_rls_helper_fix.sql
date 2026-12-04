-- PROPOSAL ONLY - not a migration, not applied anywhere except throw-away scratch databases in CI.
-- Problem (reproduced on real PostgreSQL 16, see docs/audit/RTOIQ_DEPLOYMENT_READINESS.md): public.is_tenant_authorized()
-- is SECURITY INVOKER and reads tenant_members/users, whose own policies call it again. For any role that is subject to
-- RLS (e.g. rtoiq_app) this recurses ("stack depth limit exceeded"), so tenant-scoped reads error out, and in some
-- queries rows of another tenant were returned instead. Only owner/superuser roles (which skip RLS) hide the problem.
-- Minimal fix: run the helper as its owner so the membership lookup does not re-enter RLS.
ALTER FUNCTION public.is_tenant_authorized(uuid) SECURITY DEFINER;
ALTER FUNCTION public.is_tenant_authorized(uuid) SET search_path = public, pg_temp;
REVOKE ALL ON FUNCTION public.is_tenant_authorized(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_tenant_authorized(uuid) TO rtoiq_app;
-- NOTE: on Supabase the function owner is `postgres`, which has BYPASSRLS; confirm before adopting.
-- NOT solved by this file: code paths that run without a tenant context (login lookup by Firebase uid, signup insert,
-- cross-tenant workers/crons, API-key lookup, trial_claims/trial_events, rate-limit/stream tables). They need either
-- a separate system role/pool or explicit policies; see the audit doc.
