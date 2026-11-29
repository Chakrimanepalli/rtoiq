import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApiApp } from './app.ts';
import { setTokenVerifierForTest } from './auth.ts';
import { getDataStore, resetMemoryStoreForTests } from './store.ts';

const TEST_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

describe('Encrypted Tenant Backups API', () => {
  beforeEach(() => {
    process.env.ENCRYPTION_KEY = TEST_KEY;
    resetMemoryStoreForTests();
    setTokenVerifierForTest(async (token) => {
      if (token === 'tok_seller_a') {
        return {
          uid: 'uid_seller_a',
          email: 'seller-a@urbanloom.in',
          emailVerified: true,
          displayName: 'Seller A',
          authTimeSeconds: Math.floor(Date.now() / 1000) - 60,
          mfaVerified: true,
        };
      }
      if (token === 'tok_seller_b') {
        return {
          uid: 'uid_seller_b',
          email: 'seller-b@otherbrand.in',
          emailVerified: true,
          displayName: 'Seller B',
          authTimeSeconds: Math.floor(Date.now() / 1000) - 60,
          mfaVerified: true,
        };
      }
      throw new Error('Invalid token');
    });
  });

  afterEach(() => {
    setTokenVerifierForTest(null);
  });

  it('creates, lists, restores, and deletes encrypted tenant backups with strict ownership isolation', async () => {
    const app = createApiApp();
    const store = getDataStore();

    // Bootstrap Seller A & B sessions
    const sessA = await request(app)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_seller_a')
      .expect(200);
    const sessB = await request(app)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_seller_b')
      .expect(200);

    const tenantAId = sessA.body.tenant.id as string;
    const tenantBId = sessB.body.tenant.id as string;

    // Session tells the client the FREE plan has no server backups, so it can skip auto backups.
    expect(sessA.body.serverBackupsEnabled).toBe(false);

    // FREE plan cannot create server backups (402)
    await request(app)
      .post('/api/backups')
      .set('Authorization', 'Bearer tok_seller_a')
      .send({
        backupType: 'manual',
        storeName: 'UrbanLoom D2C',
        payload: { orders: [{ orderId: 'ORD-1001', orderValue: 1499 }], reviews: {}, notifications: [] },
      })
      .expect(402);

    // Activate PRO plan for Tenant A via store
    await store.activateSubscriptionPlan({
      tenantId: tenantAId,
      planId: 'PRO',
      billingCycle: 'MONTHLY',
      status: 'ACTIVE',
    });

    const sessAPro = await request(app)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_seller_a')
      .expect(200);
    expect(sessAPro.body.serverBackupsEnabled).toBe(true);

    const createRes = await request(app)
      .post('/api/backups')
      .set('Authorization', 'Bearer tok_seller_a')
      .send({
        backupType: 'manual',
        storeName: 'UrbanLoom D2C',
        payload: {
          storeName: 'UrbanLoom D2C',
          orders: [{ orderId: 'ORD-1001', orderValue: 1499, customerId: 'C001', pincode: '560001' }],
          reviews: { C001: { decision: 'approved' } },
          notifications: [{ id: 'n1', title: 'Alert' }],
          teamMembers: [{ memberId: 'm1', email: 'ops@urbanloom.in' }],
        },
      })
      .expect(201);

    const backup = createRes.body.backup;
    expect(backup.id).toMatch(/^bkp_/);
    expect(backup.checksum_sha256).toHaveLength(64);
    expect(backup.record_counts).toEqual({
      orders: 1,
      reviews: 1,
      notifications: 1,
      team: 1,
    });

    // Listing omits heavy payload and stays strictly scoped to Tenant A
    const listA = await request(app)
      .get('/api/backups')
      .set('Authorization', 'Bearer tok_seller_a')
      .expect(200);
    expect(listA.body.backups).toHaveLength(1);
    expect(listA.body.backups[0].id).toBe(backup.id);
    expect('payload' in listA.body.backups[0]).toBe(false);

    const listB = await request(app)
      .get('/api/backups')
      .set('Authorization', 'Bearer tok_seller_b')
      .expect(200);
    expect(listB.body.backups).toEqual([]);

    // Tenant B cannot fetch, restore, or delete Tenant A's backup
    await request(app)
      .get(`/api/backups/${backup.id}`)
      .set('Authorization', 'Bearer tok_seller_b')
      .set('X-Tenant-Id', tenantBId)
      .expect(404);

    await request(app)
      .delete(`/api/backups/${backup.id}`)
      .set('Authorization', 'Bearer tok_seller_b')
      .expect(404);

    // Tenant A can fetch and restore with safety pre_restore snapshot
    const detailA = await request(app)
      .get(`/api/backups/${backup.id}`)
      .set('Authorization', 'Bearer tok_seller_a')
      .expect(200);
    expect(detailA.body.backup.payload.orders).toHaveLength(1);

    const restoreRes = await request(app)
      .post(`/api/backups/${backup.id}/restore`)
      .set('Authorization', 'Bearer tok_seller_a')
      .send({
        currentSnapshot: {
          storeName: 'UrbanLoom D2C',
          orders: [{ orderId: 'ORD-CURR', orderValue: 500 }],
          reviews: {},
          notifications: [],
        },
      })
      .expect(200);
    expect(restoreRes.body.preRestoreBackup.backup_type).toBe('pre_restore');

    // Delete backup cleanly
    await request(app)
      .delete(`/api/backups/${backup.id}`)
      .set('Authorization', 'Bearer tok_seller_a')
      .expect(200);

    const afterDelete = await request(app)
      .get(`/api/backups/${backup.id}`)
      .set('Authorization', 'Bearer tok_seller_a')
      .expect(404);
    expect(afterDelete.body.error).toBeTruthy();
  });
});
