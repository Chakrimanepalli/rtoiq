// Database-backed check of the trial start transaction (server/trialStartPg.ts) against a REAL Postgres.
// For a scratch database only: trust authentication, no TLS, hand-rolled simple-query client so it runs
// without installing `pg`. Do NOT point it at production.
//   node --experimental-strip-types scripts/dev/trialDbCheck.mts [host] [port] [db]
import net from 'node:net';

const HOST = process.argv[2] || '127.0.0.1';
const PORT = Number(process.argv[3] || 55432);
const DB = process.argv[4] || 'rto_sb';
// Role for the trial transactions (TX_USER=rtoiq_app runs them under the tenant runtime role; trust auth, scratch DB only).
const TX_USER = process.env.TX_USER || 'postgres';
process.env.TRIAL_CLAIM_HMAC_KEY = 'c'.repeat(44);
// Fake fixture assembled at runtime so no secret-shaped literal sits in source (keeps the Gitleaks scan meaningful).
process.env.ENCRYPTION_KEY = ['11223344', '55667788', '9900aabb', 'ccddeeff'].join('').repeat(2);
const R = new URL('../../server/', import.meta.url).href;
const { startTrialInTx } = await import(R + 'trialStartPg.ts');
const T = await import(R + 'trial.ts');

class PgConn {
  sock!: net.Socket; buf = Buffer.alloc(0); waiters: Array<(m: { t: string; b: Buffer }) => void> = []; q: Array<{ t: string; b: Buffer }> = [];
  static async open(user = TX_USER): Promise<PgConn> {
    const c = new PgConn();
    c.sock = net.connect(PORT, HOST);
    await new Promise((r) => c.sock.once('connect', r));
    c.sock.on('data', (d) => { c.buf = Buffer.concat([c.buf, d]); c.drain(); });
    const params = Buffer.from(`user\0${user}\0database\0${DB}\0\0`);
    const len = 8 + params.length; const m = Buffer.alloc(len);
    m.writeInt32BE(len, 0); m.writeInt32BE(196608, 4); params.copy(m, 8); c.sock.write(m);
    for (;;) { const x = await c.next(); if (x.t === 'R' && x.b.readInt32BE(0) !== 0) throw new Error('auth not trust'); if (x.t === 'Z') break; if (x.t === 'E') throw new Error('startup error'); }
    return c;
  }
  drain() { while (this.buf.length >= 5) { const len = this.buf.readInt32BE(1); if (this.buf.length < 1 + len) return; const msg = { t: String.fromCharCode(this.buf[0]), b: this.buf.subarray(5, 1 + len) }; this.buf = this.buf.subarray(1 + len); const w = this.waiters.shift(); w ? w(msg) : this.q.push(msg); } }
  next(): Promise<{ t: string; b: Buffer }> { const m = this.q.shift(); return m ? Promise.resolve(m) : new Promise((r) => this.waiters.push(r)); }
  lit(v: unknown): string { if (v === null || v === undefined) return 'NULL'; if (Array.isArray(v)) return `ARRAY[${v.map((x) => this.lit(x)).join(',')}]::text[]`; if (typeof v === 'number') return String(v); return `'${String(v).replace(/'/g, "''")}'`; }
  async query(text: string, params: unknown[] = []) {
    const sql = text.replace(/\$(\d+)/g, (_, n) => this.lit(params[Number(n) - 1]));
    const body = Buffer.from(sql + '\0'); const m = Buffer.alloc(5 + body.length); m[0] = 0x51; m.writeInt32BE(4 + body.length, 1); body.copy(m, 5); this.sock.write(m);
    let cols: string[] = []; const rows: Array<Record<string, unknown>> = []; let err: (Error & { code?: string }) | null = null; let rowCount = 0;
    for (;;) {
      const x = await this.next();
      if (x.t === 'T') { const n = x.b.readInt16BE(0); cols = []; let o = 2; for (let i = 0; i < n; i++) { const e = x.b.indexOf(0, o); cols.push(x.b.toString('utf8', o, e)); o = e + 1 + 18; } }
      else if (x.t === 'D') { const n = x.b.readInt16BE(0); let o = 2; const row: Record<string, unknown> = {}; for (let i = 0; i < n; i++) { const l = x.b.readInt32BE(o); o += 4; if (l < 0) row[cols[i]] = null; else { const s = x.b.toString('utf8', o, o + l); o += l; row[cols[i]] = s === 't' ? true : s === 'f' ? false : s; } } rows.push(row); }
      else if (x.t === 'C') { const tag = x.b.toString('utf8', 0, x.b.length - 1); rowCount = Number(tag.split(' ').pop()) || 0; }
      else if (x.t === 'E') { let o = 0; const f: Record<string, string> = {}; while (x.b[o]) { const k = String.fromCharCode(x.b[o]); const e = x.b.indexOf(0, o + 1); f[k] = x.b.toString('utf8', o + 1, e); o = e + 1; } err = Object.assign(new Error(f.M), { code: f.C }); }
      else if (x.t === 'Z') break;
    }
    if (err) throw err;
    return { rows, rowCount: rows.length || rowCount };
  }
  async tx<TOut>(tenantId: string, fn: (c: PgConn) => Promise<TOut>): Promise<TOut> {
    await this.query('BEGIN'); await this.query(`SELECT set_config('app.current_tenant_id', $1, true)`, [tenantId]);
    try { const out = await fn(this); await this.query('COMMIT'); return out; } catch (e) { await this.query('ROLLBACK'); throw e; }
  }
  close() { this.sock.destroy(); }
}

let pass = 0, fail = 0;
const check = (name: string, ok: boolean, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  [' + extra + ']' : ''}`); };
const admin = await PgConn.open('postgres');
const uuid = () => crypto.randomUUID();
const mkTenant = async (label: string) => {
  const uid = uuid(), tid = uuid();
  await admin.query(`INSERT INTO public.users (id, firebase_uid, email) VALUES ($1,$2,$3)`, [uid, 'fb_' + uid, uid + '@t.test']);
  await admin.query(`INSERT INTO public.tenants (id, slug, name, owner_user_id) VALUES ($1,$2,$3,$1::uuid)`.replace('$1::uuid)', '$4)'), [tid, 's-' + tid.slice(0, 8), label, uid]);
  await admin.query(`INSERT INTO public.subscriptions (tenant_id, plan_id, billing_cycle, status) VALUES ($1,'FREE','MONTHLY','ACTIVE')`, [tid]);
  return tid;
};
// Hard claims: tenant, owner account, PROVEN storefront. GSTIN is a soft (recorded, never blocking) claim.
const groupsFor = (tid: string, owner: string, host: string) => [T.trialClaimVariants('tenant', tid), T.trialClaimVariants('owner', owner), T.trialClaimVariants('store', host)];
const input = (tid: string, owner: string, gstin: string, host: string) => { const w = T.buildTrialWindow(); return { tenantId: tid, claimGroups: groupsFor(tid, owner, host), softClaimGroups: [T.trialClaimVariants('gstin', gstin)], planId: 'PRO' as const, startIso: w.startIso, endIso: w.endIso }; };
const runStart = async (conn: PgConn, i: ReturnType<typeof input>, injectFail = false): Promise<string> => {
  try {
    await conn.tx(i.tenantId, async (c) => { await startTrialInTx(c, i); if (injectFail) throw new Error('injected failure after activation, before COMMIT'); });
    return 'STARTED';
  } catch (e) { if (e instanceof T.TrialStartRejected) return e.reason; if (injectFail) return 'INJECTED_ERROR'; throw e; }
};
const sub = async (tid: string) => (await admin.query(`SELECT plan_id, status, notices_sent->>'trial_started' AS started FROM public.subscriptions WHERE tenant_id = $1`, [tid])).rows[0];
const claimsFor = async (tid: string) => Number((await admin.query(`SELECT count(*) AS n FROM public.trial_claims WHERE tenant_id = $1`, [tid])).rows[0].n);

await admin.query('TRUNCATE public.trial_claims'); await admin.query('TRUNCATE public.trial_events'); // scratch DB only: start each run from a clean claims table
console.log('# Real Postgres', (await admin.query('select version() as v')).rows[0].v.split(',')[0]);
const GST = '27AAPFU0939F1ZV';
const A = await mkTenant('A'), B = await mkTenant('B');

// failure injection: error after activation but before COMMIT
const failed = await runStart(await PgConn.open(), input(A, 'ownerA', GST, 'a.myshopify.com'), true);
check('failure injected before COMMIT: error surfaces', failed === 'INJECTED_ERROR');
check('rolled back: A still FREE, no marker', (await sub(A)).plan_id === 'FREE' && (await sub(A)).started === null);
check('rolled back: ZERO claims left reserved for A', (await claimsFor(A)) === 0);
check('another org can still prove and use the same storefront afterwards (nothing left reserved)', (await runStart(await PgConn.open(), input(B, 'ownerB', GST, 'a.myshopify.com'))) === 'STARTED');
// Reset B for the rest
await admin.query(`UPDATE public.subscriptions SET plan_id='FREE', status='ACTIVE', notices_sent='{}' WHERE tenant_id=$1`, [B]);
await admin.query(`DELETE FROM public.trial_claims`);

check('A starts successfully (real SQL)', (await runStart(await PgConn.open(), input(A, 'ownerA', GST, 'a.myshopify.com'))) === 'STARTED');
const sa = await sub(A);
check('A is PRO/TRIALING with UTC marker', sa.plan_id === 'PRO' && sa.status === 'TRIALING' && /Z$/.test(sa.started), JSON.stringify(sa));
check('A holds 4 claims, none contain raw identifiers', (await claimsFor(A)) === 4 && (await admin.query(`SELECT 1 FROM public.trial_claims WHERE claim_key ILIKE '%27aapfu%' OR claim_key ILIKE '%myshopify%'`)).rows.length === 0);
check('duplicate start by A -> ALREADY_ACTIVE', (await runStart(await PgConn.open(), input(A, 'ownerA', GST, 'a.myshopify.com'))) === 'ALREADY_ACTIVE');
check('B proving A\'s storefront -> CLAIM_CONFLICT', (await runStart(await PgConn.open(), input(B, 'ownerB', GST, 'a.myshopify.com'))) === 'CLAIM_CONFLICT');
check('B reusing A\'s owner account -> CLAIM_CONFLICT', (await runStart(await PgConn.open(), input(B, 'ownerA', GST, 'other.myshopify.com'))) === 'CLAIM_CONFLICT');
check('conflict rolled back: B has no claims and is FREE', (await claimsFor(B)) === 0 && (await sub(B)).plan_id === 'FREE');

// concurrency: 20 connections, one tenant
const C = await mkTenant('C');
const conns = await Promise.all(Array.from({ length: 20 }, () => PgConn.open()));
const burst = await Promise.all(conns.map((c) => runStart(c, input(C, 'ownerC', '07AABCU9603R1ZX', 'c.myshopify.com'))));
const tally = burst.reduce((m: Record<string, number>, r) => ((m[r] = (m[r] || 0) + 1), m), {});
check('20 concurrent connections, one tenant -> exactly 1 STARTED', tally.STARTED === 1, JSON.stringify(tally));
check('exactly one marker and 4 claims for C', (await claimsFor(C)) === 4 && (await sub(C)).status === 'TRIALING');

// concurrency: 2 tenants racing for the same GSTIN + store, claims inserted in different natural order
const D = await mkTenant('D'), E = await mkTenant('E');
for (let round = 0; round < 15; round++) {
  await admin.query(`DELETE FROM public.trial_claims WHERE tenant_id IN ($1,$2)`, [D, E]);
  await admin.query(`UPDATE public.subscriptions SET plan_id='FREE', status='ACTIVE', notices_sent='{}' WHERE tenant_id IN ($1,$2)`, [D, E]);
  const g = `24AAACC1206D1Z${round}`; const h = `race${round}.myshopify.com`;
  const [c1, c2] = await Promise.all([PgConn.open(), PgConn.open()]);
  const res = await Promise.all([runStart(c1, input(D, 'ownerD', g, h)), runStart(c2, input(E, 'ownerE', g, h))]);
  if (res.filter((r) => r === 'STARTED').length !== 1) { check(`round ${round}: exactly one winner`, false, res.join(',')); break; }
  if (round === 14) check('15 rounds of 2 tenants racing to prove the same storefront -> always exactly 1 winner, no deadlock', true, res.join(','));
  c1.close(); c2.close();
}
const losers = (await admin.query(`SELECT count(*) AS n FROM public.trial_claims WHERE tenant_id IN ($1,$2)`, [D, E])).rows[0].n;
check('loser holds no claims after each race (final round)', Number(losers) === 4, `claims for D+E = ${losers}`);

// soft GSTIN claim: a typed GSTIN never locks another organisation out
const S = await mkTenant('S');
check('same GSTIN typed by another org, own proven store -> STARTED (soft claim)', (await runStart(await PgConn.open(), input(S, 'ownerS', GST, 's.myshopify.com'))) === 'STARTED');
const gHash = T.trialClaimVariants('gstin', GST)[0];
check('the GSTIN claim stays with its first holder (A); S did not steal or duplicate it', (await admin.query(`SELECT tenant_id FROM public.trial_claims WHERE claim_key = $1`, [gHash])).rows[0]?.tenant_id === A);

// key rotation against the real table
const K1 = process.env.TRIAL_CLAIM_HMAC_KEY!;
const R1 = await mkTenant('R1'), R2 = await mkTenant('R2'), R3 = await mkTenant('R3');
check('rotation: R1 starts under key K1', (await runStart(await PgConn.open(), input(R1, 'ownerR1', '07AAAAA1111A1Z1', 'rot.myshopify.com'))) === 'STARTED');
process.env.TRIAL_CLAIM_HMAC_KEY = 'r'.repeat(44);
process.env.TRIAL_CLAIM_HMAC_KEY_PREVIOUS = K1;
check('rotation: after switching to K2 (+PREVIOUS=K1) the same storefront is STILL blocked', (await runStart(await PgConn.open(), input(R2, 'ownerR2', '07AAAAA1111A1Z1', 'rot.myshopify.com'))) === 'CLAIM_CONFLICT');
check('rotation: a brand-new identity starts and is stored under K2', (await runStart(await PgConn.open(), input(R3, 'ownerR3', '07AAAAA2222A1Z2', 'rot3.myshopify.com'))) === 'STARTED'
  && (await admin.query(`SELECT 1 FROM public.trial_claims WHERE claim_key = $1`, [T.trialClaimVariants('store', 'rot3.myshopify.com')[0]])).rows.length === 1);
delete process.env.TRIAL_CLAIM_HMAC_KEY_PREVIOUS;
check('rotation WARNING demonstrated: dropping PREVIOUS reopens trials for K1-era claims (never remove old keys)', (await runStart(await PgConn.open(), input(R2, 'ownerR2', '07AAAAA1111A1Z1', 'rot.myshopify.com'))) === 'STARTED');
process.env.TRIAL_CLAIM_HMAC_KEY = K1;

// KPI views see the data and carry no PII
const kpi = await admin.query(`SELECT trials_activated FROM public.kpi_trial_funnel`);
check('kpi_trial_funnel counts trials activated through the real path', kpi.rows.reduce((n, r) => n + Number(r.trials_activated), 0) >= 3, JSON.stringify(kpi.rows));
// KPI cohort survives organisation deletion
const cohortNow = async () => (await admin.query(`SELECT COALESCE(SUM(trials_activated),0) AS n, COALESCE(SUM(deleted_before_outcome),0) AS d FROM public.kpi_trial_funnel`)).rows[0];
const before = await cohortNow();
await admin.query(`DELETE FROM public.tenants WHERE id = $1`, [C]);
const after = await cohortNow();
check('deleting an organisation keeps its trial in the KPI cohort (marked deleted_before_outcome)', Number(after.n) === Number(before.n) && Number(after.d) === Number(before.d) + 1, JSON.stringify({ before, after }));
conns.forEach((c) => c.close()); admin.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
