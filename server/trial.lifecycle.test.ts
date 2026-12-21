import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApiApp } from './app.ts';
import { setTokenVerifierForTest } from './auth.ts';
import { runBillingMaintenance } from './jobs/billingMaintenance.ts';
import { getDataStore, resetMemoryStoreForTests } from './store.ts';
import { buildTrialWindow, dueTrialReminders, hashTrialClaimKey, normaliseStoreHost } from './trial.ts';

const TEST_KEY = '11223344556677889900aabbccddeeff11223344556677889900aabbccddeeff';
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

describe('14-day free trial lifecycle', () => {
  const savedEnv = { ...process.env };

  beforeEach(() => {
    process.env.ENCRYPTION_KEY = TEST_KEY;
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
    const sub = { currentPeriodStart: w.startIso, currentPeriodEnd: w.endIso };
    const start = Date.parse(w.startIso);
    expect(dueTrialReminders(sub, start + DAY).length).toBe(0);
    expect(dueTrialReminders(sub, start + 7 * DAY).length).toBe(1);
    expect(dueTrialReminders(sub, start + 13 * DAY).length).toBe(3);
    expect(normaliseStoreHost('https://www.My-Shop.myshopify.com/admin')).toBe('my-shop.myshopify.com');
    const k = hashTrialClaimKey('gstin', GSTIN);
    expect(k).not.toContain(GSTIN);
    expect(k).toBe(hashTrialClaimKey('gstin', GSTIN));
  });

  it('refuses to start without organisation identity (GSTIN or store), and in open-access mode', async () => {
    const app = createApiApp();
    await request(app).post('/api/auth/session').set('Authorization', 'Bearer tok_a').expect(200);
    const res = await request(app).post('/api/billing/trial/start').set('Authorization', 'Bearer tok_a');
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('ORGANISATION_IDENTITY_REQUIRED');

    process.env.RTOIQ_OPEN_ACCESS = 'true';
    const open = await request(createApiApp()).post('/api/billing/trial/start').set('Authorization', 'Bearer tok_a');
    expect(open.status).toBe(409);
  });

  it('starts once with PRO access, blocks a second start and a second organisation reusing the GSTIN', async () => {
    const app = createApiApp();
    await request(app).post('/api/auth/session').set('Authorization', 'Bearer tok_a').expect(200);
    await request(app).post('/api/auth/session').set('Authorization', 'Bearer tok_b').expect(200);
    await saveGstin(app, 'tok_a', GSTIN).then((r) => expect(r.status).toBe(200));

    const start = await request(app).post('/api/billing/trial/start').set('Authorization', 'Bearer tok_a');
    expect(start.status).toBe(201);
    expect(start.body.entitlements.planId).toBe('PRO');
    expect(start.body.subscription.status).toBe('TRIALING');

    const again = await request(app).post('/api/billing/trial/start').set('Authorization', 'Bearer tok_a');
    expect(again.status).toBe(409);

    await saveGstin(app, 'tok_b', GSTIN);
    const other = await request(app).post('/api/billing/trial/start').set('Authorization', 'Bearer tok_b');
    expect(other.status).toBe(409);
    expect(other.body.code).toBe('TRIAL_ALREADY_USED');
  });

  it('sends day 7/12/14 reminders once each, downgrades to FREE on day 15 without deleting data', async () => {
    const app = createApiApp();
    const boot = await request(app).post('/api/auth/session').set('Authorization', 'Bearer tok_a').expect(200);
    await saveGstin(app, 'tok_a', GSTIN);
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
});
