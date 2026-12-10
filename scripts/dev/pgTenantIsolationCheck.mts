// Exhaustive database-level tenant isolation check for the least-privilege runtime roles.
// SCRATCH / STAGING DATABASES ONLY. Seeds two synthetic tenants as the owner, then probes EVERY
// public table that has a tenant_id column as rtoiq_app (tenant role) and rtoiq_system (system role).
//   ADMIN_URL=postgres://owner@.../db APP_URL=postgres://rtoiq_app:..@.../db SYS_URL=postgres://rtoiq_system:..@.../db \
//   node --experimental-strip-types scripts/dev/pgTenantIsolationCheck.mts
// Prints one PASS/FAIL line per check and exits 1 on any FAIL. No check is skipped silently: a table
// without seed rows is reported as FAIL (so the test cannot pass vacuously).
import crypto from 'node:crypto';
import pg from 'pg';

const { ADMIN_URL, APP_URL, SYS_URL } = process.env;
if (!ADMIN_URL || !APP_URL || !SYS_URL) throw new Error('ADMIN_URL, APP_URL and SYS_URL are required');
const admin = new pg.Pool({ connectionString: ADMIN_URL, max: 2 });
const app = new pg.Pool({ connectionString: APP_URL, max: 10 });
const sys = new pg.Pool({ connectionString: SYS_URL, max: 2 });

const results: Array<{ id: string; ok: boolean; note: string }> = [];
const check = (id: string, ok: boolean, note = '') => results.push({ id, ok, note });
const tag = crypto.randomBytes(3).toString('hex');
const uuid = () => crypto.randomUUID();

type Ctx = { tenant?: string | null; user?: string | null; firebaseUid?: string | null };
async function inTx<T>(pool: pg.Pool, ctx: Ctx, fn: (c: pg.PoolClient) => Promise<T>, commit = false): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    if (ctx.tenant) await c.query(`SELECT set_config('app.current_tenant_id',$1,true)`, [ctx.tenant]);
    if (ctx.user) await c.query(`SELECT set_config('app.current_user_id',$1,true)`, [ctx.user]);
    if (ctx.firebaseUid) await c.query(`SELECT set_config('app.current_firebase_uid',$1,true)`, [ctx.firebaseUid]);
    const out = await fn(c);
    await c.query(commit ? 'COMMIT' : 'ROLLBACK');
    return out;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}
const errOf = async (p: Promise<unknown>) => { try { await p; return ''; } catch (e: any) { return String(e.message); } };

// ------------------------------------------------------------------ seed (owner)
async function seedTenant(label: string) {
  const u = uuid(), t = uuid(), w = uuid(), cust = uuid();
  const q = (sql: string, p: unknown[]) => admin.query(sql, p);
  await q(`INSERT INTO users (id, firebase_uid, email, display_name) VALUES ($1,$2,$3,$4)`, [u, `iso-${tag}-${label}`, `${label}-${tag}@example.test`, label]);
  await q(`INSERT INTO tenants (id, name, slug, owner_user_id) VALUES ($1,$2,$3,$4)`, [t, `T${label}`, `iso-${tag}-${label.toLowerCase()}`, u]);
  await q(`INSERT INTO tenant_members (tenant_id, user_id, role, status) VALUES ($1,$2,'OWNER','ACTIVE')`, [t, u]);
  await q(`INSERT INTO workspaces (id, tenant_id, name, slug) VALUES ($1,$2,'W','w')`, [w, t]);
  await q(`INSERT INTO workspace_members (tenant_id, workspace_id, user_id) VALUES ($1,$2,$3)`, [t, w, u]);
  await q(`INSERT INTO customers (id, tenant_id, workspace_id, external_customer_id) VALUES ($1,$2,$3,'c1')`, [cust, t, w]);
  await q(`INSERT INTO customer_risk_profiles (tenant_id, workspace_id, customer_pk, external_customer_id) VALUES ($1,$2,$3,'c1')`, [t, w, cust]);
  await q(`INSERT INTO orders (tenant_id, workspace_id, external_order_id, order_date) VALUES ($1,$2,'o1',CURRENT_DATE)`, [t, w]);
  await q(`INSERT INTO risk_index_orders (tenant_id, workspace_id, external_order_id) VALUES ($1,$2,'o1')`, [t, w]);
  await q(`INSERT INTO reviews (tenant_id, workspace_id, external_customer_id, decision) VALUES ($1,$2,'c1','approved')`, [t, w]);
  await q(`INSERT INTO notifications (tenant_id, workspace_id, title, message, severity, category) VALUES ($1,$2,'t','m','info','system')`, [t, w]);
  await q(`INSERT INTO integrations (tenant_id, workspace_id, provider, status, store_host) VALUES ($1,$2,'shopify','ACTIVE',$3)`, [t, w, `${label}-${tag}.example.test`]).catch(async () => {
    await q(`INSERT INTO integrations (tenant_id, workspace_id, provider) VALUES ($1,$2,'shopify')`, [t, w]);
  });
  await q(`INSERT INTO webhook_events (tenant_id, workspace_id, source, topic, external_event_id, payload_sha256) VALUES ($1,$2,'shopify','orders/create',$3,'x')`, [t, w, `ev-${tag}-${label}`]);
  await q(`INSERT INTO subscriptions (tenant_id, plan_id, billing_cycle, status) VALUES ($1,'FREE','MONTHLY','ACTIVE')`, [t]);
  await q(`INSERT INTO subscription_entitlements (tenant_id, plan_id) VALUES ($1,'FREE')`, [t]);
  await q(`INSERT INTO payment_events (tenant_id, provider_event_id, event_type) VALUES ($1,$2,'payment.failed')`, [t, `pe-${tag}-${label}`]);
  await q(`INSERT INTO invoices (tenant_id, invoice_number, plan_id, amount_minor) VALUES ($1,$2,'PRO',100)`, [t, `INV-${tag}-${label}`]);
  await q(`INSERT INTO usage_records (tenant_id, period_month) VALUES ($1,'2026-12')`, [t]);
  await q(`INSERT INTO backups (tenant_id, workspace_id, backup_type, store_name) VALUES ($1,$2,'manual',$3)`, [t, w, `store-${label}`]);
  await q(`INSERT INTO audit_logs (tenant_id, actor_label, actor_role, action, resource_type, resource_id, detail, ip_hash, request_id) VALUES ($1,'t','OWNER','x','y','z','','','r')`, [t]);
  await q(`INSERT INTO email_deliveries (tenant_id, subject) VALUES ($1,'s')`, [t]);
  await q(`INSERT INTO tenant_api_keys (tenant_id, workspace_id, name, key_prefix, key_hash) VALUES ($1,$2,'k','rk',$3)`, [t, w, `kh-${tag}-${label}`]);
  await q(`INSERT INTO tenant_invitations (tenant_id, email, role, token_hash, invited_by, expires_at) VALUES ($1,'x@example.test','VIEWER',$2,$3,NOW()+interval '1 day')`, [t, `ih-${tag}-${label}`, u]);
  await q(`INSERT INTO billing_checkout_sessions (tenant_id, plan_id, billing_cycle, currency, mode, kind, amount_minor, net_amount_minor) VALUES ($1,'PRO','MONTHLY','INR','sandbox','subscription',100,100)`, [t]);
  await q(`INSERT INTO stream_tickets (ticket_hash, user_id, tenant_id, workspace_id, expires_at) VALUES ($1,$2,$3,$4,NOW()+interval '1 minute')`, [`st-${tag}-${label}`, u, t, w]);
  await q(`INSERT INTO trial_claims (claim_key, tenant_id) VALUES ($1,$2)`, [`ck-${tag}-${label}`, t]);
  await q(`INSERT INTO trial_events (tenant_id, event, plan_id, occurred_at, ends_at) VALUES ($1,'started','PRO',NOW(),NOW()+interval '14 days')`, [t]);
  return { u, t, w, fb: `iso-${tag}-${label}` };
}

const A = await seedTenant('A');
const B = await seedTenant('B');

const tables: string[] = (await admin.query(
  `SELECT c.table_name FROM information_schema.columns c JOIN pg_tables p ON p.tablename=c.table_name AND p.schemaname='public'
   WHERE c.table_schema='public' AND c.column_name='tenant_id' ORDER BY 1`)).rows.map((r) => r.table_name);
const SYSTEM_ONLY = new Set(['stream_tickets']); // tenant role has no grant at all
const hasId = new Set((await admin.query(`SELECT table_name FROM information_schema.columns WHERE table_schema='public' AND column_name='id' AND data_type='uuid'`)).rows.map((r) => r.table_name));

// ------------------------------------------------------------------ RLS status of every table
const rls = (await admin.query(`SELECT c.relname, c.relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r'`)).rows;
const off = rls.filter((r) => !r.relrowsecurity).map((r) => r.relname);
check('S00 RLS enabled on every public table', off.length === 0, off.length ? `RLS OFF: ${off.join(',')}` : `${rls.length} tables`);
const roles = (await admin.query(`SELECT rolname, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb FROM pg_roles WHERE rolname IN ('rtoiq_app','rtoiq_system')`)).rows;
check('S01 runtime roles are not superuser / bypassrls / createrole / createdb', roles.length === 2 && roles.every((r) => !r.rolsuper && !r.rolbypassrls && !r.rolcreaterole && !r.rolcreatedb), JSON.stringify(roles));
const owners = (await admin.query(`SELECT DISTINCT pg_get_userbyid(relowner) o FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','v')`)).rows.map((r) => r.o);
check('S02 runtime roles own no table or view', !owners.includes('rtoiq_app') && !owners.includes('rtoiq_system'), `owners: ${owners.join(',')}`);

// ------------------------------------------------------------------ per-table probes, tenant role
for (const t of tables) {
  const seededB = Number((await admin.query(`SELECT count(*) n FROM public.${t} WHERE tenant_id=$1`, [B.t])).rows[0].n);
  if (seededB < 1) { check(`T ${t}: seeded`, false, 'no tenant B rows to probe'); continue; }
  if (SYSTEM_ONLY.has(t)) {
    const e = await errOf(inTx(app, { tenant: A.t }, (c) => c.query(`SELECT 1 FROM public.${t} LIMIT 1`)));
    check(`T ${t}: tenant role has no access (system-only table)`, /permission denied/.test(e), e.slice(0, 80));
    continue;
  }
  // SELECT
  const sel = await inTx(app, { tenant: A.t }, (c) => c.query(`SELECT count(*)::int n FROM public.${t} WHERE tenant_id=$1`, [B.t]));
  check(`T ${t}: SELECT of tenant B rows from A context = 0`, sel.rows[0].n === 0, `saw ${sel.rows[0].n} of ${seededB}`);
  const own = await inTx(app, { tenant: A.t }, (c) => c.query(`SELECT count(*)::int n FROM public.${t} WHERE tenant_id=$1`, [A.t]));
  check(`T ${t}: own rows visible in A context`, own.rows[0].n > 0, `saw ${own.rows[0].n}`);
  // missing context
  const none = await inTx(app, {}, (c) => c.query(`SELECT count(*)::int n FROM public.${t}`));
  check(`T ${t}: no context sees 0 rows`, none.rows[0].n === 0, `saw ${none.rows[0].n}`);
  // UPDATE / DELETE of B rows
  const canUpd = !/^(trial_claims|trial_events)$/.test(t);
  if (canUpd) {
    const upd = await inTx(app, { tenant: A.t }, (c) => c.query(`UPDATE public.${t} SET tenant_id=tenant_id WHERE tenant_id=$1`, [B.t]));
    check(`T ${t}: UPDATE of tenant B rows from A context affects 0`, upd.rowCount === 0, `updated ${upd.rowCount}`);
    const del = await inTx(app, { tenant: A.t }, (c) => c.query(`DELETE FROM public.${t} WHERE tenant_id=$1`, [B.t]));
    check(`T ${t}: DELETE of tenant B rows from A context affects 0`, del.rowCount === 0, `deleted ${del.rowCount}`);
    // forged tenant via UPDATE (move own row to B)
    const e = await errOf(inTx(app, { tenant: A.t }, (c) => c.query(`UPDATE public.${t} SET tenant_id=$2 WHERE tenant_id=$1`, [A.t, B.t])));
    check(`T ${t}: re-assigning own rows to tenant B is rejected`, /row-level security/.test(e), e.slice(0, 90) || 'succeeded');
  } else {
    const e = await errOf(inTx(app, { tenant: A.t }, (c) => c.query(`UPDATE public.${t} SET tenant_id=tenant_id WHERE tenant_id=$1`, [A.t])));
    check(`T ${t}: tenant role cannot UPDATE (append-only)`, /permission denied/.test(e), e.slice(0, 80) || 'allowed');
  }
  // forged INSERT for tenant B (copy of own row with tenant_id=B and a fresh id)
  const override = hasId.has(t) ? `jsonb_build_object('tenant_id',$2::text,'id',pg_catalog.gen_random_uuid()::text)` : `jsonb_build_object('tenant_id',$2::text)`;
  const extra = t === 'trial_claims' ? ` || jsonb_build_object('claim_key','forged-${tag}')` : '';
  const insSql = t === 'trial_events'
    ? `INSERT INTO public.trial_events (tenant_id, event, plan_id, occurred_at, ends_at) SELECT $2::uuid, event, plan_id, occurred_at, ends_at FROM public.trial_events WHERE tenant_id=$1 LIMIT 1`
    : `INSERT INTO public.${t} SELECT (jsonb_populate_record(NULL::public.${t}, to_jsonb(x) || ${override}${extra})).* FROM public.${t} x WHERE tenant_id=$1 LIMIT 1`;
  const ins = await errOf(inTx(app, { tenant: A.t }, (c) => c.query(insSql, [A.t, B.t])));
  check(`T ${t}: INSERT of a row for tenant B from A context is rejected by RLS`, /row-level security/.test(ins), ins.slice(0, 90) || 'succeeded');
}

// ------------------------------------------------------------------ users / identity context
const u1 = await inTx(app, { firebaseUid: A.fb }, (c) => c.query(`SELECT id FROM users`));
check('U01 firebase-uid context sees exactly its own user row', u1.rows.length === 1 && u1.rows[0].id === A.u, `rows ${u1.rows.length}`);
const u2 = await inTx(app, { user: A.u }, (c) => c.query(`SELECT count(*)::int n FROM users WHERE id=$1`, [B.u]));
check('U02 user context cannot read another tenant\'s user', u2.rows[0].n === 0, `saw ${u2.rows[0].n}`);
const u3 = await errOf(inTx(app, { firebaseUid: A.fb }, (c) => c.query(`INSERT INTO users (firebase_uid, email, display_name) VALUES ('forged-${tag}','f@example.test','F')`)));
check('U03 signup insert with a firebase uid other than the verified one is rejected', /row-level security/.test(u3), u3.slice(0, 80) || 'succeeded');
const u4 = await inTx(app, { user: A.u }, (c) => c.query(`UPDATE users SET display_name='x' WHERE id=$1`, [B.u]));
check('U04 user context cannot update another user', u4.rowCount === 0, `updated ${u4.rowCount}`);
const u5 = await inTx(app, { tenant: A.t }, (c) => c.query(`SELECT count(*)::int n FROM users WHERE id IN ($1,$2)`, [A.u, B.u]));
check('U05 tenant context sees its own members only', u5.rows[0].n === 1, `saw ${u5.rows[0].n}`);
const u6 = await inTx(app, {}, (c) => c.query(`SELECT count(*)::int n FROM users`));
check('U06 no context sees 0 users', u6.rows[0].n === 0, `saw ${u6.rows[0].n}`);

// ------------------------------------------------------------------ forged / mismatched context
const f1 = await inTx(app, { tenant: A.t, user: B.u }, (c) => c.query(`SELECT count(*)::int n FROM backups WHERE tenant_id=$1`, [B.t]));
check('C01 tenant A context + user B context still cannot read tenant B (tenant context wins)', f1.rows[0].n === 0, `saw ${f1.rows[0].n}`);
const f2 = await inTx(app, { tenant: uuid() }, (c) => c.query(`SELECT count(*)::int n FROM backups`));
check('C02 random/forged tenant id sees 0 rows', f2.rows[0].n === 0, `saw ${f2.rows[0].n}`);
const f3 = await errOf(inTx(app, { tenant: 'not-a-uuid' }, (c) => c.query(`SELECT count(*) FROM backups`)));
check('C03 malformed tenant id fails closed (error, no rows)', /invalid input syntax/.test(f3), f3.slice(0, 60));
// context is transaction-local: the same pooled connection must not carry it to the next transaction
{
  const c = await app.connect();
  try {
    await c.query('BEGIN'); await c.query(`SELECT set_config('app.current_tenant_id',$1,true)`, [A.t]); await c.query('COMMIT');
    const r = await c.query(`SELECT count(*)::int n FROM backups`);
    check('C04 tenant context does not survive the transaction on a pooled connection', r.rows[0].n === 0, `saw ${r.rows[0].n}`);
  } finally { c.release(); }
}
const tc = await errOf(inTx(app, { tenant: A.t }, (c) => c.query(`SELECT public.trial_claim_conflict(ARRAY['x'], $1)`, [B.t])));
check('C05 trial_claim_conflict refuses a tenant other than the context tenant', /context mismatch/.test(tc), tc.slice(0, 60) || 'allowed');
const tc2 = await inTx(app, { tenant: A.t }, (c) => c.query(`SELECT public.trial_claim_conflict(ARRAY[$2], $1) v`, [A.t, `ck-${tag}-B`]));
check('C06 trial_claim_conflict reports another tenant\'s claim as a boolean only', tc2.rows[0].v === true);

// ------------------------------------------------------------------ membership / ownership change
const m1 = await inTx(app, { user: A.u }, (c) => c.query(`SELECT count(*)::int n FROM backups WHERE tenant_id=$1`, [A.t]));
await admin.query(`UPDATE tenant_members SET status='REVOKED', deleted_at=NOW() WHERE tenant_id=$1 AND user_id=$2`, [A.t, A.u]);
const m2 = await inTx(app, { user: A.u }, (c) => c.query(`SELECT count(*)::int n FROM backups WHERE tenant_id=$1`, [A.t]));
await admin.query(`UPDATE tenant_members SET status='ACTIVE', deleted_at=NULL WHERE tenant_id=$1 AND user_id=$2`, [A.t, A.u]);
check('M01 member sees tenant via user context; access disappears once membership is revoked', m1.rows[0].n > 0 && m2.rows[0].n === 0, `before ${m1.rows[0].n}, after ${m2.rows[0].n}`);
await admin.query(`UPDATE tenant_members SET user_id=$3 WHERE tenant_id=$1 AND user_id=$2`, [B.t, B.u, A.u]);
const m3 = await inTx(app, { user: B.u }, (c) => c.query(`SELECT count(*)::int n FROM tenants WHERE id=$1`, [B.t]));
await admin.query(`UPDATE tenant_members SET user_id=$2 WHERE tenant_id=$1 AND user_id=$3`, [B.t, B.u, A.u]);
check('M02 former owner loses tenant visibility after ownership moves to another user', m3.rows[0].n === 0, `saw ${m3.rows[0].n}`);

// ------------------------------------------------------------------ concurrency
const runs = await Promise.all(Array.from({ length: 40 }, (_, i) => {
  const me = i % 2 ? A : B; const other = i % 2 ? B : A;
  return inTx(app, { tenant: me.t }, async (c) => {
    await c.query('SELECT pg_sleep(0.01)');
    const r = await c.query(`SELECT count(*) FILTER (WHERE tenant_id=$1)::int mine, count(*) FILTER (WHERE tenant_id=$2)::int theirs FROM backups`, [me.t, other.t]);
    return r.rows[0];
  });
}));
check('P01 40 concurrent interleaved A/B transactions each see only their own tenant', runs.every((r) => r.mine > 0 && r.theirs === 0), `${runs.filter((r) => r.theirs > 0).length} leaked`);

// ------------------------------------------------------------------ privilege boundaries
for (const [id, sql] of [
  ['R01 tenant role cannot SET ROLE rtoiq_system', 'SET ROLE rtoiq_system'],
  ['R02 tenant role cannot SET ROLE to the owner', `SET ROLE ${(await admin.query('SELECT current_user u')).rows[0].u}`],
  ['R03 tenant role cannot disable RLS', 'ALTER TABLE public.backups DISABLE ROW LEVEL SECURITY'],
  ['R04 tenant role cannot create tables', 'CREATE TABLE public.zz_probe(x int)'],
  ['R05 tenant role cannot TRUNCATE', 'TRUNCATE public.audit_logs'],
  ['R06 tenant role cannot read rate_limit_buckets', 'SELECT 1 FROM public.rate_limit_buckets'],
  ['R07 tenant role cannot read KPI views', 'SELECT 1 FROM public.kpi_subscription_status'],
  ['R08 tenant role cannot drop policies', 'DROP POLICY backups_tenant_isolation ON public.backups'],
] as const) {
  const e = await errOf(inTx(app, { tenant: A.t }, (c) => c.query(sql)));
  check(id, /permission denied|must be owner|must be member/.test(e), e.slice(0, 70) || 'allowed');
}
for (const t of ['orders', 'backups', 'integrations', 'customers', 'risk_index_orders', 'invoices', 'audit_logs']) {
  const e = await errOf(sys.query(`SELECT 1 FROM public.${t} LIMIT 1`));
  check(`R10 system role has no access to tenant data table ${t}`, /permission denied/.test(e), e.slice(0, 60) || 'allowed');
}
// payment_events: the system role records webhook idempotency (migration 202612100001): append + read only.
for (const [id, sql] of [
  ['R20 system role cannot UPDATE payment_events', `UPDATE public.payment_events SET status='x' WHERE tenant_id='${A.t}'`],
  ['R21 system role cannot DELETE payment_events', `DELETE FROM public.payment_events WHERE tenant_id='${A.t}'`],
] as const) {
  const e = await errOf(sys.query(sql));
  check(id, /permission denied/.test(e), e.slice(0, 60) || 'allowed');
}
const e9 = await errOf(sys.query('SET ROLE rtoiq_app'));
check('R11 system role cannot SET ROLE rtoiq_app', /permission denied|must be member/.test(e9), e9.slice(0, 60) || 'allowed');
const sw = await sys.query(`SELECT count(*)::int n FROM webhook_events WHERE tenant_id IN ($1,$2)`, [A.t, B.t]);
check('R12 system role CAN read the cross-tenant webhook queue (background worker)', sw.rows[0].n === 2, `saw ${sw.rows[0].n}`);
const ss = await sys.query(`SELECT count(*)::int n FROM subscriptions WHERE tenant_id IN ($1,$2)`, [A.t, B.t]);
check('R13 system role CAN list subscriptions across tenants (billing cron)', ss.rows[0].n === 2, `saw ${ss.rows[0].n}`);
const sk = await errOf(sys.query(`UPDATE workspaces SET name='x' WHERE tenant_id=$1`, [A.t]));
check('R14 system role has read-only access to workspaces', /permission denied/.test(sk), sk.slice(0, 60) || 'allowed');

// ------------------------------------------------------------------ backups (the table reported leaking in CI)
const b1 = await inTx(app, { tenant: A.t }, (c) => c.query(`SELECT store_name FROM backups`));
check('B01 backups: A context lists only store-A', b1.rows.length > 0 && b1.rows.every((r) => r.store_name === 'store-A'), b1.rows.map((r) => r.store_name).join(','));
const b2 = await inTx(app, { tenant: A.t }, (c) => c.query(`UPDATE backups SET store_name='hacked' WHERE store_name='store-B'`));
check('B02 backups: A context cannot update store-B backup', b2.rowCount === 0, `updated ${b2.rowCount}`);
const b3 = Number((await admin.query(`SELECT count(*) n FROM backups WHERE store_name='hacked'`)).rows[0].n);
check('B03 backups: no row was modified (owner view)', b3 === 0);

// ------------------------------------------------------------------ cleanup + report
for (const x of [A, B]) {
  await admin.query('DELETE FROM trial_claims WHERE tenant_id=$1', [x.t]);
  await admin.query('DELETE FROM trial_events WHERE tenant_id=$1', [x.t]);
  await admin.query('DELETE FROM payment_events WHERE tenant_id=$1', [x.t]);
  await admin.query('DELETE FROM invoices WHERE tenant_id=$1', [x.t]);
  await admin.query('DELETE FROM tenants WHERE id=$1', [x.t]);
  await admin.query('DELETE FROM users WHERE id=$1', [x.u]);
}
await Promise.all([admin.end(), app.end(), sys.end()]);
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'} | ${r.id}${r.note ? ' | ' + r.note : ''}`);
const fails = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - fails}/${results.length} checks passed across ${tables.length} tenant-scoped tables`);
process.exit(fails ? 1 : 0);
