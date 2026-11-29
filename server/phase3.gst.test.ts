import crypto from 'node:crypto';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApiApp } from './app.ts';
import { setTokenVerifierForTest } from './auth.ts';
import {
  calculateGstBreakdown,
  computeGstinChecksum,
  getIndianFinancialYear,
  validateIndianGstin,
  validateIndianPan,
} from './gst.ts';
import { getDataStore, resetMemoryStoreForTests } from './store.ts';

const TEST_KEY = '11223344556677889900aabbccddeeff11223344556677889900aabbccddeeff';
const RAZORPAY_WH_SECRET = 'rzp_whsec_phase3_gst_secret';

function makeValidGstin(prefix14: string): string {
  return `${prefix14}${computeGstinChecksum(prefix14)}`;
}

function signWebhook(body: string, secret = RAZORPAY_WH_SECRET): string {
  return crypto.createHmac('sha256', secret).update(body).digest('hex');
}

describe('Phase 3: Indian GST Invoicing, Credit Notes & Billing Records', () => {
  const savedEnv = { ...process.env };

  beforeEach(() => {
    process.env.ENCRYPTION_KEY = TEST_KEY;
    process.env.RAZORPAY_WEBHOOK_SECRET = RAZORPAY_WH_SECRET;
    process.env.SELLER_LEGAL_NAME = 'RTOIQ Analytics Pvt Ltd';
    process.env.SELLER_ADDRESS = '42 Indiranagar 100ft Rd, Bengaluru 560038';
    process.env.SELLER_STATE_CODE = '29';
    process.env.SELLER_GSTIN = makeValidGstin('29ABCDE1234F1Z');
    process.env.SELLER_SAC_CODE = '998314';
    process.env.GST_RATE_PERCENT = '18';
    process.env.INVOICE_PREFIX = 'RTOIQ';
    delete process.env.RAZORPAY_KEY_ID;
    delete process.env.RAZORPAY_KEY_SECRET;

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
      if (token === 'tok_analyst_a') {
        return {
          uid: 'uid_analyst_a',
          email: 'analyst@brand-a.in',
          emailVerified: true,
          displayName: 'Analyst A',
          authTimeSeconds: Math.floor(Date.now() / 1000),
          mfaVerified: true,
        };
      }
      throw new Error('Invalid token');
    });
  });

  afterEach(() => {
    setTokenVerifierForTest(null);
    for (const key of Object.keys(process.env)) {
      if (!(key in savedEnv)) {
        delete process.env[key];
      }
    }
    Object.assign(process.env, savedEnv);
  });

  it('validates Indian GSTIN checksum + state codes and rejects tampered PAN/GSTIN values', () => {
    const validKa = makeValidGstin('29AAACH7409R1Z');
    const resValid = validateIndianGstin(validKa);
    expect(resValid.valid).toBe(true);
    expect(resValid.stateCode).toBe('29');
    expect(resValid.stateName).toBe('Karnataka');

    // Flip checksum character
    const badCheck = `${validKa.slice(0, 14)}${validKa[14] === 'A' ? 'B' : 'A'}`;
    const resTampered = validateIndianGstin(badCheck);
    expect(resTampered.valid).toBe(false);
    expect(resTampered.error).toMatch(/checksum/i);

    // Invalid state code "99"
    const invalidState = makeValidGstin('99AAACH7409R1Z');
    expect(validateIndianGstin(invalidState).valid).toBe(false);

    // PAN validation
    expect(validateIndianPan('AAACH7409R').valid).toBe(true);
    expect(validateIndianPan('BADPAN123').valid).toBe(false);
  });

  it('splits GST cleanly into CGST+SGST for intra-state vs IGST for inter-state and handles odd paise', () => {
    const intra = calculateGstBreakdown({
      subtotalMinor: 79900,
      gstRatePercent: 18,
      sellerStateCode: '29',
      customerStateCode: '29',
    });
    expect(intra.taxType).toBe('CGST_SGST');
    expect(intra.cgstMinor).toBe(7191);
    expect(intra.sgstMinor).toBe(7191);
    expect(intra.igstMinor).toBe(0);
    expect(intra.taxAmountMinor).toBe(14382);
    expect(intra.totalAmountMinor).toBe(94282);

    const inter = calculateGstBreakdown({
      subtotalMinor: 79900,
      gstRatePercent: 18,
      sellerStateCode: '29',
      customerStateCode: '27',
    });
    expect(inter.taxType).toBe('IGST');
    expect(inter.cgstMinor).toBe(0);
    expect(inter.sgstMinor).toBe(0);
    expect(inter.igstMinor).toBe(14382);
    expect(inter.totalAmountMinor).toBe(94282);

    // Odd-paisa tax split (e.g. 5 * 18% = 0.9 -> 1 paisa): cgst + sgst still equals total tax
    const odd = calculateGstBreakdown({
      subtotalMinor: 5,
      gstRatePercent: 18,
      sellerStateCode: '29',
      customerStateCode: '29',
    });
    expect(odd.cgstMinor + odd.sgstMinor).toBe(odd.taxAmountMinor);
  });

  it('rolls over Financial Year at April 1 IST and maintains gap-free unique sequential numbers under concurrency', async () => {
    // 2026-03-31 18:29:59 UTC == 2026-03-31 23:59:59 IST -> FY 2025-26
    expect(getIndianFinancialYear('2026-03-31T18:29:59.000Z')).toBe('2025-26');
    // 2026-03-31 18:30:01 UTC == 2026-04-01 00:00:01 IST -> FY 2026-27
    expect(getIndianFinancialYear('2026-03-31T18:30:01.000Z')).toBe('2026-27');

    const store = getDataStore();
    const seeded = await store.upsertUserFromAuth({
      firebaseUid: 'uid_seq_test',
      email: 'seq@brand.in',
      emailVerified: true,
      displayName: 'Seq Test',
      mfaEnrolled: true,
    });
    const tenant = await store.createTenant(seeded.user.id, { name: 'Seq Brand' });

    const fyOld = await store.createInvoice({
      tenantId: tenant.tenant.id,
      subscriptionId: null,
      documentType: 'INVOICE',
      relatedInvoiceId: null,
      invoicePrefix: 'RTOIQ',
      planId: 'PRO',
      billingCycle: 'MONTHLY',
      subtotalMinor: 79900,
      taxRatePercent: 18,
      taxType: 'IGST',
      cgstMinor: 0,
      sgstMinor: 0,
      igstMinor: 14382,
      taxAmountMinor: 14382,
      amountMinor: 94282,
      currency: 'INR',
      sacCode: '998314',
      lineItems: [],
      sellerSnapshot: { legalName: 'RTOIQ', stateCode: '29', gstin: process.env.SELLER_GSTIN! },
      buyerSnapshot: { legalName: 'Seq Brand', stateCode: '27', gstin: '' },
      status: 'PAID',
      providerPaymentId: 'pay_fy_old',
      issuedAt: '2026-03-31T18:29:59.000Z',
      paidAt: '2026-03-31T18:29:59.000Z',
      storageDriver: 'postgres_encrypted',
    });
    expect(fyOld.financialYear).toBe('2025-26');
    expect(fyOld.invoiceNumber).toBe('RTOIQ/2025-26/00001');

    // Concurrent issuance in FY 2026-27 -> strictly unique 1..15 with zero gaps/duplicates
    const concurrent = await Promise.all(
      Array.from({ length: 15 }, (_, idx) =>
        store.createInvoice({
          tenantId: tenant.tenant.id,
          subscriptionId: null,
          documentType: 'INVOICE',
          relatedInvoiceId: null,
          invoicePrefix: 'RTOIQ',
          planId: 'PRO',
          billingCycle: 'MONTHLY',
          subtotalMinor: 79900,
          taxRatePercent: 18,
          taxType: 'IGST',
          cgstMinor: 0,
          sgstMinor: 0,
          igstMinor: 14382,
          taxAmountMinor: 14382,
          amountMinor: 94282,
          currency: 'INR',
          sacCode: '998314',
          lineItems: [],
          sellerSnapshot: { legalName: 'RTOIQ', stateCode: '29', gstin: process.env.SELLER_GSTIN! },
          buyerSnapshot: { legalName: 'Seq Brand', stateCode: '27', gstin: '' },
          status: 'PAID',
          providerPaymentId: `pay_conc_${idx}`,
          issuedAt: '2026-04-02T10:00:00.000Z',
          paidAt: '2026-04-02T10:00:00.000Z',
          storageDriver: 'postgres_encrypted',
        })
      )
    );

    const seqNums = concurrent.map((i) => i.sequenceNumber).sort((a, b) => a - b);
    expect(seqNums).toEqual(Array.from({ length: 15 }, (_, i) => i + 1));
    const docNums = new Set(concurrent.map((i) => i.invoiceNumber));
    expect(docNums.size).toBe(15);
    expect(docNums.has('RTOIQ/2026-27/00001')).toBe(true);
    expect(docNums.has('RTOIQ/2026-27/00015')).toBe(true);
  });

  it('enforces auth, RBAC, and cross-tenant isolation on billing profile, GST checkout, PDF downloads, and refund credit notes', async () => {
    const app = createApiApp();
    const store = getDataStore();

    // Unauthenticated rejected
    await request(app).get('/api/billing/profile').expect(401);
    await request(app).put('/api/billing/profile').send({}).expect(401);
    await request(app).get('/api/billing/invoices/any-id/pdf').expect(401);

    const sessA = await request(app)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_owner_a')
      .expect(200);
    const tenantAId = sessA.body.tenant.id as string;

    await request(app)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_owner_b')
      .expect(200);

    // Add ANALYST to tenant A -> cannot mutate GST billing profile (403)
    const analystBoot = await request(app)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_analyst_a')
      .expect(200);
    const analystUserId = analystBoot.body.user.id as string;
    const inv = await store.createTenantInvitation({
      tenantId: tenantAId,
      email: 'analyst@brand-a.in',
      displayName: 'Analyst A',
      role: 'ANALYST',
      tokenHash: crypto.createHash('sha256').update('analyst_invite_tok_123456').digest('hex'),
      invitedBy: sessA.body.user.id,
      expiresAt: new Date(Date.now() + 86400 * 1000).toISOString(),
    });
    expect(inv.id).toBeTruthy();
    await store.acceptTenantInvitation(
      crypto.createHash('sha256').update('analyst_invite_tok_123456').digest('hex'),
      (await store.getUserById(analystUserId))!
    );

    const validKaGstin = makeValidGstin('29AAACH7409R1Z');
    await request(app)
      .put('/api/billing/profile')
      .set('Authorization', 'Bearer tok_analyst_a')
      .set('X-Tenant-Id', tenantAId)
      .send({
        legalName: 'Brand A Retail Pvt Ltd',
        billingEmail: 'finance@brand-a.in',
        billingAddress: '10 Church St, Bengaluru 560001',
        billingStateCode: '29',
        gstin: validKaGstin,
        pan: 'AAACH7409R',
      })
      .expect(403);

    // Reject state/GSTIN mismatch (GSTIN prefix 29 != state 27)
    await request(app)
      .put('/api/billing/profile')
      .set('Authorization', 'Bearer tok_owner_a')
      .send({
        legalName: 'Brand A Retail Pvt Ltd',
        billingEmail: 'finance@brand-a.in',
        billingAddress: '10 Church St, Mumbai 400001',
        billingStateCode: '27',
        gstin: validKaGstin,
        pan: 'AAACH7409R',
      })
      .expect(400);

    // Happy path save intra-state KA profile
    const saveProfileRes = await request(app)
      .put('/api/billing/profile')
      .set('Authorization', 'Bearer tok_owner_a')
      .send({
        legalName: 'Brand A Retail Pvt Ltd',
        billingEmail: 'finance@brand-a.in',
        billingAddress: '10 Church St, Bengaluru 560001',
        billingStateCode: '29',
        gstin: validKaGstin,
        pan: 'AAACH7409R',
      })
      .expect(200);
    expect(saveProfileRes.body.profile.billingStateName).toBe('Karnataka');
    expect(saveProfileRes.body.profile.gstin).toBe(validKaGstin);

    // Checkout applies intra-state CGST + SGST (9% + 9%) on tax-exclusive price
    const ckRes = await request(app)
      .post('/api/billing/checkout')
      .set('Authorization', 'Bearer tok_owner_a')
      .send({ planId: 'PRO', billingCycle: 'MONTHLY', currency: 'INR' })
      .expect(200);
    expect(ckRes.body.checkout.subtotalMinor).toBe(79900);
    expect(ckRes.body.checkout.taxType).toBe('CGST_SGST');
    expect(ckRes.body.checkout.cgstMinor).toBe(7191);
    expect(ckRes.body.checkout.sgstMinor).toBe(7191);
    expect(ckRes.body.checkout.igstMinor).toBe(0);
    expect(ckRes.body.checkout.taxAmountMinor).toBe(14382);
    expect(ckRes.body.checkout.totalAmountMinor).toBe(94282);

    // subscription.charged webhook creates sequential GST Tax Invoice, stores encrypted PDF, and emails billingEmail
    const chargedPayload = JSON.stringify({
      id: 'evt_gst_charged_1',
      event: 'subscription.charged',
      created_at: Math.floor(Date.now() / 1000),
      payload: {
        subscription: {
          entity: {
            id: 'sub_gst_001',
            notes: { tenantId: tenantAId, planId: 'PRO', billingCycle: 'MONTHLY' },
          },
        },
        payment: {
          entity: {
            id: 'pay_gst_001',
            subscription_id: 'sub_gst_001',
            amount: 94282,
            currency: 'INR',
          },
        },
      },
    });
    await request(app)
      .post('/api/billing/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Razorpay-Event-Id', 'evt_gst_charged_1')
      .set('X-Razorpay-Signature', signWebhook(chargedPayload))
      .send(chargedPayload)
      .expect(200);

    const statusRes = await request(app)
      .get('/api/billing/status')
      .set('Authorization', 'Bearer tok_owner_a')
      .expect(200);
    expect(statusRes.body.invoices.length).toBe(1);
    const invRec = statusRes.body.invoices[0];
    expect(invRec.documentType).toBe('INVOICE');
    expect(invRec.taxType).toBe('CGST_SGST');
    expect(invRec.subtotalMinor).toBe(79900);
    expect(invRec.cgstMinor).toBe(7191);
    expect(invRec.sgstMinor).toBe(7191);
    expect(invRec.amountMinor).toBe(94282);
    expect(invRec.emailedAt).toBeTruthy();

    const emailLogs = await store.listEmailDeliveries(tenantAId, 10);
    expect(emailLogs.some((e) => e.subject.includes(invRec.invoiceNumber))).toBe(true);

    // Owner A downloads valid %PDF- bytes
    const pdfRes = await request(app)
      .get(`/api/billing/invoices/${invRec.id}/pdf`)
      .set('Authorization', 'Bearer tok_owner_a')
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(pdfRes.headers['content-type']).toMatch(/application\/pdf/);
    expect((pdfRes.body as Buffer).subarray(0, 5).toString('ascii')).toBe('%PDF-');

    // Cross-tenant attempt by Owner B -> 404
    await request(app)
      .get(`/api/billing/invoices/${invRec.id}/pdf`)
      .set('Authorization', 'Bearer tok_owner_b')
      .expect(404);

    // refund.processed marks original invoice REFUNDED AND issues sequential GST Credit Note with downloadable PDF
    const refundPayload = JSON.stringify({
      id: 'evt_gst_refund_1',
      event: 'refund.processed',
      created_at: Math.floor(Date.now() / 1000) + 10,
      payload: {
        refund: {
          entity: {
            id: 'rfnd_gst_1',
            payment_id: 'pay_gst_001',
            amount: 94282,
          },
        },
        payment: {
          entity: {
            id: 'pay_gst_001',
            notes: { tenantId: tenantAId },
          },
        },
      },
    });
    await request(app)
      .post('/api/billing/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Razorpay-Event-Id', 'evt_gst_refund_1')
      .set('X-Razorpay-Signature', signWebhook(refundPayload))
      .send(refundPayload)
      .expect(200);

    const postRefund = await request(app)
      .get('/api/billing/status')
      .set('Authorization', 'Bearer tok_owner_a')
      .expect(200);
    const docs = postRefund.body.invoices as Array<{
      id: string;
      documentType: string;
      relatedInvoiceId: string | null;
      invoiceNumber: string;
      status: string;
      amountMinor: number;
    }>;
    expect(docs.length).toBe(2);
    const orig = docs.find((d) => d.id === invRec.id);
    const creditNote = docs.find((d) => d.documentType === 'CREDIT_NOTE');
    expect(orig?.status).toBe('REFUNDED');
    expect(creditNote).toBeTruthy();
    expect(creditNote?.relatedInvoiceId).toBe(invRec.id);
    expect(creditNote?.invoiceNumber).toMatch(/^RTOIQ-CN\/\d{4}-\d{2}\/00001$/);
    expect(creditNote?.amountMinor).toBe(94282);

    // Credit Note PDF also downloads cleanly
    const cnPdfRes = await request(app)
      .get(`/api/billing/invoices/${creditNote!.id}/pdf`)
      .set('Authorization', 'Bearer tok_owner_a')
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect((cnPdfRes.body as Buffer).subarray(0, 5).toString('ascii')).toBe('%PDF-');
  });
});
