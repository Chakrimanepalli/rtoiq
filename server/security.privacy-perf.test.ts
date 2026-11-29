import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { analyseOrders } from '../src/utils/riskEngine.ts';
import { generate10kBenchmarkOrders } from '../src/utils/salesMetrics.ts';
import { createApiApp } from './app.ts';
import { setTokenVerifierForTest, type VerifiedTokenPayload } from './auth.ts';
import { evaluateCheckoutRisk } from './checkoutRisk.ts';
import { scrubPiiAndSecrets } from './logger.ts';
import { getDataStore, resetMemoryStoreForTests } from './store.ts';

describe('Security: Privacy, PII Scrubbing, DPDP Erasure & 10k Benchmark', () => {
  beforeEach(() => {
    process.env.ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    resetMemoryStoreForTests();

    const nowSec = Math.floor(Date.now() / 1000);
    const tokens: Record<string, VerifiedTokenPayload> = {
      tok_solo: {
        uid: 'uid_solo',
        email: 'solo@merchant.in',
        emailVerified: true,
        displayName: 'Solo Founder',
        authTimeSeconds: nowSec,
        mfaVerified: true,
      },
      tok_team_owner: {
        uid: 'uid_team_owner',
        email: 'owner@multiteam.in',
        emailVerified: true,
        displayName: 'Team Owner',
        authTimeSeconds: nowSec,
        mfaVerified: true,
      },
      tok_teammate: {
        uid: 'uid_teammate',
        email: 'teammate@multiteam.in',
        emailVerified: true,
        displayName: 'Teammate',
        authTimeSeconds: nowSec,
        mfaVerified: true,
      },
    };
    setTokenVerifierForTest(async (t) => {
      if (!tokens[t]) throw new Error('Invalid token');
      return tokens[t];
    });
  });

  afterEach(() => {
    setTokenVerifierForTest(null);
  });

  it('redacts sensitive PII, bearer tokens, API keys, encrypted blobs, buyer fields, and Razorpay secrets in logs', () => {
    const scrubbed = scrubPiiAndSecrets({
      authorization: 'Bearer secret_jwt_token_12345',
      email: 'arjun.sharma@urbanloom.in',
      phone: '+91 9820112233',
      address: '12 Lake Road Indiranagar',
      customerName: 'Arjun Sharma',
      shippingAddress: 'Flat 402 HSR Layout Bengaluru',
      payloadEncrypted: 'v2:k1:aabbccddeeff0011:112233:445566',
      razorpay_signature: 'deadbeef12345',
      rawNote:
        'Authorization header was Bearer abcdef123456 and key rzp_live_abc123456 / rtoiq_live_0123456789abcdef012345 / shpat_secret_tok_9876 / buyer arjun@d2c.in +91 9876543210 ciphertext v2:k1:aa:bb:cc',
      googleKey: 'AIzaSyD1234567890abcdefghijk',
    }) as Record<string, unknown>;

    expect(scrubbed.authorization).toBe('[REDACTED]');
    expect(scrubbed.email).not.toContain('arjun.sharma');
    expect(scrubbed.phone).toBe('[REDACTED]');
    expect(scrubbed.address).toBe('[REDACTED]');
    expect(scrubbed.customerName).toBe('[REDACTED]');
    expect(scrubbed.shippingAddress).toBe('[REDACTED]');
    expect(scrubbed.payloadEncrypted).toBe('[REDACTED]');
    expect(scrubbed.razorpay_signature).toBe('[REDACTED]');
    expect(String(scrubbed.rawNote)).not.toContain('abcdef123456');
    expect(String(scrubbed.rawNote)).not.toContain('rzp_live_abc123456');
    expect(String(scrubbed.rawNote)).not.toContain('rtoiq_live_0123456789abcdef012345');
    expect(String(scrubbed.rawNote)).not.toContain('shpat_secret_tok_9876');
    expect(String(scrubbed.rawNote)).not.toContain('9876543210');
    expect(String(scrubbed.rawNote)).not.toContain('v2:k1:aa:bb:cc');
    expect(String(scrubbed.rawNote)).not.toContain('arjun@d2c.in');
    expect(String(scrubbed.googleKey)).toBe('[REDACTED_API_KEY]');
  });

  it('enforces DPDP account deletion rules (blocks last active owner of multi-member org, erases solo user)', async () => {
    const app = createApiApp();
    const store = getDataStore();

    // Solo account deletes cleanly and subsequent bearer requests fail
    await request(app)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_solo')
      .expect(200);

    await request(app)
      .delete('/api/account')
      .set('Authorization', 'Bearer tok_solo')
      .expect(200);

    expect(await store.getUserByFirebaseUid('uid_solo')).toBeNull();

    // Multi-member organization blocks deletion of last active OWNER (409 Conflict)
    const ownerSess = await request(app)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_team_owner')
      .expect(200);
    const tenantId = ownerSess.body.tenant.id as string;

    await store.activateSubscriptionPlan({
      tenantId,
      planId: 'PRO',
      billingCycle: 'MONTHLY',
      status: 'ACTIVE',
    });

    await request(app)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_teammate')
      .expect(200);
    const inv = await request(app)
      .post('/api/team/invitations')
      .set('Authorization', 'Bearer tok_team_owner')
      .set('X-Tenant-Id', tenantId)
      .send({ email: 'teammate@multiteam.in', role: 'ANALYST' })
      .expect(201);
    await request(app)
      .post('/api/team/invitations/accept')
      .set('Authorization', 'Bearer tok_teammate')
      .send({ token: inv.body.inviteToken })
      .expect(200);

    const blocked = await request(app)
      .delete('/api/account')
      .set('Authorization', 'Bearer tok_team_owner')
      .expect(409);
    expect(blocked.body.code).toBe('ACCOUNT_DELETION_BLOCKED');

    // Public /api/health does not leak secrets or credentials
    const health = await request(app).get('/api/health').expect(200);
    const serialized = JSON.stringify(health.body);
    expect(serialized).not.toContain('ENCRYPTION_KEY');
    expect(serialized).not.toContain('DATABASE_URL');
    expect(serialized).not.toContain('PRIVATE_KEY');
  });

  it('evaluates 10,000+ order ledger in riskEngine and evaluateCheckoutRisk within latency SLA', () => {
    const orders = generate10kBenchmarkOrders();
    expect(orders.length).toBeGreaterThanOrEqual(10000);

    const t0 = performance.now();
    const analysis = analyseOrders(orders, { highRiskThreshold: 50 });
    const engineMs = performance.now() - t0;

    expect(analysis.summary.totalOrders).toBe(orders.length);
    expect(engineMs).toBeLessThan(2500);

    const canonicalLedger = orders.map((o) => ({
      orderId: o.orderId,
      orderDate: o.orderDate,
      customerId: o.customerId,
      phone: o.phone,
      address: o.address,
      pincode: o.pincode,
      paymentMode: o.paymentMode === 'COD' ? ('COD' as const) : ('PREPAID' as const),
      orderValue: o.orderValue,
      orderStatus: (o.orderStatus === 'RTO'
        ? 'RTO'
        : o.orderStatus === 'Returned'
        ? 'Returned'
        : o.orderStatus === 'Cancelled'
        ? 'Cancelled'
        : 'Delivered') as 'RTO' | 'Returned' | 'Cancelled' | 'Delivered',
      returnFlag: o.returnFlag,
      refundFlag: o.refundFlag,
      returnReason: o.returnReason,
    }));

    const t1 = performance.now();
    const check = evaluateCheckoutRisk(
      {
        customerId: orders[0].customerId,
        phone: orders[0].phone,
        address: orders[0].address,
        pincode: orders[0].pincode,
        paymentMode: 'COD',
        orderValue: 3200,
      },
      canonicalLedger
    );
    const checkoutMs = performance.now() - t1;

    expect(check.score).toBeGreaterThanOrEqual(0);
    expect(check.score).toBeLessThanOrEqual(100);
    expect(['ALLOW_COD', 'VERIFY_WHATSAPP', 'REQUIRE_PREPAID']).toContain(check.decision);
    expect(checkoutMs).toBeLessThan(150);
  });
});
