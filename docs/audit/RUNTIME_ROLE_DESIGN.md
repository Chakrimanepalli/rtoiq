# Least-privilege PostgreSQL runtime role: design and real-PostgreSQL results

Branch `fix/staging-closure` (PR #4, draft). Everything below ran on throw-away PostgreSQL 16.16 databases inside GitHub Actions
(workflow `pg-verify`, e.g. run 47388074212). Nothing touched production. No role or policy was applied anywhere else.

## 1. The role (`supabase/roles/runtime_role.sql`, manual, not a migration)
`rtoiq_app`: LOGIN, NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOREPLICATION, **NOBYPASSRLS**, not the table owner, DML only
(SELECT/INSERT/UPDATE/DELETE), sequence usage, function execute, pinned `search_path`. Password is passed as a psql variable
(`-v app_password=...`), never stored in the repo. Verified in CI: `rolsuper=false rolbypassrls=false`; cannot run DDL, TRUNCATE
or `ALTER TABLE ... DISABLE ROW LEVEL SECURITY` (checks I06–I09 PASS).

## 2. Result: the app does NOT work under this role yet (FAIL)
`scripts/dev/pgRuntimeRoleCheck.mts` runs the real `PostgresSaasDataStore` first as the owner/superuser, then as `rtoiq_app`.
Owner: all functional checks PASS (19 of 19). As `rtoiq_app` with the CURRENT policies (run 47387463341 and later):

| Area | As rtoiq_app | Cause |
|---|---|---|
| Signup (users insert), login lookup, getUserById, export | FAIL | `users` policy needs `app.current_user_id`; these calls set no context |
| Tenant membership / list tenants / cross-tenant worker / billing cron / retention cron | FAIL `stack depth limit exceeded` | `is_tenant_authorized()` is SECURITY INVOKER and reads `tenant_members`/`users`, whose policies call it again: **infinite recursion** |
| Tenant-scoped reads/writes with a tenant context set (workspaces, integrations, webhook insert, backups, entitlements, audit) | PASS for some tables, FAIL (recursion) for others | recursion depends on the query plan |
| Trial start | FAIL `new row violates row-level security policy for table "trial_claims"` | tables with RLS and no policy are unreachable to a non-owner |

Isolation probes as `rtoiq_app` (A's tenant context vs tenant B's rows), CURRENT policies: integrations/subscriptions/delete → recursion error;
**`backups` rows of tenant B were readable and updatable from A's context, and visible with no context at all**; webhook_events and audit_logs isolated.

Experiment (`supabase/roles/proposed_rls_helper_fix.sql`, scratch DB only): making `is_tenant_authorized()` SECURITY DEFINER removes the recursion.
Re-run: integrations, subscriptions, INSERT-for-other-tenant and DELETE probes now PASS; workspaces/integrations/entitlements/billing cron/retention cron/audit PASS.
Still failing: signup/login/membership/export (no context), cross-tenant webhook claim, trial start, and **the `backups` probes (I01, I02, I04) still show cross-tenant visibility in CI**.
A local psql reproduction of the same policies isolated `backups` correctly, so the CI discrepancy is **unexplained**. Do not treat DB-level isolation as verified.

## 3. What this means
- Today the runtime role is effectively the owner/superuser. RLS is not a working second layer. App-level `tenantId` scoping is the only guard; all 168 unit tests exercise it on the in-memory store only.
- Switching `DATABASE_URL` to `rtoiq_app` now would break signup, login and the trial flow. **Do not do it.**

## 4. Recommended design (needs code + migration work, then re-run this check)
1. Make the policy helper non-recursive (SECURITY DEFINER with pinned search_path, owner with BYPASSRLS as on Supabase).
2. Split access: a tenant-scoped pool/role (`rtoiq_app`, always inside `withTenantTx`) and a narrowly granted system role/pool for the paths with no tenant (login by Firebase uid, signup, API-key lookup, webhook worker, billing/retention crons, trial_claims/trial_events, rate-limit tables). Alternative: `withSystemTx` setting a GUC plus policies, weaker because it shares the app's trust boundary.
3. Find why `backups` showed cross-tenant visibility in CI (check each table's effective policies and test every table, not a sample of five).
4. Re-run `pgRuntimeRoleCheck.mts` until the rtoiq_app column is all PASS, then adopt in staging first.

## 5. Commands (scratch databases only)
```
psql -v app_password="$PW" -d rto_ci -f supabase/roles/runtime_role.sql
ADMIN_URL=postgres://postgres@127.0.0.1:5432/rto_ci APP_URL=postgres://rtoiq_app:$PW@127.0.0.1:5432/rto_ci \
  node --experimental-strip-types scripts/dev/pgRuntimeRoleCheck.mts
```
Limitations: tiny data; one Postgres minor version; Supabase-specific roles/extensions simulated by three empty roles; `trial_*` and rate-limit tables not exhaustively probed.
