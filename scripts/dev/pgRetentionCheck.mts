// Real-PostgreSQL check of the opt-in trial retention purge (store.purgeTrialRecords). Scratch DB only.
//   ADMIN_URL=postgres://... node --experimental-strip-types scripts/dev/pgRetentionCheck.mts
import crypto from 'node:crypto';
process.env.ENCRYPTION_KEY ||= ['11223344', '55667788', '9900aabb', 'ccddeeff'].join('').repeat(2);
const R = new URL('../../server/', import.meta.url).href;
const { PostgresSaasDataStore } = await import(R + 'storePg.ts');
// The purge runs through the store as configured (APP_URL/SYS_URL = least-privilege roles when given);
// fixtures and assertions use the owner connection.
const store = new PostgresSaasDataStore(process.env.APP_URL || process.env.ADMIN_URL!, false, process.env.SYS_URL || undefined);
const pool = new (await import('pg')).default.Pool({ connectionString: process.env.ADMIN_URL!, max: 2 });
let fails = 0;
const check = (name: string, ok: boolean, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  ' + info : ''}`); if (!ok) fails++; };
const tag = crypto.randomBytes(4).toString('hex');
const live = await store.upsertUserFromAuth({ firebaseUid: `fb-ret-${tag}`, email: `ret-${tag}@example.test`, emailVerified: true, displayName: 'r', mfaEnrolled: false });
const orphanOld = crypto.randomUUID(), orphanNew = crypto.randomUUID();
const ago = (d: number) => new Date(Date.now() - d * 864e5).toISOString();
await pool.query(`INSERT INTO public.trial_claims (claim_key, tenant_id, claimed_at) VALUES ($1,$2,$3),($4,$5,$6),($7,$8,$9)`, [
  `c-live-old-${tag}`, live.tenant.id, ago(1000), `c-orphan-old-${tag}`, orphanOld, ago(1000), `c-orphan-new-${tag}`, orphanNew, ago(30)]);
await pool.query(`INSERT INTO public.trial_events (tenant_id, event, plan_id, occurred_at, ends_at) VALUES ($1,'started','PRO',$2,$3),($4,'started','PRO',$5,$6)`, [
  orphanOld, ago(800), ago(786), orphanNew, ago(10), ago(-4)]);
const has = async (k: string) => (await pool.query('SELECT 1 FROM public.trial_claims WHERE claim_key=$1', [k])).rowCount === 1;
const evHas = async (t: string) => (await pool.query('SELECT 1 FROM public.trial_events WHERE tenant_id=$1', [t])).rowCount === 1;

const none = await store.purgeTrialRecords({ claimRetentionDays: null, eventRetentionDays: null });
check('disabled (null/null) deletes nothing', none.claimsPurged === 0 && none.eventsPurged === 0 && (await has(`c-orphan-old-${tag}`)) && (await evHas(orphanOld)));
const dry = await store.purgeTrialRecords({ claimRetentionDays: 365, eventRetentionDays: 730, dryRun: true });
check('dry run reports what would be purged (1 claim, 1 event)', dry.claimsPurged === 1 && dry.eventsPurged === 1 && dry.dryRun === true, JSON.stringify(dry));
check('dry run deletes nothing', (await has(`c-orphan-old-${tag}`)) && (await evHas(orphanOld)));
const r = await store.purgeTrialRecords({ claimRetentionDays: 365, eventRetentionDays: 730 });
check('old claim of a deleted/missing organisation is purged', !(await has(`c-orphan-old-${tag}`)), JSON.stringify(r));
check('old claim of a LIVE organisation is kept', await has(`c-live-old-${tag}`));
check('recent orphan claim is kept', await has(`c-orphan-new-${tag}`));
check('trial event older than the window is purged', !(await evHas(orphanOld)));
check('recent trial event is kept', await evHas(orphanNew));
const again = await store.purgeTrialRecords({ claimRetentionDays: 365, eventRetentionDays: 730 });
check('idempotent: second run deletes nothing', again.claimsPurged === 0 && again.eventsPurged === 0);
const liveTenant = (await pool.query('SELECT count(*)::int n FROM public.tenants WHERE id=$1', [live.tenant.id])).rows[0].n;
const liveSub = (await pool.query('SELECT count(*)::int n FROM public.subscriptions WHERE tenant_id=$1', [live.tenant.id])).rows[0].n;
check('active merchant records untouched (tenant + subscription still present)', liveTenant === 1 && liveSub === 1);
await pool.end();
await store.close();
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
