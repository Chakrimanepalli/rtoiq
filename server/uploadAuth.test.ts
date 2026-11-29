import request from 'supertest';
import { afterEach, beforeEach, describe, it } from 'vitest';
import { createApiApp } from './app.ts';
import { setTokenVerifierForTest } from './auth.ts';
import { resetMemoryStoreForTests } from './store.ts';

const TEST_KEY = 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';

// Every route that stores or imports order data must refuse anyone who is not signed in.
const WRITE_ROUTES: Array<['post' | 'put' | 'patch' | 'delete', string]> = [
  ['post', '/api/backups'],
  ['post', '/api/risk/sync-index'],
  ['post', '/api/alerts/email'],
  ['post', '/api/integrations/shopify/sync'],
  ['post', '/api/integrations/woocommerce/sync'],
  ['post', '/api/tenants'],
  ['delete', '/api/account'],
];

describe('Uploads require a signed-in account', () => {
  beforeEach(() => {
    process.env.ENCRYPTION_KEY = TEST_KEY;
    resetMemoryStoreForTests();
    setTokenVerifierForTest(async () => {
      throw new Error('invalid token');
    });
  });

  afterEach(() => setTokenVerifierForTest(null));

  for (const [method, path] of WRITE_ROUTES) {
    it(`anonymous ${method.toUpperCase()} ${path} -> 401`, async () => {
      const app = createApiApp();
      await request(app)[method](path)
        .set('Content-Type', 'application/json')
        .send({ orders: [{ orderId: 'X-1', orderValue: 10 }] })
        .expect(401);
    });

    it(`forged token ${method.toUpperCase()} ${path} -> 401`, async () => {
      const app = createApiApp();
      await request(app)[method](path)
        .set('Authorization', 'Bearer forged-token')
        .set('Content-Type', 'application/json')
        .send({ orders: [{ orderId: 'X-1', orderValue: 10 }] })
        .expect(401);
    });
  }
});
