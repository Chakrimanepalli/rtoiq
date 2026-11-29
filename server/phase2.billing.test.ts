import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiApp } from './app.ts';
import { setTokenVerifierForTest } from './auth.ts';
import { runBillingMaintenance } from './jobs/billingMaintenance.ts';
import { getDataStore, resetMemoryStoreForTests } from './store.ts';

const TEST_KEY = '11223344556677889900aabbccddeeff11223344556677889900aabbccddeeff';
const RAZORPAY_WH_SECRET = 'rzp_whsec_phase2_billing_secret';

function signWebhook(body: string, secret = RAZORPAY_WH_SECRET): string {
  return crypto.createHmac('sha256', secret).update(body).digest('hex');
}

describe('Phase 2: Recurring Razorpay Subscriptions, Maintenance & Entitlements', () => {
  const savedEnv = { ...process.env };

  beforeEach(() => {
    process.env.ENCRYPTION_KEY = TEST_KEY;
    process.env.RAZORPAY_WEBHOOK_SECRET = RAZORPAY_WH_SECRET;
    delete process.env.RAZORPAY_KEY_ID;
    delete process.env.RAZORPAY_KEY_SECRET;
    delete process.env.RAZORPAY_PLAN_PRO_MONTHLY;
    delete process.env.RAZORPAY_PLAN_BUSINESS_MONTHLY;
    resetMemoryStoreForTests();

    setTokenVerifierForTest(async (token) => {
      if (token === 'tok_owner_a') {
        return {
          uid: 'uid_owner_a',
          email: 'owner.a@brand-a.in',
          emailVerified: true,
          displayName: 'Owner A',
          authTimeSeconds: Math.floor(Date.now() / 1000),
          mfaVerified: true,
        };
      }
      if (token === 'tok_owner_b') {
        return {
          uid: 'uid_owner_b',
          email: 'owner.b@brand-b.in',
          emailVerified: true,
          displayName: 'Owner B',
          authTimeSeconds: Math.floor(Date.now() / 1000),
          mfaVerified: true,
        };
      }
      throw new Error('Invalid token');
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    setTokenVerifierForTest(null);
    for (const key of Object.keys(process.env)) {
      if (!(key in savedEnv)) {
        delete process.env[key];
      }
    }
    Object.assign(process.env, savedEnv);
  });

  it('creates Razorpay subscriptions when live keys are configured and verifies subscription signature server-side', async () => {
    process.env.RAZORPAY_KEY_ID = 'rzp_test_key_123';
    process.env.RAZORPAY_KEY_SECRET = 'rzp_test_secret_abc';
    process.env.RAZORPAY_PLAN_PRO_MONTHLY = 'plan_rzp_pro_mo';

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ id: 'sub_live_987654' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    const app = createApiApp();
    await request(app)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_owner_a')
      .expect(200);

    // Double-click with same idempotencyKey calls Razorpay only once
    const ck1 = await request(app)
      .post('/api/billing/checkout')
      .set('Authorization', 'Bearer tok_owner_a')
      .send({
        planId: 'PRO',
        billingCycle: 'MONTHLY',
        currency: 'INR',
        idempotencyKey: 'click_1',
      })
      .expect(200);

    expect(ck1.body.checkout.mode).toBe('razorpay');
    expect(ck1.body.checkout.kind).toBe('subscription');
    expect(ck1.body.checkout.subscriptionId).toBe('sub_live_987654');
    expect(ck1.body.checkout.razorpayPlanId).toBe('plan_rzp_pro_mo');

    const ck2 = await request(app)
      .post('/api/billing/checkout')
      .set('Authorization', 'Bearer tok_owner_a')
      .send({
        planId: 'PRO',
        billingCycle: 'MONTHLY',
        currency: 'INR',
        idempotencyKey: 'click_1',
      })
      .expect(200);

    expect(ck2.body.checkout.reused).toBe(true);
    expect(ck2.body.checkout.subscriptionId).toBe('sub_live_987654');
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Verify Razorpay subscription signature (payment_id|subscription_id)
    const sig = crypto
      .createHmac('sha256', 'rzp_test_secret_abc')
      .update('pay_sub_111|sub_live_987654')
      .digest('hex');

    await request(app)
      .post('/api/billing/verify')
      .set('Authorization', 'Bearer tok_owner_a')
      .send({
        planId: 'PRO',
        billingCycle: 'MONTHLY',
        currency: 'INR',
        razorpaySubscriptionId: 'sub_live_987654',
        razorpayPaymentId: 'pay_sub_111',
        razorpaySignature: 'tampered_sig_bad',
      })
      .expect(400);

    const verifyRes = await request(app)
      .post('/api/billing/verify')
      .set('Authorization', 'Bearer tok_owner_a')
      .send({
        planId: 'PRO',
        billingCycle: 'MONTHLY',
        currency: 'INR',
        razorpaySubscriptionId: 'sub_live_987654',
        razorpayPaymentId: 'pay_sub_111',
        razorpaySignature: sig,
      })
      .expect(200);

    expect(verifyRes.body.entitlements.planId).toBe('PRO');
    expect(verifyRes.body.subscription.providerSubscriptionId).toBe('sub_live_987654');
  });

  it('blocks sandbox mode in NODE_ENV=production and has no hardcoded fallback secret', async () => {
    const billingSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'server/billing.ts'),
      'utf8'
    );
    expect(billingSrc).not.toContain('rtoiq-nonprod-sandbox-checkout-secret');

    const app = createApiApp();
    await request(app)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_owner_a')
      .expect(200);

    process.env.NODE_ENV = 'production';

    const checkoutErr = await request(app)
      .post('/api/billing/checkout')
      .set('Authorization', 'Bearer tok_owner_a')
      .send({ planId: 'PRO', billingCycle: 'MONTHLY', currency: 'INR' })
      .expect(503);
    expect(checkoutErr.body.error).toMatch(/not configured in production/i);

    const verifyErr = await request(app)
      .post('/api/billing/verify')
      .set('Authorization', 'Bearer tok_owner_a')
      .send({
        planId: 'PRO',
        billingCycle: 'MONTHLY',
        currency: 'INR',
        razorpayOrderId: 'order_sbx_forged',
        razorpayPaymentId: 'pay_sbx_forged',
        razorpaySignature: '0000111122223333',
      })
      .expect(400);
    expect(verifyErr.body.error).toMatch(/rejected in production/i);
  });

  it('blocks cross-tenant checkout verification and enforces auth + RBAC on billing endpoints', async () => {
    const app = createApiApp();
    const sessA = await request(app)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_owner_a')
      .expect(200);
    await request(app)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_owner_b')
      .expect(200);

    const tenantAId = sessA.body.tenant.id as string;

    // Unauthenticated requests rejected
    await request(app).get('/api/billing/entitlements').expect(401);
    await request(app).post('/api/billing/resume').expect(401);
    await request(app)
      .post('/api/billing/change-plan')
      .send({ planId: 'PRO', billingCycle: 'MONTHLY', currency: 'INR' })
      .expect(401);

    // Cross-tenant header rejected
    await request(app)
      .get('/api/billing/entitlements')
      .set('Authorization', 'Bearer tok_owner_b')
      .set('X-Tenant-Id', tenantAId)
      .expect(403);

    // Owner A starts checkout
    const ckA = await request(app)
      .post('/api/billing/checkout')
      .set('Authorization', 'Bearer tok_owner_a')
      .send({ planId: 'PRO', billingCycle: 'MONTHLY', currency: 'INR' })
      .expect(200);

    // Owner B attempts to activate Owner A's checkout session -> 403
    const crossVerify = await request(app)
      .post('/api/billing/verify')
      .set('Authorization', 'Bearer tok_owner_b')
      .send({
        planId: 'PRO',
        billingCycle: 'MONTHLY',
        currency: 'INR',
        razorpaySubscriptionId: ckA.body.checkout.subscriptionId,
        razorpayPaymentId: 'pay_cross_1',
        razorpaySignature: ckA.body.sandboxSignature,
      })
      .expect(403);
    expect(crossVerify.body.error).toMatch(/Cross-tenant/i);
  });

  it('handles full webhook lifecycle, replays, and out-of-order events safely', async () => {
    const app = createApiApp();
    const sess = await request(app)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_owner_a')
      .expect(200);
    const tenantId = sess.body.tenant.id as string;

    const sendWh = async (eventId: string, bodyObj: Record<string, unknown>, expectedStatus = 200) => {
      const raw = JSON.stringify(bodyObj);
      return request(app)
        .post('/api/billing/webhook')
        .set('Content-Type', 'application/json')
        .set('X-Razorpay-Event-Id', eventId)
        .set('X-Razorpay-Signature', signWebhook(raw))
        .send(raw)
        .expect(expectedStatus);
    };

    const baseTs = Math.floor(Date.now() / 1000);
    const periodEndSec = baseTs + 30 * 86400;

    // 1. subscription.authenticated -> AUTHENTICATED (not paid entitlements yet)
    await sendWh('evt_sub_auth_1', {
      id: 'evt_sub_auth_1',
      event: 'subscription.authenticated',
      created_at: baseTs,
      payload: {
        subscription: {
          entity: {
            id: 'sub_wh_100',
            customer_id: 'cust_100',
            notes: { tenantId, planId: 'BUSINESS', billingCycle: 'MONTHLY' },
          },
        },
      },
    });
    const afterAuth = await request(app)
      .get('/api/billing/entitlements')
      .set('Authorization', 'Bearer tok_owner_a')
      .expect(200);
    expect(afterAuth.body.status).toBe('AUTHENTICATED');
    expect(afterAuth.body.planId).toBe('FREE');

    // 2. subscription.charged -> ACTIVE + BUSINESS + invoice created
    await sendWh('evt_sub_charged_1', {
      id: 'evt_sub_charged_1',
      event: 'subscription.charged',
      created_at: baseTs + 100,
      payload: {
        subscription: {
          entity: {
            id: 'sub_wh_100',
            current_start: baseTs + 100,
            current_end: periodEndSec,
            notes: { tenantId, planId: 'BUSINESS', billingCycle: 'MONTHLY' },
          },
        },
        payment: {
          entity: {
            id: 'pay_wh_100',
            subscription_id: 'sub_wh_100',
            amount: 199900,
            currency: 'INR',
          },
        },
      },
    });

    const afterCharge = await request(app)
      .get('/api/billing/entitlements')
      .set('Authorization', 'Bearer tok_owner_a')
      .expect(200);
    expect(afterCharge.body.status).toBe('ACTIVE');
    expect(afterCharge.body.planId).toBe('BUSINESS');

    // Replay same charged event -> duplicate, only 1 invoice
    const replay = await sendWh('evt_sub_charged_1', {
      id: 'evt_sub_charged_1',
      event: 'subscription.charged',
      created_at: baseTs + 100,
      payload: {},
    });
    expect(replay.body.duplicate).toBe(true);

    // 3. Out-of-order late event (older created_at than charged event) must NOT regress ACTIVE
    const stale = await sendWh('evt_sub_stale_auth', {
      id: 'evt_sub_stale_auth',
      event: 'subscription.halted',
      created_at: baseTs + 20,
      payload: {
        subscription: { entity: { id: 'sub_wh_100' } },
      },
    });
    expect(stale.body.staleIgnored).toBe(true);
    const stillActive = await request(app)
      .get('/api/billing/entitlements')
      .set('Authorization', 'Bearer tok_owner_a')
      .expect(200);
    expect(stillActive.body.planId).toBe('BUSINESS');
    expect(stillActive.body.status).toBe('ACTIVE');

    // 4. subscription.pending -> grace period preserved
    await sendWh('evt_sub_pending_1', {
      id: 'evt_sub_pending_1',
      event: 'subscription.pending',
      created_at: baseTs + 200,
      payload: {
        subscription: { entity: { id: 'sub_wh_100' } },
      },
    });
    const pendingEnt = await request(app)
      .get('/api/billing/entitlements')
      .set('Authorization', 'Bearer tok_owner_a')
      .expect(200);
    expect(pendingEnt.body.status).toBe('PENDING');
    expect(pendingEnt.body.isGracePeriod).toBe(true);
    expect(pendingEnt.body.planId).toBe('BUSINESS');

    // 5. subscription.halted -> revokes to FREE immediately
    await sendWh('evt_sub_halted_1', {
      id: 'evt_sub_halted_1',
      event: 'subscription.halted',
      created_at: baseTs + 300,
      payload: {
        subscription: { entity: { id: 'sub_wh_100' } },
      },
    });
    const haltedEnt = await request(app)
      .get('/api/billing/entitlements')
      .set('Authorization', 'Bearer tok_owner_a')
      .expect(200);
    expect(haltedEnt.body.status).toBe('HALTED');
    expect(haltedEnt.body.planId).toBe('FREE');

    // 6. Reactivate via subscription.activated, then subscription.completed -> FREE
    await sendWh('evt_sub_activated_2', {
      id: 'evt_sub_activated_2',
      event: 'subscription.activated',
      created_at: baseTs + 400,
      payload: {
        subscription: {
          entity: {
            id: 'sub_wh_100',
            current_start: baseTs + 400,
            current_end: periodEndSec + 400,
            notes: { tenantId, planId: 'PRO', billingCycle: 'MONTHLY' },
          },
        },
      },
    });
    await sendWh('evt_sub_completed_1', {
      id: 'evt_sub_completed_1',
      event: 'subscription.completed',
      created_at: baseTs + 500,
      payload: {
        subscription: { entity: { id: 'sub_wh_100' } },
      },
    });
    const completedEnt = await request(app)
      .get('/api/billing/entitlements')
      .set('Authorization', 'Bearer tok_owner_a')
      .expect(200);
    expect(completedEnt.body.status).toBe('COMPLETED');
    expect(completedEnt.body.planId).toBe('FREE');

    // 7. Reactivate, then refund.processed marks invoice REFUNDED & downgrades to FREE
    await sendWh('evt_sub_charged_3', {
      id: 'evt_sub_charged_3',
      event: 'subscription.charged',
      created_at: baseTs + 600,
      payload: {
        subscription: {
          entity: {
            id: 'sub_wh_100',
            notes: { tenantId, planId: 'PRO', billingCycle: 'MONTHLY' },
          },
        },
        payment: { entity: { id: 'pay_ref_999', amount: 79900, currency: 'INR' } },
      },
    });
    await sendWh('evt_refund_proc_1', {
      id: 'evt_refund_proc_1',
      event: 'refund.processed',
      created_at: baseTs + 700,
      payload: {
        refund: { entity: { id: 'rfnd_1', payment_id: 'pay_ref_999', amount: 79900 } },
        payment: { entity: { id: 'pay_ref_999', notes: { tenantId } } },
      },
    });

    const postRefundStatus = await request(app)
      .get('/api/billing/status')
      .set('Authorization', 'Bearer tok_owner_a')
      .expect(200);
    expect(postRefundStatus.body.entitlements.planId).toBe('FREE');
    const refundedInv = (postRefundStatus.body.invoices as Array<{ providerPaymentId: string; status: string }>)
      .find((i) => i.providerPaymentId === 'pay_ref_999');
    expect(refundedInv?.status).toBe('REFUNDED');
  });

  it('supports cancel-at-period-end, resume, proration upgrades, scheduled downgrades, maintenance worker, and downgraded quota blocks', async () => {
    const app = createApiApp();
    const store = getDataStore();
    const sess = await request(app)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_owner_a')
      .expect(200);
    const tenantId = sess.body.tenant.id as string;

    // Start on PRO active (30 days remaining)
    const now = new Date();
    const startIso = new Date(now.getTime() - 10 * 86400 * 1000).toISOString();
    const endIso = new Date(now.getTime() + 20 * 86400 * 1000).toISOString();
    await store.activateSubscriptionPlan({
      tenantId,
      planId: 'PRO',
      billingCycle: 'MONTHLY',
      status: 'ACTIVE',
      periodStartIso: startIso,
      periodEndIso: endIso,
    });

    // Upgrade PRO -> BUSINESS computes pro-rata credit
    const upgRes = await request(app)
      .post('/api/billing/change-plan')
      .set('Authorization', 'Bearer tok_owner_a')
      .send({ planId: 'BUSINESS', billingCycle: 'MONTHLY', currency: 'INR' })
      .expect(200);
    expect(upgRes.body.action).toBe('checkout_required');
    expect(upgRes.body.checkout.prorationCreditMinor).toBeGreaterThan(0);
    expect(upgRes.body.checkout.netAmountMinor).toBeLessThan(199900);

    // Cancel at period end + resume
    const cancelRes = await request(app)
      .post('/api/billing/cancel')
      .set('Authorization', 'Bearer tok_owner_a')
      .send({ immediate: false })
      .expect(200);
    expect(cancelRes.body.subscription.cancelAtPeriodEnd).toBe(true);
    expect(cancelRes.body.entitlements.planId).toBe('PRO');

    const resumeRes = await request(app)
      .post('/api/billing/resume')
      .set('Authorization', 'Bearer tok_owner_a')
      .expect(200);
    expect(resumeRes.body.subscription.cancelAtPeriodEnd).toBe(false);

    // Renewal upcoming (within 3 days) notice is sent once
    await store.activateSubscriptionPlan({
      tenantId,
      planId: 'PRO',
      billingCycle: 'MONTHLY',
      status: 'ACTIVE',
      periodStartIso: new Date(now.getTime() - 28 * 86400 * 1000).toISOString(),
      periodEndIso: new Date(now.getTime() + 2 * 86400 * 1000).toISOString(),
    });
    const m1 = await runBillingMaintenance(now);
    expect(m1.noticesSent.renewalUpcoming).toBe(1);
    const m2 = await runBillingMaintenance(now);
    expect(m2.noticesSent.renewalUpcoming).toBe(0);

    // Payment failed -> Grace warning -> Expired -> Downgraded to FREE by maintenance worker
    await store.activateSubscriptionPlan({
      tenantId,
      planId: 'PRO',
      billingCycle: 'MONTHLY',
      status: 'GRACE_PERIOD',
      periodStartIso: new Date(now.getTime() - 32 * 86400 * 1000).toISOString(),
      periodEndIso: new Date(now.getTime() - 2 * 86400 * 1000).toISOString(),
      graceEndsIso: new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString(),
    });
    const mGrace = await runBillingMaintenance(now);
    expect(mGrace.noticesSent.paymentFailed).toBe(1);
    expect(mGrace.noticesSent.graceEnding).toBe(1);

    // Advance clock past grace expiry
    const afterGrace = new Date(now.getTime() + 48 * 60 * 60 * 1000);
    const mExp = await runBillingMaintenance(afterGrace);
    expect(mExp.downgradedToFree).toBe(1);
    expect(mExp.noticesSent.downgraded).toBe(1);

    // Running maintenance again is safe & sends zero duplicate emails
    const mExpRepeat = await runBillingMaintenance(afterGrace);
    expect(mExpRepeat.downgradedToFree).toBe(0);
    expect(mExpRepeat.noticesSent.downgraded).toBe(0);

    // Downgraded tenant is blocked from paid features with 402 + upgradeHint
    const blockedRes = await request(app)
      .post('/api/backups')
      .set('Authorization', 'Bearer tok_owner_a')
      .send({
        backupType: 'manual',
        storeName: 'Test Store',
        payload: { orders: [], reviews: {}, notifications: [] },
      })
      .expect(402);
    expect(blockedRes.body.code).toBe('PLAN_UPGRADE_REQUIRED');
    expect(blockedRes.body.upgradeHint).toBeTruthy();

    // Over-quota on FREE returns 429 + upgradeHint
    const overQuotaOrders = Array.from({ length: 502 }, (_, idx) => ({
      orderId: `ORD-DG-${idx}`,
      orderDate: '2026-11-20',
      customerId: `CUST-${idx}`,
      phone: '9820112233',
      address: '10 MG Road',
      pincode: '560001',
      paymentMode: 'COD',
      orderValue: 799,
      orderStatus: 'Delivered',
    }));
    const quotaRes = await request(app)
      .post('/api/risk/sync-index')
      .set('Authorization', 'Bearer tok_owner_a')
      .send({ orders: overQuotaOrders })
      .expect(429);
    expect(quotaRes.body.code).toBe('QUOTA_EXCEEDED');
    expect(quotaRes.body.upgradeHint).toBeTruthy();
  });
});
