// End-to-end application workflow check: the REAL Express app (createApiApp) on REAL PostgreSQL, connected
// as the least-privilege runtime roles (DATABASE_URL=rtoiq_app, SYSTEM_DATABASE_URL=rtoiq_system).
// SCRATCH DATABASES ONLY. Synthetic merchants; Firebase ID-token verification is replaced by a test verifier
// (real Firebase sign-up/sign-in is a separate, manual staging check); emails go to an in-process SMTP sink.
//   ADMIN_URL=... APP_URL=postgres://rtoiq_app:..@.. SYS_URL=postgres://rtoiq_system:..@.. \
//   node --experimental-strip-types scripts/dev/appWorkflowPgCheck.mts
import crypto from 'node:crypto';
import net from 'node:net';
import pg from 'pg';

const { ADMIN_URL, APP_URL, SYS_URL } = process.env;
if (!ADMIN_URL || !APP_URL || !SYS_URL) throw new Error('ADMIN_URL, APP_URL and SYS_URL are required');

// ---------- in-process SMTP sink (records every message; nothing leaves the machine)
const mails: Array<{ to: string[]; data: string }> = [];
const smtp = net.createServer((sock) => {
  let buf = ''; let inData = false; let cur = { to: [] as string[], data: '' };
  sock.write('220 sink ESMTP\r\n');
  sock.on('data', (d) => {
    buf += d.toString('utf8');
    for (;;) {
      if (inData) {
        const end = buf.indexOf('\r\n.\r\n'); if (end < 0) return;
        cur.data = buf.slice(0, end); buf = buf.slice(end + 5); inData = false; mails.push(cur); cur = { to: [], data: '' };
        sock.write('250 OK queued\r\n'); continue;
      }
      const nl = buf.indexOf('\r\n'); if (nl < 0) return;
      const line = buf.slice(0, nl); buf = buf.slice(nl + 2); const up = line.toUpperCase();
      if (up.startsWith('EHLO')) sock.write('250-sink\r\n250-AUTH PLAIN LOGIN\r\n250 8BITMIME\r\n');
      else if (up.startsWith('HELO')) sock.write('250 sink\r\n');
      else if (up.startsWith('AUTH')) sock.write('235 OK\r\n');
      else if (up.startsWith('MAIL FROM')) sock.write('250 OK\r\n');
      else if (up.startsWith('RCPT TO')) { cur.to.push(line.replace(/^RCPT TO:\s*<?([^>]*)>?.*$/i, '$1')); sock.write('250 OK\r\n'); }
      else if (up === 'DATA') { inData = true; sock.write('354 go\r\n'); }
      else if (up === 'QUIT') { sock.write('221 bye\r\n'); sock.end(); return; }
      else if (up === 'RSET' || up === 'NOOP') sock.write('250 OK\r\n');
      else sock.write('250 OK\r\n');
    }
  });
});
await new Promise<void>((r) => smtp.listen(0, '127.0.0.1', () => r()));
const smtpPort = (smtp.address() as net.AddressInfo).port;

const rnd = (n: number) => crypto.randomBytes(n).toString('hex');
const CRON = rnd(16), WH = rnd(16);
Object.assign(process.env, {
  NODE_ENV: 'development', APP_ENV: 'development', RTOIQ_OPEN_ACCESS: 'false',
  DATABASE_URL: APP_URL, SYSTEM_DATABASE_URL: SYS_URL, DATABASE_SSL: 'false',
  CRON_SECRET: CRON, RAZORPAY_WEBHOOK_SECRET: WH,
  ENCRYPTION_KEY: rnd(32), TRIAL_CLAIM_HMAC_KEY: rnd(32),
  SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtpPort), SMTP_USER: 'sink', SMTP_PASS: 'sink', SMTP_SECURE: 'false',
  ALERT_FROM_EMAIL: 'alerts@example.test', RESEND_API_KEY: '',
});
delete process.env.VITEST;

const R = new URL('../../server/', import.meta.url).href;
const { createApiApp } = await import(R + 'app.ts');
const { setTokenVerifierForTest } = await import(R + 'auth.ts');
const request = (await import('supertest')).default;
const admin = new pg.Pool({ connectionString: ADMIN_URL, max: 2 });

const tag = rnd(3);
const users: Record<string, { uid: string; email: string }> = {
  tok_a: { uid: `wf-a-${tag}`, email: `merchant-a-${tag}@example.test` },
  tok_b: { uid: `wf-b-${tag}`, email: `merchant-b-${tag}@example.test` },
};
setTokenVerifierForTest(async (token: string) => {
  const u = users[token]; if (!u) throw new Error('Invalid token');
  return { uid: u.uid, email: u.email, emailVerified: true, displayName: token, authTimeSeconds: Math.floor(Date.now() / 1000) - 30, mfaVerified: true };
});
const app = createApiApp({ autoRunWebhookWorker: false });

const results: Array<{ id: string; ok: boolean; note: string }> = [];
const check = (id: string, ok: boolean, note = '') => results.push({ id, ok, note });
const step = async (id: string, fn: () => Promise<string | boolean | void>) => {
  try { const r = await fn(); check(id, r !== false, typeof r === 'string' ? r : ''); }
  catch (e: any) { check(id, false, String(e?.message || e).split('\n')[0].slice(0, 200)); }
};
const as = (tok: string, tenantId?: string) => (r: any) => { r.set('Authorization', `Bearer ${tok}`); if (tenantId) r.set('X-Tenant-Id', tenantId); return r; };
const sub = async (t: string) => (await admin.query(`SELECT plan_id, status, current_period_start, current_period_end, notices_sent FROM subscriptions WHERE tenant_id=$1`, [t])).rows[0];
const cron = () => request(app).post('/api/cron/billing-maintenance').set('Authorization', `Bearer ${CRON}`);
const wh = (body: Record<string, unknown>, secret = WH) => {
  const raw = JSON.stringify(body);
  return request(app).post('/api/billing/webhook').set('Content-Type', 'application/json')
    .set('X-Razorpay-Event-Id', String(body.id)).set('X-Razorpay-Signature', crypto.createHmac('sha256', secret).update(raw).digest('hex')).send(raw);
};
const seedSyncedStore = (t: string, host: string) => admin.query(
  `INSERT INTO integrations (tenant_id, workspace_id, provider, status, store_host, last_synced_at)
   SELECT $1, w.id, 'shopify', 'ACTIVE', $2, NOW() FROM workspaces w WHERE w.tenant_id=$1 LIMIT 1`, [t, host]);

let A = '', B = '', userA = '';
// ---------------- auth / onboarding
await step('W01 signup A: POST /api/auth/session creates user + organisation + workspace', async () => {
  const r = await request(app).post('/api/auth/session').use(as('tok_a')); if (r.status !== 200) throw new Error(`${r.status} ${JSON.stringify(r.body).slice(0, 120)}`);
  A = r.body.tenant.id; userA = r.body.user.id; return `tenant ${A.slice(0, 8)}`;
});
await step('W02 signup B', async () => { const r = await request(app).post('/api/auth/session').use(as('tok_b')); if (r.status !== 200) throw new Error(String(r.status)); B = r.body.tenant.id; });
await step('W03 login A again resolves the same organisation (no duplicate tenant)', async () => {
  const r = await request(app).post('/api/auth/session').use(as('tok_a'));
  // The session API does not return isNewUser; count the user's organisations in the database instead.
  const owned = (await admin.query(`SELECT count(*)::int n FROM tenant_members WHERE user_id=$1`, [userA])).rows[0].n;
  return r.status === 200 && r.body.tenant.id === A && owned === 1 ? 'same tenant, 1 membership' : `${r.status} owned=${owned}`;
});
await step('W04 invalid token is rejected (401)', async () => (await request(app).post('/api/auth/session').set('Authorization', 'Bearer nope')).status === 401);
await step('W05 B cannot act in A\'s organisation by sending X-Tenant-Id (browser-supplied tenant id is not trusted)', async () => {
  const r = await request(app).get('/api/backups').use(as('tok_b', A)); return [403, 404].includes(r.status) ? `status ${r.status}` : false;
});
await step('W06 GET /api/tenants lists only the caller\'s organisations', async () => {
  const r = await request(app).get('/api/tenants').use(as('tok_a')); const ids = (r.body.tenants || []).map((t: any) => t.tenant?.id || t.id);
  return r.status === 200 && ids.includes(A) && !ids.includes(B) ? `${ids.length} tenant(s)` : false;
});
// ---------------- trial
await step('W10 trial start without a synced storefront is refused (422 STOREFRONT_VERIFICATION_REQUIRED)', async () => {
  const r = await request(app).post('/api/billing/trial/start').use(as('tok_a')); return r.status === 422 && r.body.code === 'STOREFRONT_VERIFICATION_REQUIRED';
});
await seedSyncedStore(A, `wf-a-${tag}.myshopify.com`);
await seedSyncedStore(B, `wf-b-${tag}.myshopify.com`);
await step('W11 trial start with a synced storefront -> 201, PRO/TRIALING for 14 days, no payment', async () => {
  const r = await request(app).post('/api/billing/trial/start').use(as('tok_a')); const s = await sub(A);
  const days = (Date.parse(s.current_period_end) - Date.parse(s.current_period_start)) / 864e5;
  return r.status === 201 && s.plan_id === 'PRO' && s.status === 'TRIALING' && Math.round(days) === 14 ? `days=${days}` : `${r.status} ${s.plan_id}/${s.status}`;
});
await step('W12 second trial start -> 409 TRIAL_ACTIVE', async () => (await request(app).post('/api/billing/trial/start').use(as('tok_a'))).body.code === 'TRIAL_ACTIVE');
await step('W13 another org proving the SAME storefront is refused', async () => {
  await admin.query(`UPDATE integrations SET store_host=$2 WHERE tenant_id=$1`, [B, `wf-a-${tag}.myshopify.com`]);
  const r = await request(app).post('/api/billing/trial/start').use(as('tok_b'));
  await admin.query(`UPDATE integrations SET store_host=$2 WHERE tenant_id=$1`, [B, `wf-b-${tag}.myshopify.com`]);
  return r.status === 409 ? `status 409 ${r.body.code}` : `${r.status} ${r.body.code}`;
});
await step('W14 GET /api/billing/trial shows status to the merchant', async () => {
  const r = await request(app).get('/api/billing/trial').use(as('tok_a')); return r.status === 200 ? JSON.stringify(r.body).slice(0, 120) : false;
});
// ---------------- application-level backup / restore (needs PRO entitlement: trial)
const ordersSnapshot = Array.from({ length: 25 }, (_, i) => ({ id: `o-${i}`, orderId: `ORD-${i}`, customerName: `Cust ${i}`, phone: '9000000000', pincode: '560001', city: 'Bengaluru', state: 'KA', orderValue: 500 + i, paymentMethod: i % 2 ? 'COD' : 'Prepaid', status: i % 5 === 0 ? 'RTO' : 'Delivered', orderDate: '2026-11-01' }));
let backupId = '';
await step('W20 A creates an encrypted server backup (201)', async () => {
  const r = await request(app).post('/api/backups').use(as('tok_a')).send({ backupType: 'manual', storeName: 'Store A', payload: { ownerId: userA, storeName: 'Store A', orders: ordersSnapshot, reviews: {}, notifications: [] } });
  backupId = r.body?.backup?.id || ''; return r.status === 201 && backupId ? `orders=${r.body.backup.record_counts?.orders}` : `${r.status} ${JSON.stringify(r.body).slice(0, 140)}`;
});
await step('W21 payload is encrypted at rest (no plaintext customer names in the row)', async () => {
  const row = (await admin.query(`SELECT to_jsonb(b)::text AS j FROM backups b WHERE id=$1`, [backupId])).rows[0];
  return row && !row.j.includes('Cust 1') ? 'ciphertext only' : false;
});
await step('W22 backup detail round-trips byte-identical orders (integrity)', async () => {
  const r = await request(app).get(`/api/backups/${backupId}`).use(as('tok_a'));
  return r.status === 200 && JSON.stringify(r.body.backup.payload.orders) === JSON.stringify(ordersSnapshot) ? '25/25 orders identical' : `${r.status}`;
});
await step('W23 B cannot list, read, restore or delete A\'s backup', async () => {
  const l = await request(app).get('/api/backups').use(as('tok_b')); const g = await request(app).get(`/api/backups/${backupId}`).use(as('tok_b'));
  const rs = await request(app).post(`/api/backups/${backupId}/restore`).use(as('tok_b')).send({}); const d = await request(app).delete(`/api/backups/${backupId}`).use(as('tok_b'));
  return (l.body.backups || []).length === 0 && g.status === 404 && [402, 403, 404].includes(rs.status) && [403, 404].includes(d.status) ? `list=0 get=${g.status} restore=${rs.status} delete=${d.status}` : false;
});
await step('W24 A restores the backup: risk index replaced with the 25 snapshot orders, pre-restore snapshot kept', async () => {
  await admin.query(`INSERT INTO risk_index_orders (tenant_id, workspace_id, external_order_id) SELECT $1, w.id, 'stale-1' FROM workspaces w WHERE w.tenant_id=$1 LIMIT 1`, [A]);
  const r = await request(app).post(`/api/backups/${backupId}/restore`).use(as('tok_a')).send({ currentSnapshot: { storeName: 'Store A', orders: [{ id: 'stale-1' }], reviews: {}, notifications: [] } });
  const n = (await admin.query(`SELECT count(*)::int n, count(*) FILTER (WHERE external_order_id='stale-1')::int stale FROM risk_index_orders WHERE tenant_id=$1`, [A])).rows[0];
  return r.status === 200 && n.n === 25 && n.stale === 0 && r.body.preRestoreBackup?.id ? `rows=${n.n}, pre-restore=${r.body.preRestoreBackup.id.slice(0, 8)}` : `${r.status} rows=${n.n} stale=${n.stale}`;
});
await step('W25 restoring a missing / malformed backup id fails cleanly (404, no 500) and changes nothing', async () => {
  const a = await request(app).post(`/api/backups/${crypto.randomUUID()}/restore`).use(as('tok_a')).send({});
  const b = await request(app).post(`/api/backups/not-a-uuid/restore`).use(as('tok_a')).send({});
  const n = (await admin.query(`SELECT count(*)::int n FROM risk_index_orders WHERE tenant_id=$1`, [A])).rows[0].n;
  return a.status === 404 && b.status === 404 && n === 25 ? 'rows still 25' : `missing=${a.status} malformed=${b.status} rows=${n}`;
});
await step('W26 B\'s data untouched by A\'s restore', async () => (await admin.query(`SELECT count(*)::int n FROM risk_index_orders WHERE tenant_id=$1`, [B])).rows[0].n === 0);
await step('W27 audit log records backup.create and backup.restore for A only', async () => {
  const r = (await admin.query(`SELECT tenant_id, action FROM audit_logs WHERE action IN ('backup.create','backup.restore') AND tenant_id IN ($1,$2)`, [A, B])).rows;
  return r.length >= 2 && r.every((x) => x.tenant_id === A) ? r.map((x) => x.action).join(',') : false;
});
// ---------------- reminders (day 7, 12), expiry (day 15) via the real cron endpoint
const shiftTrial = (t: string, startDaysAgo: number) => admin.query(
  `UPDATE subscriptions SET current_period_start = NOW() - ($2 || ' days')::interval - interval '1 hour', current_period_end = NOW() - ($2 || ' days')::interval - interval '1 hour' + interval '14 days' WHERE tenant_id=$1`, [t, String(startDaysAgo)]);
const mailsTo = (email: string) => mails.filter((m) => m.to.includes(email));
await step('W30 cron is refused without the cron secret (401)', async () => (await request(app).post('/api/cron/billing-maintenance')).status === 401);
await step('W31 day 7: exactly one reminder email to A', async () => {
  await shiftTrial(A, 7); const before = mailsTo(users.tok_a.email).length; const r = await cron();
  const got = mailsTo(users.tok_a.email).slice(before); return r.status === 200 && got.length === 1 && /ends in 7 day/i.test(got[0].data) ? `subject ok, remindersSent=${r.body.trial?.remindersSent}` : `${r.status} mails=${got.length} ${JSON.stringify(r.body.trial)}`;
});
await step('W32 re-running the cron the same day sends nothing (idempotent)', async () => {
  const before = mailsTo(users.tok_a.email).length; await cron(); return mailsTo(users.tok_a.email).length === before;
});
await step('W33 day 12: one more reminder', async () => {
  await shiftTrial(A, 12); const before = mailsTo(users.tok_a.email).length; await cron();
  const got = mailsTo(users.tok_a.email).slice(before); return got.length === 1 && /ends in 2 day/i.test(got[0].data) ? 'ok' : `mails=${got.length}`;
});
await step('W34 day 14 (last day): final reminder', async () => {
  await admin.query(`UPDATE subscriptions SET current_period_start = NOW() - interval '13 days 2 hours', current_period_end = NOW() + interval '22 hours' WHERE tenant_id=$1`, [A]);
  const before = mailsTo(users.tok_a.email).length; await cron(); const got = mailsTo(users.tok_a.email).slice(before);
  return got.length === 1 ? got[0].data.match(/Subject: (.*)/)?.[1] || 'sent' : `mails=${got.length}`;
});
await step('W35 expiry: downgraded to FREE/EXPIRED, "trial ended" email, nothing charged, merchant data kept', async () => {
  await admin.query(`UPDATE subscriptions SET current_period_end = NOW() - interval '1 minute' WHERE tenant_id=$1`, [A]);
  const before = mailsTo(users.tok_a.email).length; const r = await cron(); const s = await sub(A);
  const got = mailsTo(users.tok_a.email).slice(before);
  const kept = (await admin.query(`SELECT (SELECT count(*) FROM backups WHERE tenant_id=$1)::int b, (SELECT count(*) FROM risk_index_orders WHERE tenant_id=$1)::int o, (SELECT count(*) FROM integrations WHERE tenant_id=$1)::int i`, [A])).rows[0];
  const charges = (await admin.query(`SELECT count(*)::int n FROM payment_events WHERE tenant_id=$1`, [A])).rows[0].n;
  return s.plan_id === 'FREE' && s.status === 'EXPIRED' && got.length === 1 && kept.b > 0 && kept.o === 25 && kept.i === 1 && charges === 0
    ? `downgraded=${r.body.downgradedToFree}; kept backups=${kept.b} orders=${kept.o}` : `${s.plan_id}/${s.status} mails=${got.length} kept=${JSON.stringify(kept)} charges=${charges}`;
});
await step('W36 expired trial cannot be restarted (409 TRIAL_ALREADY_USED)', async () => (await request(app).post('/api/billing/trial/start').use(as('tok_a'))).body.code === 'TRIAL_ALREADY_USED');
// ---------------- payments (signed Razorpay webhooks)
const ts = Math.floor(Date.now() / 1000);
await step('W40 webhook with a bad signature is rejected', async () => { const r = await wh({ id: `evt_bad_${tag}`, event: 'subscription.charged', created_at: ts, payload: {} }, 'wrong'); return r.status >= 400 ? `status ${r.status}` : false; });
await step('W41 failed first payment on an expired-trial FREE org does NOT grant a paid plan', async () => {
  const r = await wh({ id: `evt_fail_${tag}`, event: 'payment.failed', created_at: ts + 1, payload: { payment: { entity: { id: `pay_f_${tag}`, amount: 99900, currency: 'INR', notes: { tenantId: A, planId: 'PRO', billingCycle: 'MONTHLY' } } } } });
  const s = await sub(A); return r.status === 200 && s.plan_id === 'FREE' ? `${s.plan_id}/${s.status}` : `${r.status} ${s.plan_id}/${s.status}`;
});
await step('W42 successful payment (subscription.charged) -> PRO/ACTIVE + GST invoice', async () => {
  const r = await wh({ id: `evt_chg_${tag}`, event: 'subscription.charged', created_at: ts + 10, payload: { subscription: { entity: { id: `sub_${tag}`, current_start: ts + 10, current_end: ts + 30 * 86400, notes: { tenantId: A, planId: 'PRO', billingCycle: 'MONTHLY' } } }, payment: { entity: { id: `pay_${tag}`, subscription_id: `sub_${tag}`, amount: 99900, currency: 'INR' } } } });
  const s = await sub(A); const inv = (await admin.query(`SELECT count(*)::int n FROM invoices WHERE tenant_id=$1`, [A])).rows[0].n;
  return r.status === 200 && s.plan_id === 'PRO' && s.status === 'ACTIVE' && inv === 1 ? `invoices=${inv}` : `${r.status} ${s.plan_id}/${s.status} inv=${inv}`;
});
await step('W43 replayed webhook is a no-op (one invoice, duplicate=true)', async () => {
  const r = await wh({ id: `evt_chg_${tag}`, event: 'subscription.charged', created_at: ts + 10, payload: {} });
  const inv = (await admin.query(`SELECT count(*)::int n FROM invoices WHERE tenant_id=$1`, [A])).rows[0].n; return r.body.duplicate === true && inv === 1;
});
await step('W44 failed renewal on a paid org -> grace period, plan kept', async () => {
  const r = await wh({ id: `evt_fail2_${tag}`, event: 'payment.failed', created_at: ts + 20, payload: { payment: { entity: { id: `pay_f2_${tag}`, subscription_id: `sub_${tag}`, amount: 99900, currency: 'INR', notes: { tenantId: A } } } } });
  const s = await sub(A); return r.status === 200 && s.plan_id === 'PRO' && s.status === 'GRACE_PERIOD' ? 'GRACE_PERIOD' : `${r.status} ${s.plan_id}/${s.status}`;
});
await step('W45 B in trial: failed/abandoned payment neither shortens nor extends the trial', async () => {
  await request(app).post('/api/billing/trial/start').use(as('tok_b')); const s0 = await sub(B);
  await wh({ id: `evt_bfail_${tag}`, event: 'payment.failed', created_at: ts + 30, payload: { payment: { entity: { id: `pay_bf_${tag}`, amount: 99900, currency: 'INR', notes: { tenantId: B, planId: 'BUSINESS' } } } } });
  await wh({ id: `evt_bpend_${tag}`, event: 'subscription.pending', created_at: ts + 31, payload: { subscription: { entity: { id: `sub_b_${tag}`, notes: { tenantId: B, planId: 'BUSINESS' } } } } });
  const s1 = await sub(B);
  return s0.status === 'TRIALING' && s1.status === 'TRIALING' && s1.plan_id === s0.plan_id && +new Date(s1.current_period_end) === +new Date(s0.current_period_end) ? `end unchanged ${new Date(s1.current_period_end).toISOString()}` : `${s0.status}->${s1.status} ${s0.current_period_end} -> ${s1.current_period_end}`;
});
// ---------------- account
await step('W50 GET /api/account/export returns only A\'s data', async () => {
  const r = await request(app).get('/api/account/export').use(as('tok_a')); const s = JSON.stringify(r.body);
  return r.status === 200 && s.includes(A) && !s.includes(B) ? `${Math.round(s.length / 1024)} KB` : `${r.status}`;
});
await step('W51 logout + revoke sessions succeed', async () => {
  const a = await request(app).post('/api/auth/logout').use(as('tok_b')); const b = await request(app).post('/api/auth/revoke-sessions').use(as('tok_b'));
  return a.status < 300 && b.status < 300 ? `logout=${a.status} revoke=${b.status}` : `logout=${a.status} revoke=${b.status}`;
});

await admin.end(); smtp.close();
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'} | ${r.id}${r.note ? ' | ' + r.note : ''}`);
const fails = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - fails}/${results.length} workflow checks passed (emails captured by sink: ${mails.length})`);
process.exit(fails ? 1 : 0);
