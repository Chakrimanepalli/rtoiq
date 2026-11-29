import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApiApp } from './app.ts';
import { setTokenVerifierForTest, type VerifiedTokenPayload } from './auth.ts';
import { getDataStore, resetMemoryStoreForTests } from './store.ts';

const TEST_KEY = 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';

describe('Security: Authentication, Tenant Isolation & RBAC', () => {
  beforeEach(() => {
    process.env.ENCRYPTION_KEY = TEST_KEY;
    resetMemoryStoreForTests();

    const nowSec = Math.floor(Date.now() / 1000);
    const tokenMap: Record<string, VerifiedTokenPayload> = {
      tok_owner_a: {
        uid: 'uid_owner_a',
        email: 'owner-a@brand1.in',
        emailVerified: true,
        displayName: 'Owner A',
        authTimeSeconds: nowSec,
        mfaVerified: true,
      },
      tok_owner_a_nomfa: {
        uid: 'uid_owner_a',
        email: 'owner-a@brand1.in',
        emailVerified: true,
        displayName: 'Owner A',
        authTimeSeconds: nowSec,
        mfaVerified: false,
      },
      tok_owner_a_old: {
        uid: 'uid_owner_a',
        email: 'owner-a@brand1.in',
        emailVerified: true,
        displayName: 'Owner A',
        authTimeSeconds: nowSec - 3600,
        mfaVerified: true,
      },
      tok_admin_a: {
        uid: 'uid_admin_a',
        email: 'admin-a@brand1.in',
        emailVerified: true,
        displayName: 'Admin A',
        authTimeSeconds: nowSec,
        mfaVerified: true,
      },
      tok_analyst_a: {
        uid: 'uid_analyst_a',
        email: 'analyst-a@brand1.in',
        emailVerified: true,
        displayName: 'Analyst A',
        authTimeSeconds: nowSec,
        mfaVerified: true,
      },
      tok_viewer_a: {
        uid: 'uid_viewer_a',
        email: 'viewer-a@brand1.in',
        emailVerified: true,
        displayName: 'Viewer A',
        authTimeSeconds: nowSec,
        mfaVerified: true,
      },
      tok_owner_b: {
        uid: 'uid_owner_b',
        email: 'owner-b@brand2.in',
        emailVerified: true,
        displayName: 'Owner B',
        authTimeSeconds: nowSec,
        mfaVerified: true,
      },
      tok_unverified: {
        uid: 'uid_unverified',
        email: 'unverified@brand1.in',
        emailVerified: false,
        displayName: 'Unverified',
        authTimeSeconds: nowSec,
        mfaVerified: false,
      },
    };

    setTokenVerifierForTest(async (token) => {
      if (token === 'tok_expired') throw new Error('Firebase ID token has expired.');
      const hit = tokenMap[token];
      if (!hit) throw new Error('Invalid Firebase ID token.');
      return hit;
    });
  });

  afterEach(() => {
    setTokenVerifierForTest(null);
  });

  it('rejects missing, invalid, expired, unverified, disabled, and revoked tokens', async () => {
    const app = createApiApp();
    const store = getDataStore();

    await request(app).post('/api/auth/session').expect(401);
    await request(app)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer bad_token')
      .expect(401);
    await request(app)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_expired')
      .expect(401);
    await request(app)
      .get('/api/backups')
      .set('Authorization', 'Bearer tok_unverified')
      .expect(403);
    await request(app)
      .get('/api/integrations/stream')
      .expect(401);
    await request(app)
      .get('/api/integrations/stream?ticket=invalid_ticket')
      .expect(401);

    // Establish Owner A session then revoke sessions -> older auth_time token must fail
    const s = await request(app)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_owner_a')
      .expect(200);
    await request(app)
      .post('/api/auth/revoke-sessions')
      .set('Authorization', 'Bearer tok_owner_a')
      .expect(200);
    await request(app)
      .get('/api/backups')
      .set('Authorization', 'Bearer tok_owner_a_old')
      .expect(401);

    // Disabled user must be rejected with 403
    await store.setUserDisabled(s.body.user.id, true);
    await request(app)
      .get('/api/backups')
      .set('Authorization', 'Bearer tok_owner_a')
      .expect(403);
  });

  it('enforces strict tenant isolation across API routes, X-Tenant-Id spoofing, SSE tickets, and API keys', async () => {
    const app = createApiApp();
    const store = getDataStore();

    const sessA = await request(app)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_owner_a')
      .expect(200);
    const sessB = await request(app)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_owner_b')
      .expect(200);

    const tenantAId = sessA.body.tenant.id as string;
    const tenantBId = sessB.body.tenant.id as string;
    const tenantBSlug = sessB.body.tenant.slug as string;

    await store.activateSubscriptionPlan({
      tenantId: tenantAId,
      planId: 'BUSINESS',
      billingCycle: 'MONTHLY',
      status: 'ACTIVE',
    });
    await store.activateSubscriptionPlan({
      tenantId: tenantBId,
      planId: 'BUSINESS',
      billingCycle: 'MONTHLY',
      status: 'ACTIVE',
    });

    // Tenant A cannot spoof X-Tenant-Id of Tenant B
    await request(app)
      .get('/api/backups')
      .set('Authorization', 'Bearer tok_owner_a')
      .set('X-Tenant-Id', tenantBId)
      .expect(403);

    await request(app)
      .post('/api/integrations/stream-ticket')
      .set('Authorization', 'Bearer tok_owner_a')
      .set('X-Tenant-Id', tenantBId)
      .expect(403);

    // Sync separate risk ledger orders for Tenant B & check via Tenant A API key vs Tenant B API key
    await request(app)
      .post('/api/risk/sync-index')
      .set('Authorization', 'Bearer tok_owner_b')
      .send({
        orders: [
          {
            orderId: 'ORD-B-1',
            customerId: 'CB-999',
            phone: '9999988888',
            pincode: '400001',
            paymentMode: 'COD',
            orderValue: 4000,
            orderStatus: 'RTO',
          },
          {
            orderId: 'ORD-B-2',
            customerId: 'CB-999',
            phone: '9999988888',
            pincode: '400001',
            paymentMode: 'COD',
            orderValue: 4000,
            orderStatus: 'RTO',
          },
          {
            orderId: 'ORD-B-3',
            customerId: 'CB-999',
            phone: '9999988888',
            pincode: '400001',
            paymentMode: 'COD',
            orderValue: 4000,
            orderStatus: 'RTO',
          },
        ],
      })
      .expect(200);

    const keyARes = await request(app)
      .post('/api/api-keys')
      .set('Authorization', 'Bearer tok_owner_a')
      .send({ name: 'Tenant A Checkout', scopes: ['risk:check'] })
      .expect(201);
    const keyBRes = await request(app)
      .post('/api/api-keys')
      .set('Authorization', 'Bearer tok_owner_b')
      .send({ name: 'Tenant B Checkout', scopes: ['risk:check'] })
      .expect(201);

    // Tenant A's API key evaluates ONLY Tenant A's empty ledger -> does not see CB-999 from Tenant B
    const checkA = await request(app)
      .post('/api/risk/check')
      .set('X-Tenant-Api-Key', keyARes.body.plaintextKey)
      .send({ customerId: 'CB-999', phone: '9999988888', paymentMode: 'COD', orderValue: 1200 })
      .expect(200);
    expect(checkA.body.matchedCustomerOrders).toBe(0);
    expect(checkA.body.ledgerOrdersEvaluated).toBe(0);

    // Tenant B's API key sees CB-999 repeat RTO (3 prior RTOs) -> REQUIRE_PREPAID
    const checkB = await request(app)
      .post('/api/risk/check')
      .set('X-Tenant-Api-Key', keyBRes.body.plaintextKey)
      .send({ customerId: 'CB-999', phone: '9999988888', paymentMode: 'COD', orderValue: 1200 })
      .expect(200);
    expect(checkB.body.matchedCustomerOrders).toBe(3);
    expect(checkB.body.decision).toBe('REQUIRE_PREPAID');

    // Webhook ingested to Tenant B does not appear in Tenant A's event log
    await request(app)
      .post(`/api/webhooks/t/${tenantBSlug}/shopify/orders`)
      .send({
        id: 88001,
        order_number: 8801,
        total_price: '1299.00',
        gateway: 'Cash on Delivery (COD)',
        customer: { id: 42, phone: '+919988776655' },
        shipping_address: { address1: 'Test Rd', zip: '110001' },
      })
      .expect(200);

    const eventsA = await request(app)
      .get('/api/integrations/events')
      .set('Authorization', 'Bearer tok_owner_a')
      .expect(200);
    const eventsB = await request(app)
      .get('/api/integrations/events')
      .set('Authorization', 'Bearer tok_owner_b')
      .expect(200);
    expect(eventsA.body.events).toHaveLength(0);
    expect(eventsB.body.events).toHaveLength(1);
  });

  it('enforces RBAC role hierarchy, self-promotion block, MFA enforcement, and last-owner protection', async () => {
    const app = createApiApp();
    const store = getDataStore();

    const sessA = await request(app)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_owner_a')
      .expect(200);
    const tenantAId = sessA.body.tenant.id as string;

    await store.activateSubscriptionPlan({
      tenantId: tenantAId,
      planId: 'PRO',
      billingCycle: 'MONTHLY',
      status: 'ACTIVE',
    });

    // Bootstrap admin, analyst, and viewer users & invite them into Tenant A
    for (const [tok, role] of [
      ['tok_admin_a', 'ADMIN'],
      ['tok_analyst_a', 'ANALYST'],
      ['tok_viewer_a', 'VIEWER'],
    ] as const) {
      const s = await request(app)
        .post('/api/auth/session')
        .set('Authorization', `Bearer ${tok}`)
        .expect(200);
      const invRes = await request(app)
        .post('/api/team/invitations')
        .set('Authorization', 'Bearer tok_owner_a')
        .set('X-Tenant-Id', tenantAId)
        .send({ email: s.body.user.email, role })
        .expect(201);
      await request(app)
        .post('/api/team/invitations/accept')
        .set('Authorization', `Bearer ${tok}`)
        .send({ token: invRes.body.inviteToken })
        .expect(200);
    }

    const membersRes = await request(app)
      .get('/api/team/members')
      .set('Authorization', 'Bearer tok_owner_a')
      .set('X-Tenant-Id', tenantAId)
      .expect(200);
    const ownerMem = membersRes.body.members.find((m: { role: string }) => m.role === 'OWNER');
    const adminMem = membersRes.body.members.find((m: { role: string }) => m.role === 'ADMIN');

    // VIEWER cannot mutate orders/reviews/backups/workspace/billing
    await request(app)
      .post('/api/risk/sync-index')
      .set('Authorization', 'Bearer tok_viewer_a')
      .set('X-Tenant-Id', tenantAId)
      .send({ orders: [] })
      .expect(403);
    await request(app)
      .put('/api/reviews/C001')
      .set('Authorization', 'Bearer tok_viewer_a')
      .set('X-Tenant-Id', tenantAId)
      .send({ decision: 'approved', notes: '', riskScoreAtReview: 10 })
      .expect(403);

    // ANALYST can sync index & review customers, but blocked on team/admin/billing mutations
    await request(app)
      .put('/api/reviews/C001')
      .set('Authorization', 'Bearer tok_analyst_a')
      .set('X-Tenant-Id', tenantAId)
      .send({ decision: 'watchlist', notes: 'monitor', riskScoreAtReview: 60 })
      .expect(200);
    await request(app)
      .post('/api/team/invitations')
      .set('Authorization', 'Bearer tok_analyst_a')
      .set('X-Tenant-Id', tenantAId)
      .send({ email: 'other@brand1.in', role: 'VIEWER' })
      .expect(403);
    await request(app)
      .post('/api/billing/checkout')
      .set('Authorization', 'Bearer tok_analyst_a')
      .set('X-Tenant-Id', tenantAId)
      .send({ planId: 'BUSINESS', billingCycle: 'MONTHLY', currency: 'INR' })
      .expect(403);

    // ADMIN cannot self-promote to OWNER, cannot modify OWNER, and cannot toggle org MFA policy
    await request(app)
      .patch(`/api/team/members/${adminMem.id}`)
      .set('Authorization', 'Bearer tok_admin_a')
      .set('X-Tenant-Id', tenantAId)
      .send({ role: 'OWNER' })
      .expect(403);
    await request(app)
      .patch(`/api/team/members/${ownerMem.id}`)
      .set('Authorization', 'Bearer tok_admin_a')
      .set('X-Tenant-Id', tenantAId)
      .send({ status: 'SUSPENDED' })
      .expect(403);
    await request(app)
      .patch('/api/tenants/current')
      .set('Authorization', 'Bearer tok_admin_a')
      .set('X-Tenant-Id', tenantAId)
      .send({ requireMfa: true })
      .expect(403);

    // Cannot demote or remove the last active OWNER -> 409 Conflict
    await request(app)
      .delete(`/api/team/members/${ownerMem.id}`)
      .set('Authorization', 'Bearer tok_owner_a')
      .set('X-Tenant-Id', tenantAId)
      .expect(409);

    // OWNER enables requireMfa -> non-MFA token is rejected with 403 MFA_REQUIRED
    await request(app)
      .patch('/api/tenants/current')
      .set('Authorization', 'Bearer tok_owner_a')
      .set('X-Tenant-Id', tenantAId)
      .send({ requireMfa: true })
      .expect(200);

    const mfaReject = await request(app)
      .get('/api/backups')
      .set('Authorization', 'Bearer tok_owner_a_nomfa')
      .set('X-Tenant-Id', tenantAId)
      .expect(403);
    expect(mfaReject.body.code).toBe('MFA_REQUIRED');
  });
});
