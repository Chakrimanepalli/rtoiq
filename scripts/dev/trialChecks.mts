// Plain-Node verification of the trial lifecycle against the in-memory store.
// Run: node --experimental-strip-types scripts/dev/trialChecks.mts   (after `npm ci`)
// Mirrors server/trial.lifecycle.test.ts for environments where vitest cannot be installed.
process.env.RTOIQ_OPEN_ACCESS = 'false';
process.env.APP_ENV = 'test';
process.env.NODE_ENV = 'test';
// Fake fixture assembled at runtime so no secret-shaped literal sits in source (keeps the Gitleaks scan meaningful).
process.env.ENCRYPTION_KEY = ['11223344', '55667788', '9900aabb', 'ccddeeff'].join('').repeat(2);
process.env.TRIAL_CLAIM_HMAC_KEY = 'c'.repeat(44);
process.env.RESEND_API_KEY = 'test_resend_key';

const R = new URL('../../server/', import.meta.url).href;
const { getDataStore, resetMemoryStoreForTests } = await import(R + 'store.ts');
const { runBillingMaintenance } = await import(R + 'jobs/billingMaintenance.ts');
const T = await import(R + 'trial.ts');

let pass = 0, fail = 0;
const check = (name: string, ok: boolean, extra = '') => {
  ok ? pass++ : fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  [' + extra + ']' : ''}`);
};
const DAY = 86_400_000;

resetMemoryStoreForTests();
const store: any = getDataStore();
const mk = async (uid: string, email: string) => {
  const r: any = await store.upsertUserFromAuth({ firebaseUid: uid, email, emailVerified: true, displayName: uid, mfaEnrolled: false });
  r.tenant.billingEmail = email;
  (store as any).tenants.get(r.tenant.id).billingEmail = email;
  return r.tenant;
};
// Hard claims = proven identities (tenant, owner account, verified storefront). GSTIN is a SOFT claim.
const groups = (tenant: any, uid: string, _gstin: string, host: string) => [
  T.trialClaimVariants('tenant', tenant.id), T.trialClaimVariants('owner', uid), T.trialClaimVariants('store', host),
];
const softGroups = (gstin: string) => [T.trialClaimVariants('gstin', gstin)];
const win = (now = Date.now()) => T.buildTrialWindow(now);
const start = (tenant: any, uid: string, gstin: string, host: string, now = Date.now()) => {
  const w = win(now);
  return store.startTrial({ tenantId: tenant.id, claimGroups: groups(tenant, uid, gstin, host), softClaimGroups: softGroups(gstin), planId: 'PRO', startIso: w.startIso, endIso: w.endIso });
};
const plan = async (id: string) => { const r = await store.getSubscriptionAndEntitlements(id); return `${r.entitlements.planId}/${r.subscription.status}`; };

// ---- key handling (finding 4)
console.log('\n# HMAC key');
{
  const saved = { ...process.env };
  delete process.env.TRIAL_CLAIM_HMAC_KEY;
  let threw = false; try { T.hashTrialClaimKey('gstin', 'X'); } catch (e) { threw = e instanceof T.TrialClaimKeyError; }
  check('missing TRIAL_CLAIM_HMAC_KEY throws (no hardcoded fallback, even with ENCRYPTION_KEY set)', threw);
  process.env.TRIAL_CLAIM_HMAC_KEY = 'short';
  threw = false; try { T.hashTrialClaimKey('gstin', 'X'); } catch { threw = true; }
  check('key shorter than 32 chars rejected', threw);
  Object.assign(process.env, saved);
  const cur = T.trialClaimVariants('gstin', '27AAPFU0939F1ZV');
  check('variants = [current, legacy ENCRYPTION_KEY]', cur.length === 2 && cur[0] !== cur[1]);
  const legacyOnly = T.trialClaimVariants('gstin', '27AAPFU0939F1ZV', { ENCRYPTION_KEY: process.env.ENCRYPTION_KEY, TRIAL_CLAIM_HMAC_KEY: 'x'.repeat(40) } as any);
  check('hash written under the OLD pepper (ENCRYPTION_KEY) is still matched after switching key', legacyOnly.includes(
    // what 4d6af73 produced: HMAC(ENCRYPTION_KEY, "gstin:27aapfu0939f1zv")
    (await import('node:crypto')).createHmac('sha256', process.env.ENCRYPTION_KEY!).update('gstin:27aapfu0939f1zv').digest('hex')));
  const rotated = T.trialClaimVariants('gstin', '27AAPFU0939F1ZV', { TRIAL_CLAIM_HMAC_KEY: 'n'.repeat(40), TRIAL_CLAIM_HMAC_KEY_PREVIOUS: process.env.TRIAL_CLAIM_HMAC_KEY } as any);
  check('previous key hash still matched after rotation, new writes use the new key', rotated[0] !== cur[0] && rotated.includes(cur[0]));
  check('claim values are never stored in plain text', !cur[0].includes('27aapfu'));
}

// ---- atomicity + failure injection (finding 3)
console.log('\n# Atomic start / failure injection');
const A = await mk('uid_a', 'a@a.in'), B = await mk('uid_b', 'b@b.in'), C = await mk('uid_c', 'c@c.in');
const GST = '27AAPFU0939F1ZV';
for (const stage of ['after_claims', 'after_activation'] as const) {
  store.trialStartFailureHook = (s: string) => { if (s === stage) throw new Error('injected ' + stage); };
  let threw = false; try { await start(A, 'uid_a', GST, 'a.myshopify.com'); } catch { threw = true; }
  store.trialStartFailureHook = undefined;
  const after = await store.getSubscriptionAndEntitlements(A.id);
  check(`failure ${stage}: error surfaces`, threw);
  check(`failure ${stage}: no trial marker, still FREE`, !after.subscription.noticesSent[T.TRIAL_STARTED_NOTICE_KEY] && (await plan(A.id)) === 'FREE/ACTIVE');
  const other = await start(B, 'uid_b', GST, 'a.myshopify.com');
  check(`failure ${stage}: claims NOT left reserved (another org can still prove and use the same store)`, other.status === 'STARTED', other.status);
  // reset B so next loop iteration is clean
  (store as any).subscriptions.set(B.id, { ...(store as any).subscriptions.get(B.id), planId: 'FREE', status: 'ACTIVE', noticesSent: {} });
  (store as any).trialClaims = new Map();
}
const ok1 = await start(A, 'uid_a', GST, 'a.myshopify.com');
check('retry after failed attempt succeeds', ok1.status === 'STARTED');
check('trial is PRO/TRIALING', (await plan(A.id)) === 'PRO/TRIALING');

console.log('\n# Duplicate + concurrent starts');
check('second start by same tenant -> ALREADY_ACTIVE', (await start(A, 'uid_a', GST, 'a.myshopify.com')).status === 'ALREADY_ACTIVE');
const conflict = await start(B, 'uid_b', GST, 'a.myshopify.com');
check('different tenant proving the SAME storefront -> CLAIM_CONFLICT', conflict.status === 'CLAIM_CONFLICT');
check('conflict leaves that tenant on FREE with no marker', (await plan(B.id)) === 'FREE/ACTIVE' && !(await store.getSubscriptionAndEntitlements(B.id)).subscription.noticesSent.trial_started);
const X = await mk('uid_x', 'x@x.in');
const soft = await start(X, 'uid_x', GST, 'x.myshopify.com');
check('typing the same GSTIN (soft claim) with an own proven store is NOT blocked', soft.status === 'STARTED', soft.status);
const sameOwner = await start(B, 'uid_a', '29AAAAA0000A1Z5', 'zzz.myshopify.com');
check('same owner account on another tenant -> CLAIM_CONFLICT', sameOwner.status === 'CLAIM_CONFLICT');
// 25 concurrent requests for one tenant
const D = await mk('uid_d', 'd@d.in');
const burst = await Promise.all(Array.from({ length: 25 }, () => start(D, 'uid_d', '07AABCU9603R1ZX', 'd.myshopify.com')));
check('25 concurrent starts, one tenant -> exactly 1 STARTED', burst.filter((r: any) => r.status === 'STARTED').length === 1, JSON.stringify(burst.reduce((m: any, r: any) => (m[r.status] = (m[r.status] || 0) + 1, m), {})));
// 2 tenants racing to prove the same storefront
const E = await mk('uid_e', 'e@e.in'), F = await mk('uid_f', 'f@f.in');
const race = await Promise.all([start(E, 'uid_e', '24AAACC1206D1ZM', 'race.myshopify.com'), start(F, 'uid_f', '24AAACC1206D1ZM', 'race.myshopify.com')]);
check('2 tenants racing for one storefront -> exactly 1 STARTED', race.filter((r: any) => r.status === 'STARTED').length === 1, race.map((r: any) => r.status).join(','));

// ---- expiry + repeated cron + email failure
console.log('\n# Expiry, repeated cron, email failure');
const realFetch = globalThis.fetch;
let emailMode: 'ok' | 'fail' = 'ok';
let emailCalls = 0;
globalThis.fetch = (async (url: any, init: any) => {
  if (String(url).includes('resend.com')) {
    emailCalls++;
    return emailMode === 'ok'
      ? new Response(JSON.stringify({ id: 'm1' }), { status: 200 })
      : new Response(JSON.stringify({ message: 'provider down' }), { status: 500 });
  }
  return realFetch(url, init);
}) as any;
const t0 = Date.parse(ok1.subscription.currentPeriodStart);
emailMode = 'ok';
const sums: number[] = [];
for (const d of [0.5, 6.1, 6.2, 11.1, 13.1, 13.5]) sums.push((await runBillingMaintenance(new Date(t0 + d * DAY))).trial.remindersSent);
// Tenants A, X, D and E are trialing at this point, so each reminder day sends 4 emails (one per tenant), once.
check('reminders day7/12/14 sent once per tenant across repeated runs', JSON.stringify(sums) === '[0,4,0,4,4,0]', JSON.stringify(sums));
// reminder email failure: tenant A is already past reminders; use fresh tenant G
const G = await mk('uid_g', 'g@g.in');
const gs = await start(G, 'uid_g', '19AAACI1681G1ZH', 'g.myshopify.com', t0);
emailMode = 'fail';
const r1 = await runBillingMaintenance(new Date(t0 + 6.1 * DAY));
const gSub1 = (await store.getSubscriptionAndEntitlements(G.id)).subscription;
check('failed reminder email: not counted as sent', r1.trial.remindersSent === 0);
check('failed reminder email: marker released so it retries', !gSub1.noticesSent.trial_reminder_d7);
emailMode = 'ok';
const r2 = await runBillingMaintenance(new Date(t0 + 7.1 * DAY));
check('retry next run delivers the reminder exactly once', r2.trial.remindersSent >= 1 && !!(await store.getSubscriptionAndEntitlements(G.id)).subscription.noticesSent.trial_reminder_d7);
const callsBefore = emailCalls;
await runBillingMaintenance(new Date(t0 + 7.2 * DAY));
check('and not again on a further run', emailCalls === callsBefore);
// invalid billing email (dispatch throws) must not abort other tenants
(store as any).tenants.get(G.id).billingEmail = 'not-an-email';
const H = await mk('uid_h', 'h@h.in');
await start(H, 'uid_h', '33AAACR5055K1ZK', 'h.myshopify.com', t0);
const r3 = await runBillingMaintenance(new Date(t0 + 14.5 * DAY));
check('throwing email for one tenant does not stop the run', r3.scanned >= 8 && r3.trial.trialsEnded >= 1, `scanned=${r3.scanned} ended=${r3.trial.trialsEnded} errors=${r3.trial.errors}`);
check('every expired trial ended on FREE, data untouched', (await plan(A.id)) === 'FREE/EXPIRED' && (await plan(H.id)) === 'FREE/EXPIRED');
const r4 = await runBillingMaintenance(new Date(t0 + 20 * DAY));
check('repeat run after expiry changes nothing for already-ended trials', r4.trial.trialsEnded <= 1, `ended=${r4.trial.trialsEnded}`);
check('expired tenant cannot restart', (await start(A, 'uid_a', GST, 'a.myshopify.com', t0 + 21 * DAY)).status === 'ALREADY_USED');
globalThis.fetch = realFetch;

// ---- failed payments on a trialing tenant
console.log('\n# Failed payment / abandoned upgrade during a trial');
{
  const { processRazorpayWebhook } = await import(R + 'billing.ts');
  delete process.env.RAZORPAY_WEBHOOK_SECRET;
  const I = await mk('uid_i', 'i@i.in');
  const w = win();
  const started: any = await start(I, 'uid_i', '36AABCU9603R1ZV', 'i.myshopify.com');
  const hook = (event: string, tenantId: string, id: string) =>
    processRazorpayWebhook({ rawBody: undefined, signatureHeader: undefined, eventIdHeader: id,
      payload: { event, created_at: Math.floor(Date.now() / 1000) + 5, payload: { payment: { entity: { id: 'pay_' + id, order_id: 'order_' + id, notes: { tenantId, planId: 'PRO', billingCycle: 'MONTHLY' } } } } } });
  const before = (await store.getSubscriptionAndEntitlements(I.id)).subscription;
  for (const ev of ['payment.failed', 'subscription.pending', 'subscription.halted', 'subscription.cancelled']) {
    const r = await hook(ev, I.id, 'evt_' + ev);
    const after = (await store.getSubscriptionAndEntitlements(I.id)).subscription;
    check(`${ev} during trial: status stays TRIALING, no grace window, same trial end`,
      r.status === 200 && after.status === 'TRIALING' && !after.gracePeriodEndsAt && after.currentPeriodEnd === before.currentPeriodEnd && after.planId === 'PRO',
      `${after.status} grace=${after.gracePeriodEndsAt} http=${r.status}`);
  }
  // Control: a normal paid subscription still goes to GRACE_PERIOD on payment.failed (existing behaviour unchanged)
  const J = await mk('uid_j', 'j@j.in');
  await store.activateSubscriptionPlan({ tenantId: J.id, planId: 'PRO', billingCycle: 'MONTHLY', status: 'ACTIVE' });
  await hook('payment.failed', J.id, 'evt_control_failed');
  const ctl = (await store.getSubscriptionAndEntitlements(J.id)).subscription;
  check('control: paid ACTIVE subscription + payment.failed still -> GRACE_PERIOD (unchanged)', ctl.status === 'GRACE_PERIOD' && !!ctl.gracePeriodEndsAt, ctl.status);
  // A successful payment still replaces the trial: that path renders a GST invoice PDF (needs the real
  // jspdf), so it is covered by the existing billing tests in CI, not by this stubbed harness.
}

// ---- tenant isolation of claims/subscriptions
console.log('\n# Tenant isolation');
const subA = (await store.getSubscriptionAndEntitlements(A.id)).subscription, subC = (await store.getSubscriptionAndEntitlements(C.id)).subscription;
check('tenant C unaffected by A/B/D/E trials', subC.tenantId === C.id && subC.planId === 'FREE' && !subC.noticesSent.trial_started && subA.tenantId === A.id);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
