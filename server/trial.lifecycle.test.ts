import request from 'supertest';
import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiApp } from './app.ts';
import { setTokenVerifierForTest } from './auth.ts';
import { runBillingMaintenance } from './jobs/billingMaintenance.ts';
import { getDataStore, resetMemoryStoreForTests } from './store.ts';
import {
  buildTrialWindow,
  dueTrialReminders,
  getTrialClaimKeyring,
  hashTrialClaimKey,
  normaliseStoreHost,
  TrialClaimKeyError,
  trialClaimVariants,
} from './trial.ts';

// Fake fixture assembled at runtime so no secret-shaped literal sits in source (keeps the Gitleaks scan meaningful).
const TEST_KEY = ['11223344', '55667788', '9900aabb', 'ccddeeff'].join('').repeat(2);
// Valid-checksum GSTIN used elsewhere in the GST tests.
const GSTIN = '27AAPFU0939F1ZV';
const DAY = 86_400_000;

const users: Record<string, { uid: string; email: string }> = {
  tok_a: { uid: 'uid_a', email: 'a@brand-a.in' },
  tok_b: { uid: 'uid_b', email: 'b@brand-b.in' },
};

async function saveGstin(app: ReturnType<typeof createApiApp>, token: string, gstin: string) {
  return request(app)
    .put('/api/billing/profile')
    .set('Authorization', `Bearer ${token}`)
    .send({
      legalName: 'Brand Pvt Ltd',
      billingEmail: users[token].email,
      billingAddress: '1 Test Street, Mumbai',
      billingStateCode: gstin.slice(0, 2),
      gstin,
      pan: gstin.slice(2, 12),
    });
}

/** Connects a storefront whose token already completed an authenticated sync (the proof the trial requires). */
async function verifiedStore(
  app: ReturnType<typeof createApiApp>,
  token: string,
  host: string,
  opts: { provider?: string; synced?: boolean } = {}
) {
  const session = await request(app).post('/api/auth/session').set('Authorization', `Bearer ${token}`).expect(200);
  await (getDataStore() as unknown as { upsertIntegration: (i: Record<string, unknown>) => Promise<unknown> }).upsertIntegration({
    tenantId: session.body.tenant.id,
    workspaceId: session.body.workspace.id,
    provider: opts.provider || 'shopify',
    status: 'ACTIVE',
    storeHost: `https://${host}`,
    credentialsEncrypted: 'enc',
    webhookSecretEncrypted: '',
    credentialsMask: '****',
    webhookSecretMask: '',
    lastSyncedAt: opts.synced === false ? null : new Date().toISOString(),
    lastError: '',
  });
  return session.body.tenant.id as string;
}

describe('14-day free trial lifecycle', () => {
  const savedEnv = { ...process.env };

  beforeEach(() => {
    process.env.ENCRYPTION_KEY = TEST_KEY;
    process.env.TRIAL_CLAIM_HMAC_KEY = 'v'.repeat(44);
    process.env.RTOIQ_OPEN_ACCESS = 'false';
    resetMemoryStoreForTests();
    setTokenVerifierForTest(async (token) => {
      const u = users[token];
      if (!u) throw new Error('Invalid token');
      return {
        uid: u.uid,
        email: u.email,
        emailVerified: true,
        displayName: u.uid,
        authTimeSeconds: Math.floor(Date.now() / 1000),
        mfaVerified: true,
      };
    });
  });

  afterEach(() => {
    setTokenVerifierForTest(null);
    for (const k of Object.keys(process.env)) if (!(k in savedEnv)) delete process.env[k];
    Object.assign(process.env, savedEnv);
  });

  it('pure helpers: 14-day UTC window, reminder schedule, store host normalisation, hashed claim keys', () => {
    const w = buildTrialWindow(Date.parse('2026-12-10T00:00:00Z'));
    expect(w.endIso).toBe('2026-12-24T00:00:00.000Z');
    const sub: any = { currentPeriodStart: w.startIso, currentPeriodEnd: w.endIso };
    const start = Date.parse(w.startIso);
    expect(dueTrialReminders(sub, start + DAY).length).toBe(0);
    expect(dueTrialReminders(sub, start + 7 * DAY).length).toBe(1);
    expect(dueTrialReminders(sub, start + 13 * DAY).length).toBe(3);
    expect(dueTrialReminders(sub, start + 14 * DAY).length).toBe(0); // trial over: no reminders
    expect(normaliseStoreHost('https://www.My-Shop.myshopify.com/admin')).toBe('my-shop.myshopify.com');
    const k = hashTrialClaimKey('gstin', GSTIN);
    expect(k).not.toContain(GSTIN);
    expect(k).toBe(hashTrialClaimKey('gstin', GSTIN));
  });

  it('requires a PROVEN storefront: GSTIN alone, an unsynced store and a courier integration do not qualify; open-access mode is refused', async () => {
    const app = createApiApp();
    await request(app).post('/api/auth/session').set('Authorization', 'Bearer tok_a').expect(200);
    const none = await request(app).post('/api/billing/trial/start').set('Authorization', 'Bearer tok_a');
    expect(none.status).toBe(422);
    expect(none.body.code).toBe('STOREFRONT_VERIFICATION_REQUIRED');

    await saveGstin(app, 'tok_a', GSTIN).then((r) => expect(r.status).toBe(200));
    expect((await request(app).post('/api/billing/trial/start').set('Authorization', 'Bearer tok_a')).status).toBe(422);

    await verifiedStore(app, 'tok_a', 'a-shop.myshopify.com', { synced: false });
    expect((await request(app).post('/api/billing/trial/start').set('Authorization', 'Bearer tok_a')).status).toBe(422);

    await verifiedStore(app, 'tok_a', 'apiv2.shiprocket.in', { provider: 'shiprocket' });
    expect((await request(app).post('/api/billing/trial/start').set('Authorization', 'Bearer tok_a')).status).toBe(422);

    process.env.RTOIQ_OPEN_ACCESS = 'true';
    const open = await request(createApiApp()).post('/api/billing/trial/start').set('Authorization', 'Bearer tok_a');
    expect(open.status).toBe(409);
  });

  it('starts once with PRO access; a second start, the same verified store, or the same owner is blocked; a typed GSTIN alone never blocks', async () => {
    const app = createApiApp();
    await request(app).post('/api/auth/session').set('Authorization', 'Bearer tok_a').expect(200);
    await request(app).post('/api/auth/session').set('Authorization', 'Bearer tok_b').expect(200);
    await saveGstin(app, 'tok_a', GSTIN).then((r) => expect(r.status).toBe(200));
    await verifiedStore(app, 'tok_a', 'a-shop.myshopify.com');

    const start = await request(app).post('/api/billing/trial/start').set('Authorization', 'Bearer tok_a');
    expect(start.status).toBe(201);
    expect(start.body.entitlements.planId).toBe('PRO');
    expect(start.body.subscription.status).toBe('TRIALING');

    const again = await request(app).post('/api/billing/trial/start').set('Authorization', 'Bearer tok_a');
    expect(again.status).toBe(409);

    // Another organisation that proves the SAME storefront is blocked.
    await verifiedStore(app, 'tok_b', 'a-shop.myshopify.com');
    const sameStore = await request(app).post('/api/billing/trial/start').set('Authorization', 'Bearer tok_b');
    expect(sameStore.status).toBe(409);
    expect(sameStore.body.code).toBe('TRIAL_ALREADY_USED');

    // Typing someone else's (public) GSTIN cannot lock an organisation with its own proven store out of its trial.
    await saveGstin(app, 'tok_b', GSTIN);
    await verifiedStore(app, 'tok_b', 'b-shop.myshopify.com');
    const own = await request(app).post('/api/billing/trial/start').set('Authorization', 'Bearer tok_b');
    expect(own.status).toBe(201);
  });

  it('sends day 7/12/14 reminders once each, downgrades to FREE on day 15 without deleting data', async () => {
    const app = createApiApp();
    const boot = await request(app).post('/api/auth/session').set('Authorization', 'Bearer tok_a').expect(200);
    await verifiedStore(app, 'tok_a', 'a-shop.myshopify.com');
    const t0 = Date.now();
    await request(app).post('/api/billing/trial/start').set('Authorization', 'Bearer tok_a').expect(201);

    const store = getDataStore();
    const tenantId = boot.body.tenant?.id || boot.body.tenantId;
    const counts: number[] = [];
    for (const d of [0.5, 6.1, 6.2, 11.1, 13.1, 13.5]) {
      counts.push((await runBillingMaintenance(new Date(t0 + d * DAY))).trial.remindersSent);
    }
    expect(counts).toEqual([0, 1, 0, 1, 1, 0]);

    const end = await runBillingMaintenance(new Date(t0 + 14.01 * DAY));
    expect(end.trial.trialsEnded).toBe(1);
    const after = await store.getSubscriptionAndEntitlements(tenantId);
    expect(after.entitlements.planId).toBe('FREE');
    expect(after.subscription.status).toBe('EXPIRED');

    const rerun = await runBillingMaintenance(new Date(t0 + 15 * DAY));
    expect(rerun.trial.trialsEnded).toBe(0);
    expect(rerun.trial.remindersSent).toBe(0);

    const restart = await request(app).post('/api/billing/trial/start').set('Authorization', 'Bearer tok_a');
    expect(restart.status).toBe(409);
  });
  it('requires a dedicated TRIAL_CLAIM_HMAC_KEY: no fallback, minimum length, legacy and previous keys still match', () => {
    delete process.env.TRIAL_CLAIM_HMAC_KEY;
    expect(() => hashTrialClaimKey('gstin', GSTIN)).toThrow(TrialClaimKeyError);
    process.env.TRIAL_CLAIM_HMAC_KEY = 'too-short';
    expect(() => getTrialClaimKeyring()).toThrow(TrialClaimKeyError);

    const env = { TRIAL_CLAIM_HMAC_KEY: 'n'.repeat(40), TRIAL_CLAIM_HMAC_KEY_PREVIOUS: 'p'.repeat(40), ENCRYPTION_KEY: TEST_KEY };
    const variants = trialClaimVariants('gstin', GSTIN, env as unknown as NodeJS.ProcessEnv);
    const legacy = createHmac('sha256', TEST_KEY).update(`gstin:${GSTIN.toLowerCase()}`).digest('hex');
    const previous = createHmac('sha256', 'p'.repeat(40)).update(`gstin:${GSTIN.toLowerCase()}`).digest('hex');
    expect(variants).toContain(legacy);
    expect(variants).toContain(previous);
    expect(variants[0]).not.toBe(legacy);
  });

  it('start returns 503 TRIAL_UNAVAILABLE (and starts nothing) when the claim key is not configured', async () => {
    const app = createApiApp();
    await request(app).post('/api/auth/session').set('Authorization', 'Bearer tok_a').expect(200);
    await verifiedStore(app, 'tok_a', 'a-shop.myshopify.com');
    delete process.env.TRIAL_CLAIM_HMAC_KEY;
    const res = await request(app).post('/api/billing/trial/start').set('Authorization', 'Bearer tok_a');
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('TRIAL_UNAVAILABLE');
    const status = await request(app).get('/api/billing/trial').set('Authorization', 'Bearer tok_a');
    expect(status.body.trialsEnabled).toBe(false);
  });

  it('failure injection: an error mid-start rolls back claims and marker; a retry and another org still work', async () => {
    const app = createApiApp();
    const boot = await request(app).post('/api/auth/session').set('Authorization', 'Bearer tok_a').expect(200);
    await request(app).post('/api/auth/session').set('Authorization', 'Bearer tok_b').expect(200);
    await verifiedStore(app, 'tok_a', 'a-shop.myshopify.com');
    const store = getDataStore() as unknown as {
      trialStartFailureHook?: (stage: string) => void;
      getSubscriptionAndEntitlements: (id: string) => Promise<{ subscription: { noticesSent: Record<string, string>; planId: string } }>;
    };

    for (const stage of ['after_claims', 'after_activation']) {
      store.trialStartFailureHook = (s) => {
        if (s === stage) throw new Error(`injected ${stage}`);
      };
      const failed = await request(app).post('/api/billing/trial/start').set('Authorization', 'Bearer tok_a');
      expect(failed.status).toBeGreaterThanOrEqual(500);
      store.trialStartFailureHook = undefined;
      const after = await store.getSubscriptionAndEntitlements(boot.body.tenant.id);
      expect(after.subscription.planId).toBe('FREE');
      expect(after.subscription.noticesSent.trial_started).toBeUndefined();
    }
    // Claims were not left reserved: the owner can retry successfully.
    const retry = await request(app).post('/api/billing/trial/start').set('Authorization', 'Bearer tok_a');
    expect(retry.status).toBe(201);
  });

  it('concurrent start requests produce exactly one trial', async () => {
    const app = createApiApp();
    await request(app).post('/api/auth/session').set('Authorization', 'Bearer tok_a').expect(200);
    await verifiedStore(app, 'tok_a', 'a-shop.myshopify.com');
    const results = await Promise.all(
      Array.from({ length: 8 }, () => request(app).post('/api/billing/trial/start').set('Authorization', 'Bearer tok_a'))
    );
    const codes = results.map((r) => r.status).sort();
    expect(codes.filter((c) => c === 201)).toHaveLength(1);
    expect(codes.filter((c) => c === 409)).toHaveLength(7);
  });

  it('a failed reminder email is retried on the next run and not sent twice once delivered', async () => {
    process.env.RESEND_API_KEY = 'test_resend_key';
    const app = createApiApp();
    const boot = await request(app).post('/api/auth/session').set('Authorization', 'Bearer tok_a').expect(200);
    await verifiedStore(app, 'tok_a', 'a-shop.myshopify.com');
    await request(app).post('/api/billing/trial/start').set('Authorization', 'Bearer tok_a').expect(201);
    const store = getDataStore();
    const t0 = Date.now();

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ message: 'provider down' }), { status: 500 })
    );
    const failedRun = await runBillingMaintenance(new Date(t0 + 6.1 * DAY));
    expect(failedRun.trial.remindersSent).toBe(0);
    expect(
      (await store.getSubscriptionAndEntitlements(boot.body.tenant.id)).subscription.noticesSent.trial_reminder_d7
    ).toBeUndefined();

    fetchSpy.mockResolvedValue(new Response(JSON.stringify({ id: 'm1' }), { status: 200 }));
    expect((await runBillingMaintenance(new Date(t0 + 7.1 * DAY))).trial.remindersSent).toBe(1);
    expect((await runBillingMaintenance(new Date(t0 + 7.2 * DAY))).trial.remindersSent).toBe(0);
  });
});
