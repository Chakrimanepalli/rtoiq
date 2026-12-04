# Tenant Isolation Audit (read-only)

Date: 4 December 2026. Source: `main` at `4d6af73`. Method: static reading of `supabase/migrations/*.sql`, `server/storePg.ts` and `server/app.ts`. **No database was connected and no query was run.** Every statement about live behaviour below is an inference from the code and is marked as such. Nothing was fixed.

Remediation of RLS recursion and backups access is **in progress in a separate work stream** ("Make RTOIQ staging-ready and secure", its own branch and `docs/audit/`). This report describes `main` only and will be out of date once that work merges.

**Production SaaS status: NO-GO.** No tenant isolation test has run under a non-owner runtime role.

## 1. Runtime database role

| Item | Finding | Evidence level |
|---|---|---|
| Runtime role | Whatever user is in `DATABASE_URL`. The repo does not create a dedicated app role, and no `SET ROLE` is issued. On Supabase the default connection user is `postgres` (or `postgres.<ref>` via the pooler), which owns the tables created by migrations. | Code: no `CREATE ROLE` / `SET ROLE` anywhere. Actual value of `DATABASE_URL` not read. |
| Role privileges | Not determinable from the repo. | Needs `SELECT rolname, rolsuper, rolbypassrls FROM pg_roles` on the target DB. |
| BYPASSRLS | Not determinable. Supabase's `postgres` role has historically had `BYPASSRLS`; must be checked. | Needs DB check. |
| Table ownership | Tables are created by whoever runs migrations; no `OWNER TO` statements. | Code. |
| FORCE ROW LEVEL SECURITY | **Absent.** The comment in `202611200002_rls_policies.sql` says "Enable & Force" but only `ENABLE` is issued. A table owner therefore bypasses every policy. | Code. |

**Inference:** if the app connects as the table owner, RLS is not applied at all and isolation depends only on the `WHERE tenant_id = $1` clauses in application SQL.

## 2. RLS status by table (from migrations)

RLS **enabled**, policy `<table>_tenant_isolation` using `is_tenant_authorized(tenant_id)` for USING and WITH CHECK:
tenant_members, tenant_invitations, workspaces, workspace_members, customers, customer_risk_profiles, orders, reviews, notifications, integrations, webhook_events, subscriptions, subscription_entitlements, payment_events, invoices, usage_records, backups, audit_logs, email_deliveries, risk_index_orders, tenant_api_keys.

Special cases:
- `users`: policy `users_self_isolation` (row id = `app.current_user_id`, or `firebase_uid` = JWT `sub`). Rewritten in `202611290002` with `(SELECT …)` wrappers; same rule.
- `tenants`: policy `tenants_member_isolation` using `is_tenant_authorized(id)`.
- `plans`: RLS enabled, `plans_public_read` FOR SELECT USING (true); writes revoked from anon/authenticated.
- `billing_checkout_sessions`, `invoice_sequences`, `rate_limit_buckets`, `stream_tickets`, `trial_claims`: RLS enabled with **no policy** (deny-all for any non-owner, non-BYPASSRLS role).
- KPI views (`202612040002`): plain views, so they run with the view owner's rights and bypass RLS on base tables; access revoked from anon and authenticated.
- `202611290001_harden_supabase_api_access.sql` revokes all table, sequence and function privileges from `PUBLIC`, `anon`, `authenticated`.

## 3. Policy helper and recursion

`public.is_tenant_authorized(target_tenant_id)` is `LANGUAGE sql STABLE`, **SECURITY INVOKER** (no `SECURITY DEFINER`), `search_path = public, pg_temp` (pinned in `202611290001`). It returns true when `app.current_tenant_id` equals the target, **or** when an `EXISTS` sub-query over `public.tenant_members JOIN public.users` finds an active membership for `app.current_user_id` or the JWT `sub`.

**Recursion (static evidence, likely):** the policy on `tenant_members` calls `is_tenant_authorized`, which reads `tenant_members` again as the invoker, which re-applies the same policy. For a role that is subject to RLS this is the classic pattern that produces `infinite recursion detected in policy for relation "tenant_members"` or stack-depth errors. Whether `OR` short-circuits when `app.current_tenant_id` matches is not guaranteed by PostgreSQL. **Not reproduced**; needs a run under a non-owner role. Owner or BYPASSRLS connections never hit it, which would explain why it has not surfaced.

## 4. SECURITY DEFINER functions and owners

| Function | Security | search_path | Owner |
|---|---|---|---|
| `consume_rate_limit_bucket(text, bigint)` | DEFINER | pinned `public, pg_temp` | Migration runner (not set explicitly) |
| `set_updated_at`, `current_app_tenant_id`, `current_app_user_id`, `is_tenant_authorized`, `consume_tenant_quota_atomic`, `purge_expired_operational_records`, `next_gst_document_sequence` | INVOKER | pinned | Migration runner |

EXECUTE on all public functions is revoked from `PUBLIC`, `anon`, `authenticated`, so a separate runtime role would need explicit `GRANT EXECUTE`. None exists in the repo.

## 5. Backups table access

- API: `/api/backups`, `/api/backups/:id`, restore and delete all run through `requireAuth` + `resolveTenantContext`, and every SQL statement in `storePg.ts` filters `WHERE tenant_id = $1` inside `withTenantTx`. **Application-level scoping looks correct in the code read.**
- Database: the `backups_tenant_isolation` policy relies on the same `is_tenant_authorized` helper, so it inherits the issues in §1 and §3. If the runtime role is the owner, the policy is not applied.
- The previously reported cross-tenant backups exposure was **not reproduced** here (no DB). It should be tested with the matrix in §8.

## 6. Signup, login and trial under a restricted role

Static reading of `storePg.ts` shows about 30 `this.pool.query(...)` calls that run **outside** `withTenantTx`, i.e. with no `app.current_user_id` / `app.current_tenant_id` set. Examples:
- Signup: `INSERT INTO public.users …` (line ~264). The `users_self_isolation` WITH CHECK needs `id = app.current_user_id` or `firebase_uid = JWT sub`; neither is set. **Inferred: fails under a non-owner role.**
- Login / tenant resolution: `listUserTenants` and `getTenantMembership` (lines ~583, ~599) read `tenant_members`/`tenants` with no context. **Inferred: return no rows (or hit recursion) under a non-owner role.**
- Trial: `trial_claims` has RLS with no policy and no grants. **Inferred: inaccessible to any non-owner role.** Same for `invoice_sequences` used by `next_gst_document_sequence` (INVOKER).

This matches the historical report that signup, login and trial fail under a restricted runtime role. It also means the app, as written, only works when connected as an owner/BYPASSRLS role, where RLS gives no protection.

## 7. API tenant scoping

`server/tenantAuthz.ts` resolves the tenant from the authenticated Firebase user and membership, and routes use `resolveTenantContext`. Writes in `storePg.ts` pass `tenantId` both as a `WHERE` filter and into `set_config`. RBAC tests (`security.auth-rbac.test.ts`) passed, but **only against the in-memory store**.

## 8. Proposed two-tenant test matrix

Run against a disposable local or branch database (never production), connected as a dedicated non-owner role without BYPASSRLS, with FORCE RLS on. Seed Tenant A and Tenant B, each with one user, order, customer, backup, invoice.

| # | Test | Expected | Status |
|---|---|---|---|
| 1 | A (context = A) SELECT from each tenant table | Only A rows | NOT RUN |
| 2 | A INSERT row with `tenant_id = B` | Rejected by WITH CHECK | NOT RUN |
| 3 | A UPDATE B row | 0 rows affected | NOT RUN |
| 4 | A DELETE B row | 0 rows affected | NOT RUN |
| 5 | No tenant or user context set, SELECT each table | 0 rows, no error | NOT RUN |
| 6 | Pooling: tx 1 sets A, commits; tx 2 on same connection sets nothing | 0 rows (set_config is transaction-local) | NOT RUN |
| 7 | A lists, reads, restores, deletes B's backup by id (API and SQL) | 404 / 0 rows | NOT RUN |
| 8 | Signup as non-owner role | User row created | NOT RUN (inferred fail) |
| 9 | Login / tenant list as non-owner role | Own tenants listed | NOT RUN (inferred fail) |
| 10 | Trial start as non-owner role | Trial created, claim recorded | NOT RUN (inferred fail) |
| 11 | `tenant_members` SELECT under RLS | No recursion error | NOT RUN (inferred fail) |

Security is not fixed until every row passes under the non-owner role.

## 9. Relevance to the audit service

The manual RTO Leakage Audit does **not** use this database, the hosted app or Firebase. Merchant files stay on the analyst's computer. These blockers do not block the audit service; they block selling the hosted SaaS.
