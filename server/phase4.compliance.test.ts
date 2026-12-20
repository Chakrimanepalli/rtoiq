import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fillLegalTemplate } from '../src/legal/constants.ts';
import { createApiApp } from './app.ts';
import { setTokenVerifierForTest } from './auth.ts';
import { setFirestoreEraserForTest } from './firebaseErasure.ts';
import { runDataRetentionPurge } from './jobs/dataRetentionPurge.ts';
import { getDataStore, resetMemoryStoreForTests } from './store.ts';

const TEST_KEY = '11223344556677889900aabbccddeeff11223344556677889900aabbccddeeff';

function extractZipEntryNamesAndTexts(zipBuf: Buffer): Record<string, string> {
  const files: Record<string, string> = {};
  let offset = 0;
  while (offset + 30 <= zipBuf.length) {
    const sig = zipBuf.readUInt32LE(offset);
    if (sig !== 0x04034b50) break;
    const compMethod = zipBuf.readUInt16LE(offset + 8);
    const compSize = zipBuf.readUInt32LE(offset + 18);
    const nameLen = zipBuf.readUInt16LE(offset + 26);
    const extraLen = zipBuf.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const dataStart = nameStart + nameLen + extraLen;
    const dataEnd = dataStart + compSize;
    const fileName = zipBuf.subarray(nameStart, nameStart + nameLen).toString('utf8');
    const compPayload = zipBuf.subarray(dataStart, dataEnd);
    const raw =
      compMethod === 8 ? zlib.inflateRawSync(compPayload) : compPayload;
    files[fileName] = raw.toString('utf8');
    offset = dataEnd;
  }
  return files;
}

async function addTenantMemberViaInvite(
  tenantId: string,
  invitedByUserId: string,
  userInput: { firebaseUid: string; email: string; displayName: string },
  role: 'ADMIN' | 'ANALYST' | 'VIEWER'
) {
  const store = getDataStore();
  const upserted = await store.upsertUserFromAuth({
    firebaseUid: userInput.firebaseUid,
    email: userInput.email,
    displayName: userInput.displayName,
    emailVerified: true,
    mfaEnrolled: true,
  });
  const tokenHash = crypto
    .createHash('sha256')
    .update(`invite-${tenantId}-${userInput.email}`)
    .digest('hex');
  await store.createTenantInvitation({
    tenantId,
    email: userInput.email,
    displayName: userInput.displayName,
    role,
    tokenHash,
    invitedBy: invitedByUserId,
    expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
  });
  await store.acceptTenantInvitation(tokenHash, upserted.user);
  return upserted.user;
}

describe('Phase 4: Legal Pages, security.txt, DPDP Consent/Export/Deletion & Retention Purge', () => {
  const savedEnv = { ...process.env };

  beforeEach(() => {
    process.env.ENCRYPTION_KEY = TEST_KEY;
    delete process.env.DATABASE_URL;
    resetMemoryStoreForTests();
    setFirestoreEraserForTest(null);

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
    setFirestoreEraserForTest(null);
    for (const key of Object.keys(process.env)) {
      if (!(key in savedEnv)) {
        delete process.env[key];
      }
    }
    Object.assign(process.env, savedEnv);
  });

  it('serves RFC 9116 /.well-known/security.txt and publishes finished legal pages with no review notice, no unfilled placeholders and no banned claims', async () => {
    const app = createApiApp();
    const res = await request(app).get('/.well-known/security.txt');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/plain/i);
    expect(res.text).toContain('Contact: mailto:');
    expect(res.text).toContain('Expires:');
    expect(res.text).toContain('Policy:');

    const legalDir = path.resolve(process.cwd(), 'src/legal');
    const files = ['privacy.md', 'terms.md', 'refund-policy.md', 'security.md', 'dpa.md', 'contact.md'];
    for (const file of files) {
      const content = fs.readFileSync(path.join(legalDir, file), 'utf8');
      expect(content).not.toContain('REQUIRES LEGAL REVIEW');
      expect(content.toLowerCase()).not.toContain('legal review');
      const filled = fillLegalTemplate(content);
      expect(filled).not.toMatch(/\{\{[A-Z_]+\}\}/);
      expect(filled.toLowerCase()).not.toContain('gstin:');
      expect(filled.toLowerCase()).not.toContain('registered office');
      expect(content.toLowerCase()).not.toContain('probability');
      expect(content.toLowerCase()).not.toContain('soc 2 type ii certified');
      expect(content.toLowerCase()).not.toContain('iso 27001 certified');
    }
  });

  it('records DPDP consent version/timestamp and enforces auth', async () => {
    const app = createApiApp();

    const unauth = await request(app).post('/api/auth/consent').send({ version: '2026-11-21' });
    expect(unauth.status).toBe(401);

    const sessionRes = await request(app)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_owner_a')
      .send({});
    expect(sessionRes.status).toBe(200);

    const consentRes = await request(app)
      .post('/api/auth/consent')
      .set('Authorization', 'Bearer tok_owner_a')
      .send({ version: '2026-11-21' });
    expect(consentRes.status).toBe(200);
    expect(consentRes.body.ok).toBe(true);
    expect(consentRes.body.version).toBe('2026-11-21');
    expect(typeof consentRes.body.consentedAt).toBe('string');
  });

  it('exports strict tenant-scoped JSON + CSV ZIP via GET /api/account/export', async () => {
    const app = createApiApp();

    const unauth = await request(app).get('/api/account/export');
    expect(unauth.status).toBe(401);

    const sessA = await request(app)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_owner_a')
      .send({});
    const sessB = await request(app)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_owner_b')
      .send({});
    expect(sessA.status).toBe(200);
    expect(sessB.status).toBe(200);

    const tenantA = sessA.body.tenant.id as string;
    const wsA = sessA.body.workspace.id as string;
    const tenantB = sessB.body.tenant.id as string;
    const wsB = sessB.body.workspace.id as string;

    const store = getDataStore();
    await store.replaceRiskIndexOrders(tenantA, wsA, [
      {
        orderId: 'ORD-A-100',
        orderDate: new Date().toISOString(),
        customerId: 'CUST-A-1',
        phone: '9876543210',
        address: 'Indiranagar, Bengaluru',
        pincode: '560038',
        paymentMode: 'COD',
        orderValue: 1499,
        orderStatus: 'Delivered',
        returnFlag: false,
        refundFlag: false,
        returnReason: '',
      },
    ]);
    await store.replaceRiskIndexOrders(tenantB, wsB, [
      {
        orderId: 'ORD-B-SECRET-999',
        orderDate: new Date().toISOString(),
        customerId: 'CUST-B-SECRET',
        phone: '9123456789',
        address: 'Colaba, Mumbai',
        pincode: '400001',
        paymentMode: 'PREPAID',
        orderValue: 8999,
        orderStatus: 'Delivered',
        returnFlag: false,
        refundFlag: false,
        returnReason: '',
      },
    ]);

    const exportRes = await request(app)
      .get('/api/account/export')
      .set('Authorization', 'Bearer tok_owner_a')
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
        res.on('error', (err: Error) => callback(err, Buffer.alloc(0)));
      });

    expect(exportRes.status).toBe(200);
    expect(exportRes.headers['content-type']).toMatch(/application\/zip/i);
    const buf = exportRes.body as Buffer;
    expect(buf.subarray(0, 2).toString('ascii')).toBe('PK');

    const entries = extractZipEntryNamesAndTexts(buf);
    expect(Object.keys(entries)).toEqual(
      expect.arrayContaining([
        'account.json',
        'workspaces.csv',
        'orders.csv',
        'reviews.csv',
        'invoices.csv',
        'audit_logs.csv',
      ])
    );

    expect(entries['orders.csv']).toContain('ORD-A-100');
    expect(entries['orders.csv']).not.toContain('ORD-B-SECRET-999');
    expect(entries['account.json']).toContain('owner.a@brand-a.in');
    expect(entries['account.json']).not.toContain('owner.b@brand-b.in');
  });

  it('enforces RBAC and per-plan data retention ceilings on PATCH /api/tenants/current', async () => {
    const app = createApiApp();
    const sessA = await request(app)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_owner_a')
      .send({});
    const tenantA = sessA.body.tenant.id as string;
    const ownerAId = sessA.body.user.id as string;

    await addTenantMemberViaInvite(
      tenantA,
      ownerAId,
      {
        firebaseUid: 'uid_analyst_a',
        email: 'analyst@brand-a.in',
        displayName: 'Analyst A',
      },
      'ANALYST'
    );

    // Cross-role: Analyst cannot edit retention settings
    const analystAttempt = await request(app)
      .patch('/api/tenants/current')
      .set('Authorization', 'Bearer tok_analyst_a')
      .set('X-Tenant-Id', tenantA)
      .send({ retentionDaysOrders: 60 });
    expect(analystAttempt.status).toBe(403);

    // FREE plan ceiling rejects > 90 days for orders
    const overLimit = await request(app)
      .patch('/api/tenants/current')
      .set('Authorization', 'Bearer tok_owner_a')
      .set('X-Tenant-Id', tenantA)
      .send({ retentionDaysOrders: 180 });
    expect(overLimit.status).toBe(402);
    expect(overLimit.body.code).toBe('PLAN_UPGRADE_REQUIRED');

    // Valid FREE retention window succeeds
    const validUpdate = await request(app)
      .patch('/api/tenants/current')
      .set('Authorization', 'Bearer tok_owner_a')
      .set('X-Tenant-Id', tenantA)
      .send({ retentionDaysOrders: 60, retentionDaysWebhooks: 14, retentionDaysBackups: 14 });
    expect(validUpdate.status).toBe(200);
    expect(validUpdate.body.tenant.retentionDaysOrders).toBe(60);
    expect(validUpdate.body.tenant.retentionDaysWebhooks).toBe(14);
  });

  it('supports DPDP 30-day soft-delete, immediate key/session revocation, blocks sole owner of multi-member org, and purges Postgres + Firestore on expiry while preserving anonymized GST invoices', async () => {
    const app = createApiApp();

    // Unauth delete
    const unauthDel = await request(app).delete('/api/account');
    expect(unauthDel.status).toBe(401);

    // Solo user A + Tenant A
    const sessA = await request(app)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_owner_a')
      .send({});
    const tenantA = sessA.body.tenant.id as string;
    const wsA = sessA.body.workspace.id as string;

    // Tenant B with two active members where Owner B is sole OWNER -> deletion blocked
    const sessB = await request(app)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_owner_b')
      .send({});
    const tenantB = sessB.body.tenant.id as string;
    const ownerBId = sessB.body.user.id as string;

    await addTenantMemberViaInvite(
      tenantB,
      ownerBId,
      {
        firebaseUid: 'uid_analyst_a',
        email: 'analyst@brand-a.in',
        displayName: 'Analyst A',
      },
      'ANALYST'
    );

    const blockedRes = await request(app)
      .delete('/api/account')
      .set('Authorization', 'Bearer tok_owner_b');
    expect(blockedRes.status).toBe(409);
    expect(blockedRes.body.code).toBe('ACCOUNT_DELETION_BLOCKED');

    // Create API key (BUSINESS entitlement unlocks /api/api-keys) & statutory GST invoice for Tenant A
    const store = getDataStore();
    await store.activateSubscriptionPlan({
      tenantId: tenantA,
      planId: 'BUSINESS',
      billingCycle: 'MONTHLY',
      status: 'ACTIVE',
      providerSubscriptionId: 'sub_phase4_key_test',
      providerCustomerId: 'cust_phase4_key',
      periodStartIso: new Date().toISOString(),
      periodEndIso: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
    });
    const keyRes = await request(app)
      .post('/api/api-keys')
      .set('Authorization', 'Bearer tok_owner_a')
      .set('X-Tenant-Id', tenantA)
      .send({ name: 'Checkout Key A' });
    expect(keyRes.status).toBe(201);
    const rawApiKey = keyRes.body.plaintextKey as string;
    await store.createInvoice({
      tenantId: tenantA,
      subscriptionId: null,
      documentType: 'INVOICE',
      relatedInvoiceId: null,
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
      lineItems: [
        {
          description: 'RTOIQ Pro Monthly',
          sacCode: '998314',
          quantity: 1,
          unitPriceMinor: 79900,
          taxableMinor: 79900,
        },
      ],
      sellerSnapshot: {
        legalName: 'RTOIQ Analytics Pvt Ltd',
        address: 'Bengaluru',
        gstin: '29ABCDE1234F1Z5',
        stateCode: '29',
      },
      buyerSnapshot: {
        legalName: 'Brand A Retail Pvt Ltd',
        billingAddress: 'Mumbai',
        stateCode: '27',
        stateName: 'Maharashtra',
        gstin: '',
        pan: '',
        billingEmail: 'finance@brand-a.in',
      },
      status: 'PAID',
      providerPaymentId: 'pay_phase4_gst_01',
      razorpaySubscriptionId: 'sub_phase4_01',
      razorpayOrderId: '',
      paidAt: new Date().toISOString(),
      invoicePrefix: 'RTOIQ',
      storageDriver: 'postgres_encrypted',
    });

    // Seed old data on Tenant B to verify retention purge cleans expired records on active tenants too
    const oldDate = new Date(Date.now() - 200 * 24 * 60 * 60 * 1000).toISOString();
    await store.replaceRiskIndexOrders(tenantB, sessB.body.workspace.id, [
      {
        orderId: 'ORD-B-EXPIRED',
        orderDate: oldDate,
        customerId: 'CUST-OLD',
        phone: '9999988888',
        address: 'Fort, Mumbai',
        pincode: '400001',
        paymentMode: 'COD',
        orderValue: 500,
        orderStatus: 'Delivered',
        returnFlag: false,
        refundFlag: false,
        returnReason: '',
      },
    ]);

    // Soft-delete Owner A (solo owner of Tenant A)
    const delRes = await request(app)
      .delete('/api/account')
      .set('Authorization', 'Bearer tok_owner_a');
    expect(delRes.status).toBe(200);
    expect(delRes.body.deleted).toBe(true);
    expect(delRes.body.purgedSoloTenantIds).toContain(tenantA);
    expect(delRes.body.revokedApiKeysCount).toBeGreaterThanOrEqual(1);
    const scheduledMs = Date.parse(delRes.body.deletionScheduledFor);
    expect(scheduledMs).toBeGreaterThan(Date.now() + 28 * 24 * 60 * 60 * 1000);

    // Immediately after soft-delete: session & API key must be rejected (401)
    const afterSession = await request(app)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_owner_a')
      .send({});
    expect(afterSession.status).toBe(401);

    const apiKeyCheck = await request(app)
      .post('/api/risk/check')
      .set('X-Api-Key', rawApiKey)
      .send({
        customerId: 'C1',
        pincode: '560038',
        orderValue: 1200,
        paymentMode: 'COD',
      });
    expect(apiKeyCheck.status).toBe(401);

    // Verify nightly retention worker + Firestore erasure before vs after 30 days
    const erasedUids: string[] = [];
    setFirestoreEraserForTest(async (uids) => {
      erasedUids.push(...uids);
      return { attemptedUsers: uids.length, erasedUsers: uids.length, deletedDocsCount: 4 };
    });

    // Day +1: Owner A not hard-purged yet, though Tenant B's 200d-old order IS purged (FREE ceiling 90d)
    const earlyPurge = await runDataRetentionPurge(new Date(Date.now() + 24 * 60 * 60 * 1000));
    expect(earlyPurge.hardDeletedUsers).toBe(0);
    expect(earlyPurge.expiredOrdersPurged).toBeGreaterThanOrEqual(1);
    expect(erasedUids.length).toBe(0);

    // Day +31: Owner A and Tenant A permanently purged + Firestore eraser invoked + GST invoice preserved with PII anonymized
    const finalPurge = await runDataRetentionPurge(
      new Date(Date.now() + 31 * 24 * 60 * 60 * 1000)
    );
    expect(finalPurge.hardDeletedUsers).toBe(1);
    expect(finalPurge.hardDeletedTenants).toBe(1);
    expect(erasedUids).toContain('uid_owner_a');

    // Statutory GST invoice kept with billingEmail scrubbed
    const invoicesA = await store.listInvoices(tenantA);
    expect(invoicesA.length).toBe(1);
    expect(invoicesA[0].buyerSnapshot.billingEmail).toBe('');
    expect(await store.getRiskIndexOrders(tenantA, wsA)).toHaveLength(0);
  });
});
