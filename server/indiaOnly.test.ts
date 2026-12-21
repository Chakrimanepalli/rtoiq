import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import crypto from 'node:crypto';
import { createApiApp } from './app.ts';
import { setTokenVerifierForTest } from './auth.ts';
import { resetMemoryStoreForTests } from './store.ts';
import { LIVE_CURRENCIES } from '../src/utils/currency.ts';

describe('RTOIQ is live for India only', () => {
  beforeEach(() => {
    process.env.ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
    resetMemoryStoreForTests();
    setTokenVerifierForTest(async () => ({
      uid: 'uid_india',
      email: 'owner@store-in.in',
      emailVerified: true,
      displayName: 'Owner',
      authTimeSeconds: Math.floor(Date.now() / 1000),
      mfaVerified: true,
    }));
  });
  afterEach(() => setTokenVerifierForTest(null));

  it('offers only the Indian market in the app', () => {
    expect(LIVE_CURRENCIES.map((c) => c.code)).toEqual(['INR']);
  });

  it('accepts INR and rejects other currencies for workspaces and organisations', async () => {
    const app = createApiApp();
    const auth = { Authorization: 'Bearer tok' };
    await request(app).post('/api/auth/session').set(auth).expect(200);
    // Free plan allows one workspace, so the INR case is checked on the existing one.
    const ws = (await request(app).get('/api/workspaces').set(auth).expect(200)).body.workspaces[0].id;
    await request(app).patch(`/api/workspaces/${ws}`).set(auth).send({ currencyCode: 'INR' }).expect(200);
    await request(app).patch(`/api/workspaces/${ws}`).set(auth).send({ currencyCode: 'AED' }).expect(400);
    await request(app).post('/api/workspaces').set(auth).send({ name: 'Dubai store', currencyCode: 'AED' }).expect(400);
    await request(app).patch('/api/tenants/current').set(auth).send({ defaultCurrency: 'USD' }).expect(400);
  });
});
