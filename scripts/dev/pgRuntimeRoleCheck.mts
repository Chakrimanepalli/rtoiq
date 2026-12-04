// Real-PostgreSQL check of the app's data store, run twice: as the schema OWNER and as the least-privilege
// runtime role `rtoiq_app` (supabase/roles/runtime_role.sql). Prints PASS/FAIL per check; exit 1 on any
// unexpected FAIL. For SCRATCH/STAGING databases only. Do NOT point at production.
//   ADMIN_URL=postgres://... APP_URL=postgres://rtoiq_app:...@... \
//   node --experimental-strip-types scripts/dev/pgRuntimeRoleCheck.mts
// Fixtures are generated at runtime; no secret-shaped literals in source.
// NOTE: the DDL / TRUNCATE / DISABLE-RLS probes (I06-I09) run ONLY for non-owner roles. An earlier
// version ran them as the owner too, which really disabled RLS on public.backups mid-run; every later
// probe (and the dump/restore copy) then showed backups "leaking" across tenants. That was a test
// artefact, not a policy defect. See docs/audit/DATABASE_SECURITY_RUNBOOK.md.
import crypto from 'node:crypto';

process.env.ENCRYPTION_KEY ||= ['11223344', '55667788', '9900aabb', 'ccddeeff'].join('').repeat(2);
process.env.TRIAL_CLAIM_HMAC_KEY ||= 'c'.repeat(44);
const R = new URL('../../server/', import.meta.url).href;
const { PostgresSaasDataStore } = await import(R + 'storePg.ts');
const ADMIN_URL = process.env.ADMIN_URL!;
const APP_URL = process.env.APP_URL!;
// Optional: system role URL (rtoiq_system). When set, the runtime-role run uses it for cross-tenant methods.
const SYS_URL = process.env.SYS_URL || '';
if (!ADMIN_URL || !APP_URL) throw new Error('ADMIN_URL and APP_URL are required');

type Row = { role: string; id: string; ok: boolean; note: string };
const results: Row[] = [];
const uid = () => crypto.randomUUID();
const tag = crypto.randomBytes(4).toString('hex');

async function flows(role: string, url: string, ownerStore: any) {
  const store = new PostgresSaasDataStore(url, false, role === 'owner' ? undefined : SYS_URL || undefined);
  // Raw-SQL isolation probes must use the TENANT pool (getPgPool() returns the system pool).
  const pool = new (await import('pg')).default.Pool({ connectionString: url, max: 3 });
  const rec = (id: string, ok: boolean, note = '') => results.push({ role, id, ok, note });
  const step = async (id: string, fn: () => Promise<string | void>) => {
    try { rec(id, true, (await fn()) || ''); } catch (e: any) { rec(id, false, String(e.message).split('\n')[0].slice(0, 160)); }
  };
  const mk = async (n: string) => store.upsertUserFromAuth({ firebaseUid: `fb-${tag}-${role}-${n}`, email: `${n}-${tag}-${role}@example.test`, emailVerified: true, displayName: `${n}${tag}${role.replace(/[^a-z]/g,'')}`, mfaEnrolled: false });
  let A: any, B: any;
  await step('F01 signup: upsertUserFromAuth (A)', async () => { A = await mk('a'); if (!A.tenant.id) throw new Error('no tenant'); });
  await step('F01 signup: upsertUserFromAuth (B)', async () => { B = await mk('b'); });
  // If signup is blocked for this role, seed the same fixtures as the owner so every other check still runs.
  const mkOwner = (n: string) => ownerStore.upsertUserFromAuth({ firebaseUid: `fb-${tag}-${role}-${n}`, email: `${n}-${tag}-${role}@example.test`, emailVerified: true, displayName: `${n}${tag}${role.replace(/[^a-z]/g,'')}`, mfaEnrolled: false });
  if (!A) A = await mkOwner('a');
  if (!B) B = await mkOwner('b');
  await step('F02 login: getUserByFirebaseUid', async () => { const u = await store.getUserByFirebaseUid(`fb-${tag}-${role}-a`); if (!u) throw new Error('user not found (returns null)'); });
  await step('F03 getUserById', async () => { if (!(await store.getUserById(A.user.id))) throw new Error('null'); });
  await step('F04 getTenantMembership', async () => { if (!(await store.getTenantMembership(A.tenant.id, A.user.id))) throw new Error('null'); });
  await step('F05 listUserTenants', async () => { if ((await store.listUserTenants(A.user.id)).length < 1) throw new Error('empty'); });
  await step('F06 listWorkspaces', async () => { if ((await store.listWorkspaces(A.tenant.id)).length < 1) throw new Error('empty'); });
  await step('F07 upsertIntegration (storefront)', async () => {
    await store.upsertIntegration({ tenantId: A.tenant.id, workspaceId: A.workspace.id, provider: 'shopify', status: 'ACTIVE', storeHost: `a-${tag}.example.test`, credentialsEncrypted: 'enc', webhookSecretEncrypted: 'enc', credentialsMask: '***', webhookSecretMask: '***', lastSyncedAt: new Date().toISOString(), lastError: '' });
    if (!(await store.getIntegration(A.tenant.id, A.workspace.id, 'shopify'))) throw new Error('read-back null');
  });
  const ev = (ext: string) => ({ tenantId: A.tenant.id, workspaceId: A.workspace.id, source: 'shopify', topic: 'orders/create', externalEventId: ext, payloadSha256: 'x'.repeat(8), verified: true, signatureNote: 'test', status: 'RECEIVED', retryCount: 0, lastError: '', ordersProcessed: 0, summary: '', orders: [], receivedAt: new Date().toISOString(), processedAt: null });
  await step('F08 webhook idempotent insert', async () => {
    const x = await store.recordWebhookEventIdempotent(ev(`e-${tag}-1`) as any);
    const y = await store.recordWebhookEventIdempotent(ev(`e-${tag}-1`) as any);
    if (!x.inserted || y.inserted) throw new Error(`inserted flags ${x.inserted}/${y.inserted}`);
    if (x.event.id !== y.event.id) throw new Error('duplicate created a new row');
  });
  await step('F09 claimWebhookJobsBatch (cross-tenant worker)', async () => {
    const got = await store.claimWebhookJobsBatch(`w-${tag}`, 10);
    if (got.length < 1) throw new Error('claimed 0 rows although a RECEIVED event exists');
    return `claimed ${got.length}`;
  });
  await step('F10 backup create/list/detail', async () => {
    const b = await store.createBackup({ tenantId: A.tenant.id, workspaceId: A.workspace.id, createdBy: A.user.id, backupType: 'manual', ownerId: A.user.id, storeName: 'S', payload: { ownerId: A.user.id, storeName: 'S', orders: [{ id: 1 }, { id: 2 }], reviews: {}, notifications: [] } });
    const l = await store.listBackups(A.tenant.id);
    const d = await store.getBackupDetail(A.tenant.id, b.id);
    if (l.length < 1 || !d) throw new Error('backup not readable after create');
  });
  await step('F11 getSubscriptionAndEntitlements', async () => { await store.getSubscriptionAndEntitlements(A.tenant.id); });
  await step('F12 listAllSubscriptions (billing cron)', async () => { await store.listAllSubscriptions(); });
  await step('F13 purgeRetentionAndSoftDeleted (retention cron)', async () => { await store.purgeRetentionAndSoftDeleted(); });
  await step('F14 recordAuditLog', async () => { await store.recordAuditLog({ tenantId: A.tenant.id, workspaceId: null, actorUserId: A.user.id, actorLabel: 'tester', actorRole: 'OWNER', action: 'test', resourceType: 'x', resourceId: 'y', detail: '', ipHash: '', requestId: 'r' }); });
  await step('F17 startTrial (trial_claims + trial_events writes)', async () => {
    const now = Date.now();
    const out = await store.startTrial({ tenantId: A.tenant.id, claimGroups: [[`k-${tag}-${role}-t`], [`k-${tag}-${role}-o`]], planId: 'PRO', startIso: new Date(now).toISOString(), endIso: new Date(now + 14 * 864e5).toISOString() } as any);
    if (out.status !== 'STARTED') throw new Error(`status ${out.status}`);
  });
  await step('F18 purgeTrialRecords (opt-in retention)', async () => { await store.purgeTrialRecords({ claimRetentionDays: 365, eventRetentionDays: 730 }); });
  await step('F15 exportUserAccountData', async () => { if (!(await store.exportUserAccountData(A.user.id))) throw new Error('null'); });

  // ---- tenant isolation at the database level (raw SQL, A's tenant context set like withTenantTx does) ----
  const inCtx = async (tenantId: string | null, sql: string, params: unknown[] = []) => {
    const c = await pool.connect();
    try { await c.query('BEGIN'); if (tenantId) await c.query(`SELECT set_config('app.current_tenant_id',$1,true)`, [tenantId]); const r = await c.query(sql, params); await c.query('ROLLBACK'); return r; }
    catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
  };
  // B's rows exist (created by owner so every role is tested against the same data)
  await ownerStore.upsertIntegration({ tenantId: B.tenant.id, workspaceId: B.workspace.id, provider: 'shopify', status: 'ACTIVE', storeHost: `b-${tag}-${role}.example.test`, credentialsEncrypted: 'enc', webhookSecretEncrypted: 'enc', credentialsMask: '***', webhookSecretMask: '***', lastSyncedAt: null, lastError: '' }).catch(() => {});
  await ownerStore.createBackup({ tenantId: B.tenant.id, workspaceId: B.workspace.id, createdBy: B.user.id, backupType: 'manual', ownerId: B.user.id, storeName: 'B', payload: { ownerId: B.user.id, storeName: 'B', orders: [], reviews: {}, notifications: [] } }).catch(() => {});
  const expectIso = (id: string, ok: boolean, note: string) => rec(id, ok, note);
  for (const t of ['integrations', 'backups', 'webhook_events', 'subscriptions', 'audit_logs']) {
    await step(`I01 A-context cannot SELECT tenant B rows in ${t}`, async () => {
      const r = await inCtx(A.tenant.id, `SELECT count(*)::int n FROM public.${t} WHERE tenant_id=$1`, [B.tenant.id]);
      if (r.rows[0].n !== 0) throw new Error(`visible: ${r.rows[0].n} rows of tenant B`);
    });
  }
  await step('I00 diagnostic: why are rows visible? (is_tenant_authorized + membership view in A context)', async () => {
    const c = await pool.connect();
    try {
      await c.query('BEGIN'); await c.query(`SELECT set_config('app.current_tenant_id',$1,true)`, [A.tenant.id]);
      let note = '';
      for (const [label, q] of [['authz(B)', `SELECT public.is_tenant_authorized('${B.tenant.id}') v`], ['backups(B)', `SELECT count(*)::int v FROM public.backups WHERE tenant_id='${B.tenant.id}'`], ['members(B)', `SELECT count(*)::int v FROM public.tenant_members WHERE tenant_id='${B.tenant.id}'`], ['users with empty uid', `SELECT count(*)::int v FROM public.users WHERE firebase_uid IS NULL OR firebase_uid=''`]] as const) {
        await c.query('SAVEPOINT s');
        try { const r = await c.query(q); note += `${label}=${r.rows[0].v}; `; await c.query('RELEASE SAVEPOINT s'); }
        catch (e: any) { note += `${label}=ERR(${String(e.message).slice(0, 40)}); `; await c.query('ROLLBACK TO SAVEPOINT s'); }
      }
      await c.query('ROLLBACK'); return note;
    } finally { c.release(); }
  });
  await step('I02 no tenant context sees 0 backups', async () => { const r = await inCtx(null, 'SELECT count(*)::int n FROM public.backups'); if (r.rows[0].n !== 0) throw new Error(`visible: ${r.rows[0].n}`); });
  await step('I03 A-context cannot INSERT a row for tenant B', async () => {
    let blocked = false; let why = '';
    try { await inCtx(A.tenant.id, `INSERT INTO public.audit_logs (tenant_id, actor_label, actor_role, action, resource_type, resource_id, detail, ip_hash, request_id) VALUES ($1,'t','OWNER','x','y','z','','','r')`, [B.tenant.id]); } catch (e: any) { blocked = /row-level security/i.test(e.message); why = e.message; }
    if (!blocked) throw new Error(`insert for another tenant not blocked by RLS (${why || 'succeeded'})`);
  });
  await step('I04 A-context cannot UPDATE tenant B rows', async () => { const r = await inCtx(A.tenant.id, `UPDATE public.backups SET store_name='hacked' WHERE tenant_id=$1`, [B.tenant.id]); if (r.rowCount !== 0) throw new Error(`updated ${r.rowCount}`); });
  await step('I05 A-context cannot DELETE tenant B rows', async () => { const r = await inCtx(A.tenant.id, `DELETE FROM public.integrations WHERE tenant_id=$1`, [B.tenant.id]); if (r.rowCount !== 0) throw new Error(`deleted ${r.rowCount}`); });
  if (role !== 'owner') await step('I06 role is not superuser and cannot bypass RLS', async () => { const r = await pool.query(`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname=current_user`); if (r.rows[0].rolsuper || r.rows[0].rolbypassrls) throw new Error(`rolsuper=${r.rows[0].rolsuper} rolbypassrls=${r.rows[0].rolbypassrls}`); });
  if (role !== 'owner') await step('I07 role cannot run DDL (CREATE TABLE)', async () => { let blocked = false; try { await pool.query('CREATE TABLE public.zz_probe(x int)'); await pool.query('DROP TABLE public.zz_probe'); } catch { blocked = true; } if (!blocked) throw new Error('DDL allowed'); });
  if (role !== 'owner') await step('I08 role cannot TRUNCATE', async () => { let blocked = false; try { await pool.query('TRUNCATE public.audit_logs'); } catch { blocked = true; } if (!blocked) throw new Error('TRUNCATE allowed'); });
  if (role !== 'owner') await step('I09 role cannot disable RLS', async () => { let blocked = false; try { await pool.query('ALTER TABLE public.backups DISABLE ROW LEVEL SECURITY'); } catch { blocked = true; } if (!blocked) throw new Error('ALTER allowed'); });
  void expectIso;
  await step('F16 deleteUserAccount (B) + trial tables survive', async () => { await store.deleteUserAccount(B.user.id); });
  await pool.end();
  await store.close();
}

const owner = new PostgresSaasDataStore(ADMIN_URL, false);
await flows('owner', ADMIN_URL, owner);
await flows('rtoiq_app', APP_URL, owner);
await owner.close();

const roles = ['owner', 'rtoiq_app'];
const ids = [...new Set(results.map((r) => r.id))];
console.log('| check | owner | rtoiq_app (NOBYPASSRLS) |\n|---|---|---|');
for (const id of ids) {
  const cell = (role: string) => { const r = results.find((x) => x.role === role && x.id === id); return r ? (r.ok ? (r.note ? `PASS ${r.note}` : 'PASS') : `FAIL ${r.note}`) : '-'; };
  console.log(`| ${id} | ${cell('owner')} | ${cell('rtoiq_app')} |`);
}
const appFails = results.filter((r) => r.role === 'rtoiq_app' && !r.ok).length;
const ownerFails = results.filter((r) => r.role === 'owner' && !r.ok && r.id.startsWith('F')).length;
console.log(`\nowner functional FAIL=${ownerFails}; rtoiq_app FAIL=${appFails}`);
process.exit(appFails || ownerFails ? 1 : 0);
