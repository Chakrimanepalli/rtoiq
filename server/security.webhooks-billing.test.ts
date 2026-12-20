import crypto from 'node:crypto';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApiApp } from './app.ts';
import { setTokenVerifierForTest } from './auth.ts';
import { getDataStore, resetMemoryStoreForTests } from './store.ts';

const TEST_KEY = '11223344556677889900aabbccddeeff11223344556677889900aabbccddeeff';
const RAZORPAY_TEST_SECRET = 'rzp_whsec_test_secret_value_12345';

describe('Security: Webhooks, SSRF, Credentials Encryption & Razorpay Billing', () => {
  const prevReqSecrets = process.env.REQUIRE_WEBHOOK_SECRETS;
  const prevRzpWhSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
  const prevRzpKeySecret = process.env.RAZORPAY_KEY_SECRET;

  beforeEach(() => {
    process.env.ENCRYPTION_KEY = TEST_KEY;
    delete process.env.REQUIRE_WEBHOOK_SECRETS;
    delete process.env.RAZORPAY_WEBHOOK_SECRET;
    delete process.env.RAZORPAY_KEY_SECRET;

    resetMemoryStoreForTests();
    setTokenVerifierForTest(async (token) => {
      if (token === 'tok_merchant') {
        return {
          uid: 'uid_merchant',
          email: 'founder@d2cbrand.in',
          emailVerified: true,
          displayName: 'Founder',
          authTimeSeconds: Math.floor(Date.now() / 1000),
          mfaVerified: true,
        };
      }
      throw new Error('Invalid token');
    });
  });

  afterEach(() => {
    setTokenVerifierForTest(null);
    if (prevReqSecrets === undefined) delete process.env.REQUIRE_WEBHOOK_SECRETS;
    else process.env.REQUIRE_WEBHOOK_SECRETS = prevReqSecrets;
    if (prevRzpWhSecret === undefined) delete process.env.RAZORPAY_WEBHOOK_SECRET;
    else process.env.RAZORPAY_WEBHOOK_SECRET = prevRzpWhSecret;
    if (prevRzpKeySecret === undefined) delete process.env.RAZORPAY_KEY_SECRET;
    else process.env.RAZORPAY_KEY_SECRET = prevRzpKeySecret;
  });

  it('blocks SSRF targets, encrypts credentials at rest, and masks secrets in API responses', async () => {
    // No real DNS in tests: the test store resolves to a public Shopify address,
    // internal-looking names resolve to a private one (which must be blocked).
    const app = createApiApp({
      dnsLookupFn: async (host: string) =>
        host.endsWith('.myshopify.com')
          ? [{ address: '23.227.38.74', family: 4 }]
          : [{ address: '10.0.0.9', family: 4 }],
    });
    const store = getDataStore();

    const sess = await request(app)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_merchant')
      .expect(200);
    const tenantId = sess.body.tenant.id as string;
    const workspaceId = sess.body.workspace.id as string;

    // SSRF targets must be rejected with 400
    for (const dangerousHost of [
      'http://localhost:3000',
      'https://127.0.0.1',
      'https://169.254.169.254/latest/meta-data/',
      'https://10.0.0.5',
      'https://192.168.1.10',
      'https://172.16.0.1',
      'https://metadata.google.internal',
      'http://shop.myshopify.com',
      'https://user:pass@shop.myshopify.com',
    ]) {
      await request(app)
        .put('/api/integrations/shopify/credentials')
        .set('Authorization', 'Bearer tok_merchant')
        .send({
          storeHost: dangerousHost,
          accessToken: 'shpat_secret_1234567890',
        })
        .expect(400);
    }

    // Valid HTTPS store domain saves encrypted ciphertext and returns masked value only
    const saveRes = await request(app)
      .put('/api/integrations/shopify/credentials')
      .set('Authorization', 'Bearer tok_merchant')
      .send({
        storeHost: 'https://urbanloom.myshopify.com',
        accessToken: 'shpat_live_9999888877776666',
        webhookSecret: 'whsec_tenant_secret_9876',
      })
      .expect(200);

    expect(saveRes.body.integration.credentialsMask).toMatch(/^\*+6666$/);
    expect(saveRes.body.integration.webhookSecretMask).toMatch(/^\*+9876$/);
    expect(JSON.stringify(saveRes.body)).not.toContain('shpat_live_9999888877776666');
    expect(JSON.stringify(saveRes.body)).not.toContain('whsec_tenant_secret_9876');

    const stored = await store.getIntegration(tenantId, workspaceId, 'shopify');
    expect(stored?.credentialsEncrypted).toMatch(/^v2:[a-zA-Z0-9_-]+:/);
    expect(stored?.credentialsEncrypted).not.toContain('shpat_live_9999888877776666');

    const statusRes = await request(app)
      .get('/api/integrations/status')
      .set('Authorization', 'Bearer tok_merchant')
      .expect(200);
    expect(JSON.stringify(statusRes.body)).not.toContain('shpat_live_9999888877776666');
    expect(JSON.stringify(statusRes.body)).not.toContain('whsec_tenant_secret_9876');
  });

  it('enforces HMAC/token webhook verification, fail-closed mode, idempotency, and quota rejection', async () => {
    process.env.REQUIRE_WEBHOOK_SECRETS = 'true';
    const app = createApiApp();
    const store = getDataStore();

    const sess = await request(app)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_merchant')
      .expect(200);
    const tenantId = sess.body.tenant.id as string;
    const slug = sess.body.tenant.slug as string;

    // Missing webhook secret in fail-closed mode returns 503
    await request(app)
      .post(`/api/webhooks/t/${slug}/shopify/orders`)
      .send({ id: 1, order_number: 1001 })
      .expect(503);

    // Configure per-tenant Shopify webhook secret + upgrade tenant to PRO
    await request(app)
      .put('/api/integrations/shopify/credentials')
      .set('Authorization', 'Bearer tok_merchant')
      .send({ webhookSecret: 'tenant_shopify_hmac_key_123' })
      .expect(200);

    await store.activateSubscriptionPlan({
      tenantId,
      planId: 'PRO',
      billingCycle: 'MONTHLY',
      status: 'ACTIVE',
    });

    const shopifyPayload = JSON.stringify({
      id: 901122,
      order_number: 5501,
      total_price: '2199.00',
      gateway: 'Cash on Delivery (COD)',
      customer: { id: 777, phone: '+919820112233' },
      shipping_address: { address1: '12 Lake Road', zip: '560001' },
    });

    // Wrong HMAC -> 401
    await request(app)
      .post(`/api/webhooks/t/${slug}/shopify/orders`)
      .set('Content-Type', 'application/json')
      .set('X-Shopify-Hmac-Sha256', 'invalid_hmac')
      .send(shopifyPayload)
      .expect(401);

    // Valid HMAC -> 200 processed
    const validHmac = crypto
      .createHmac('sha256', 'tenant_shopify_hmac_key_123')
      .update(shopifyPayload)
      .digest('base64');

    const firstDelivery = await request(app)
      .post(`/api/webhooks/t/${slug}/shopify/orders`)
      .set('Content-Type', 'application/json')
      .set('X-Shopify-Hmac-Sha256', validHmac)
      .set('X-Shopify-Webhook-Id', 'wh_evt_5501')
      .send(shopifyPayload)
      .expect(200);
    expect(firstDelivery.body.ok).toBe(true);
    expect(firstDelivery.body.event.verified).toBe(true);

    // Duplicate delivery ID -> idempotent duplicate: true
    const dupDelivery = await request(app)
      .post(`/api/webhooks/t/${slug}/shopify/orders`)
      .set('Content-Type', 'application/json')
      .set('X-Shopify-Hmac-Sha256', validHmac)
      .set('X-Shopify-Webhook-Id', 'wh_evt_5501')
      .send(shopifyPayload)
      .expect(200);
    expect(dupDelivery.body.duplicate).toBe(true);

    // Empty/invalid payload rejected with 400
    const emptyPayload = JSON.stringify([]);
    const emptyHmac = crypto
      .createHmac('sha256', 'tenant_shopify_hmac_key_123')
      .update(emptyPayload)
      .digest('base64');
    await request(app)
      .post(`/api/webhooks/t/${slug}/shopify/orders`)
      .set('Content-Type', 'application/json')
      .set('X-Shopify-Hmac-Sha256', emptyHmac)
      .send(emptyPayload)
      .expect(400);

    // Monthly quota enforcement (FREE allows 500 ingested orders) -> 429 on excess
    await store.activateSubscriptionPlan({
      tenantId,
      planId: 'FREE',
      billingCycle: 'MONTHLY',
      status: 'ACTIVE',
    });
    const oversizedBatch = Array.from({ length: 505 }, (_, i) => ({
      orderId: `ORD-${i}`,
      orderDate: '2026-11-20',
      customerId: `C-${i}`,
      phone: '9820112233',
      address: '12 Lake Road',
      pincode: '560001',
      paymentMode: 'COD',
      orderValue: 999,
      orderStatus: 'Delivered',
    }));
    const quotaRes = await request(app)
      .post('/api/risk/sync-index')
      .set('Authorization', 'Bearer tok_merchant')
      .send({ orders: oversizedBatch })
      .expect(429);
    expect(quotaRes.body.code).toBe('QUOTA_EXCEEDED');
  });

  it('enforces server-computed checkout pricing, verifies Razorpay/sandbox signatures, and handles webhooks idempotently', async () => {
    process.env.RAZORPAY_WEBHOOK_SECRET = RAZORPAY_TEST_SECRET;
    const app = createApiApp();

    const sess = await request(app)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_merchant')
      .expect(200);
    const tenantId = sess.body.tenant.id as string;

    // Checkout order computes authoritative price server-side
    const checkoutRes = await request(app)
      .post('/api/billing/checkout')
      .set('Authorization', 'Bearer tok_merchant')
      .send({ planId: 'PRO', billingCycle: 'MONTHLY', currency: 'INR' })
      .expect(200);

    expect(checkoutRes.body.checkout.amountMinor).toBe(79900);
    expect(checkoutRes.body.checkout.planId).toBe('PRO');
    expect(checkoutRes.body.sandboxSignature).toBeTruthy();

    // Forged signature rejected with 400
    await request(app)
      .post('/api/billing/verify')
      .set('Authorization', 'Bearer tok_merchant')
      .send({
        planId: 'PRO',
        billingCycle: 'MONTHLY',
        currency: 'INR',
        razorpayOrderId: checkoutRes.body.checkout.orderId,
        razorpayPaymentId: 'pay_forged_1',
        razorpaySignature: 'deadbeef00000000',
      })
      .expect(400);

    // Valid signature activates subscription & creates invoice
    const verifyRes = await request(app)
      .post('/api/billing/verify')
      .set('Authorization', 'Bearer tok_merchant')
      .send({
        planId: 'PRO',
        billingCycle: 'MONTHLY',
        currency: 'INR',
        razorpayOrderId: checkoutRes.body.checkout.orderId,
        razorpayPaymentId: 'pay_valid_1',
        razorpaySignature: checkoutRes.body.sandboxSignature,
      })
      .expect(200);
    expect(verifyRes.body.entitlements.planId).toBe('PRO');
    expect(verifyRes.body.invoice.subtotalMinor).toBe(79900);
    expect(verifyRes.body.invoice.taxAmountMinor).toBe(14382);
    expect(verifyRes.body.invoice.amountMinor).toBe(94282);

    // Razorpay webhook verification + payment.captured upgrade -> BUSINESS + duplicate handling -> payment.failed grace -> refund downgrade
    const whBody = JSON.stringify({
      id: 'evt_rzp_1001',
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_rzp_1001',
            order_id: 'order_rzp_1001',
            amount: 199900,
            currency: 'INR',
            notes: {
              tenantId,
              planId: 'BUSINESS',
              billingCycle: 'MONTHLY',
            },
          },
        },
      },
    });

    // Invalid Razorpay signature -> 401
    await request(app)
      .post('/api/billing/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Razorpay-Signature', 'tampered_sig')
      .send(whBody)
      .expect(401);

    const validWhSig = crypto
      .createHmac('sha256', RAZORPAY_TEST_SECRET)
      .update(whBody)
      .digest('hex');

    await request(app)
      .post('/api/billing/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Razorpay-Signature', validWhSig)
      .set('X-Razorpay-Event-Id', 'evt_rzp_1001')
      .send(whBody)
      .expect(200);

    const afterWh = await request(app)
      .get('/api/billing/status')
      .set('Authorization', 'Bearer tok_merchant')
      .expect(200);
    expect(afterWh.body.entitlements.planId).toBe('BUSINESS');

    // Replay same webhook -> idempotent duplicate: true (does not create extra invoice)
    const dupWh = await request(app)
      .post('/api/billing/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Razorpay-Signature', validWhSig)
      .set('X-Razorpay-Event-Id', 'evt_rzp_1001')
      .send(whBody)
      .expect(200);
    expect(dupWh.body.duplicate).toBe(true);

    // payment.failed moves subscription into GRACE_PERIOD
    const failedWh = JSON.stringify({
      id: 'evt_rzp_1002',
      event: 'payment.failed',
      payload: { payment: { entity: { id: 'pay_f1', notes: { tenantId } } } },
    });
    const failedSig = crypto
      .createHmac('sha256', RAZORPAY_TEST_SECRET)
      .update(failedWh)
      .digest('hex');
    await request(app)
      .post('/api/billing/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Razorpay-Signature', failedSig)
      .set('X-Razorpay-Event-Id', 'evt_rzp_1002')
      .send(failedWh)
      .expect(200);

    const graceRes = await request(app)
      .get('/api/billing/status')
      .set('Authorization', 'Bearer tok_merchant')
      .expect(200);
    expect(graceRes.body.subscription.status).toBe('GRACE_PERIOD');

    // refund.created revokes paid entitlement back to FREE
    const refundWh = JSON.stringify({
      id: 'evt_rzp_1003',
      event: 'refund.created',
      payload: { payment: { entity: { id: 'pay_r1', notes: { tenantId } } } },
    });
    const refundSig = crypto
      .createHmac('sha256', RAZORPAY_TEST_SECRET)
      .update(refundWh)
      .digest('hex');
    await request(app)
      .post('/api/billing/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Razorpay-Signature', refundSig)
      .set('X-Razorpay-Event-Id', 'evt_rzp_1003')
      .send(refundWh)
      .expect(200);

    const postRefund = await request(app)
      .get('/api/billing/status')
      .set('Authorization', 'Bearer tok_merchant')
      .expect(200);
    expect(postRefund.body.entitlements.planId).toBe('FREE');
  });
});
