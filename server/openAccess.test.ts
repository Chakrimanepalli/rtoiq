import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiApp } from './app.ts';
import { setAppCheckVerifierForTest, setTokenVerifierForTest } from './auth.ts';
import { decryptSecret, encryptSecret, isForbiddenIpAddress } from './crypto.ts';
import { assertProductionStartupConfig, findMissingProductionServerVars, getServerConfig } from './env.ts';
import { OPEN_ACCESS_LIMITS, OPEN_ACCESS_RESOURCE_CAPS } from './plansCatalog.ts';
import { resolveRateLimitDriver } from './rateLimiter.ts';
import { getDataStore, resetMemoryStoreForTests } from './store.ts';
import { ensureTestDataFiles } from '../scripts/ensureTestData.ts';

const TEST_KEY = '11223344556677889900aabbccddeeff11223344556677889900aabbccddeeff';

describe('Open-Access Hardening: Fail-Closed Config, SSRF, Abuse Controls, Headers, Isolation & Hygiene', () => {
  const savedEnv = { ...process.env };

  beforeEach(() => {
    process.env.RTOIQ_OPEN_ACCESS = 'true';
    process.env.ENCRYPTION_KEY = TEST_KEY;
    delete process.env.DATABASE_URL;
    delete process.env.PUBLIC_APP_URL;
    delete process.env.CORS_ALLOWED_ORIGINS;
    delete process.env.REQUIRE_APP_CHECK;
    delete process.env.CRON_SECRET;
    resetMemoryStoreForTests();

    setAppCheckVerifierForTest(null);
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
          email: 'analyst.a@brand-a.in',
          emailVerified: true,
          displayName: 'Analyst A',
          authTimeSeconds: Math.floor(Date.now() / 1000),
          mfaVerified: true,
        };
      }
      if (token === 'tok_owner_a_nomfa') {
        return {
          uid: 'uid_owner_a',
          email: 'owner.a@brand-a.in',
          emailVerified: true,
          displayName: 'Owner A',
          authTimeSeconds: Math.floor(Date.now() / 1000),
          mfaVerified: false,
        };
      }
      throw new Error('Invalid token');
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    setAppCheckVerifierForTest(null);
    setTokenVerifierForTest(null);
    for (const key of Object.keys(process.env)) {
      if (!(key in savedEnv)) {
        delete process.env[key];
      }
    }
    Object.assign(process.env, savedEnv);
  });

  it('1. fails closed in production when RTOIQ_OPEN_ACCESS, DATABASE_URL, ENCRYPTION_KEY, HTTPS PUBLIC_APP_URL, or CORS_ALLOWED_ORIGINS are missing', () => {
    const baseCfg = getServerConfig();
    expect(baseCfg.openAccessMode).toBe(true);

    const validProdOpenCfg = {
      ...baseCfg,
      isProd: true,
      appEnv: 'production' as const,
      openAccessMode: true,
      openAccessEnvValid: true,
      publicAppUrl: 'https://rtoiq.com',
      corsAllowedOrigins: ['https://rtoiq.com'],
      hasExplicitCorsAllowedOrigins: true,
      databaseUrl: 'postgresql://user:pass@db.example.com:5432/rtoiq',
      encryptionKeyHexOrBase64: TEST_KEY,
      cronSecret: 'c'.repeat(40),
      firebaseProjectId: 'careful-rex-spz3c',
      razorpayKeyId: '',
      razorpayKeySecret: '',
      razorpayWebhookSecret: '',
    };

    // Valid open-access production config succeeds without Razorpay/GST vars
    expect(() => assertProductionStartupConfig(validProdOpenCfg)).not.toThrow();

    // Missing or invalid RTOIQ_OPEN_ACCESS in production throws
    expect(() =>
      assertProductionStartupConfig({ ...validProdOpenCfg, openAccessEnvValid: false })
    ).toThrow(/RTOIQ_OPEN_ACCESS/);

    // Missing DATABASE_URL or ENCRYPTION_KEY in open-access production throws
    expect(() =>
      assertProductionStartupConfig({ ...validProdOpenCfg, databaseUrl: '' })
    ).toThrow(/DATABASE_URL/);
    expect(() =>
      assertProductionStartupConfig({ ...validProdOpenCfg, encryptionKeyHexOrBase64: '' })
    ).toThrow(/ENCRYPTION_KEY/);

    // Missing or too-short CRON_SECRET is a startup configuration failure, not a silent no-op for cron jobs
    expect(() => assertProductionStartupConfig({ ...validProdOpenCfg, cronSecret: '' })).toThrow(/CRON_SECRET/);
    expect(() => assertProductionStartupConfig({ ...validProdOpenCfg, cronSecret: 'short' })).toThrow(/CRON_SECRET/);

    // Commercial mode (open access off) additionally requires a dedicated TRIAL_CLAIM_HMAC_KEY (>= 32 chars), no fallback.
    const commercialCfg = { ...getServerConfig(), ...validProdOpenCfg, openAccessMode: false };
    const savedHmac = process.env.TRIAL_CLAIM_HMAC_KEY;
    try {
      delete process.env.TRIAL_CLAIM_HMAC_KEY;
      expect(findMissingProductionServerVars(commercialCfg as never)).toContain('TRIAL_CLAIM_HMAC_KEY');
      process.env.TRIAL_CLAIM_HMAC_KEY = 'too-short';
      expect(findMissingProductionServerVars(commercialCfg as never)).toContain('TRIAL_CLAIM_HMAC_KEY');
      process.env.TRIAL_CLAIM_HMAC_KEY = 'k'.repeat(40);
      expect(findMissingProductionServerVars(commercialCfg as never)).not.toContain('TRIAL_CLAIM_HMAC_KEY');
      // Open-access mode does not need it (trials are disabled there).
      delete process.env.TRIAL_CLAIM_HMAC_KEY;
      expect(findMissingProductionServerVars({ ...commercialCfg, openAccessMode: true } as never)).not.toContain('TRIAL_CLAIM_HMAC_KEY');
    } finally {
      if (savedHmac === undefined) delete process.env.TRIAL_CLAIM_HMAC_KEY;
      else process.env.TRIAL_CLAIM_HMAC_KEY = savedHmac;
    }

    // Missing/non-https PUBLIC_APP_URL or missing CORS_ALLOWED_ORIGINS throws
    expect(() =>
      assertProductionStartupConfig({ ...validProdOpenCfg, publicAppUrl: 'http://rtoiq.com' })
    ).toThrow(/PUBLIC_APP_URL/);
    expect(() =>
      assertProductionStartupConfig({ ...validProdOpenCfg, hasExplicitCorsAllowedOrigins: false })
    ).toThrow(/CORS_ALLOWED_ORIGINS/);

    // Production runtime guards in store, crypto, and rateLimiter fail closed without backing config
    const prevVitest = process.env.VITEST;
    const prevNodeEnv = process.env.NODE_ENV;
    try {
      delete process.env.VITEST;
      process.env.APP_ENV = 'production';
      process.env.NODE_ENV = 'production';
      process.env.RTOIQ_OPEN_ACCESS = 'true';
      process.env.PUBLIC_APP_URL = 'https://rtoiq.com';
      process.env.CORS_ALLOWED_ORIGINS = 'https://rtoiq.com';
      process.env.FIREBASE_PROJECT_ID = 'careful-rex-spz3c';
      delete process.env.DATABASE_URL;
      delete process.env.ENCRYPTION_KEY;
      delete process.env.REDIS_URL;

      expect(() => encryptSecret('shpat_prod_secret')).toThrow(/ENCRYPTION_KEY/i);
      expect(() => resolveRateLimitDriver(null)).toThrow(/Shared rate limiter/i);

      process.env.ENCRYPTION_KEY = TEST_KEY;
      expect(() => getDataStore()).toThrow(/DATABASE_URL/i);
    } finally {
      if (prevVitest === undefined) delete process.env.VITEST;
      else process.env.VITEST = prevVitest;
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
    }
  });

  it('2. blocks private/CGNAT/IPv6 SSRF ranges, non-myshopify Shopify hosts, DNS rebinding, 3xx redirects, and upstream error leakage', async () => {
    // IP classification checks (IPv4 & IPv6)
    for (const forbidden of [
      '127.0.0.1',
      '10.0.0.1',
      '100.64.0.1',
      '169.254.169.254',
      '192.168.1.50',
      '172.16.0.1',
      '224.0.0.1',
      '0.0.0.0',
      '::1',
      '::',
      'fc00::1',
      'fd12:3456::1',
      'fe80::1',
      '::ffff:127.0.0.1',
      '::ffff:10.0.0.5',
      '64:ff9b::10.0.0.1',
    ]) {
      expect(isForbiddenIpAddress(forbidden), `Expected ${forbidden} to be blocked`).toBe(true);
    }
    expect(isForbiddenIpAddress('23.227.38.74')).toBe(false);
    expect(isForbiddenIpAddress('2606:4700:4700::1111')).toBe(false);

    // DNS rebinding / private A/AAAA answer blocked on credentials PUT
    const appRebind = createApiApp({
      autoRunWebhookWorker: false,
      dnsLookupFn: async () => [{ address: '::ffff:127.0.0.1', family: 6 }],
    });
    await request(appRebind)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_owner_a')
      .expect(200);

    await request(appRebind)
      .put('/api/integrations/woocommerce/credentials')
      .set('Authorization', 'Bearer tok_owner_a')
      .send({
        storeHost: 'https://rebind.merchant-store.example',
        consumerKey: 'ck_123456',
        consumerSecret: 'cs_123456',
      })
      .expect(400);

    // Shopify strictly requires *.myshopify.com
    const publicDnsApp = createApiApp({
      autoRunWebhookWorker: false,
      dnsLookupFn: async () => [{ address: '23.227.38.74', family: 4 }],
    });
    await request(publicDnsApp)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_owner_a')
      .expect(200);

    await request(publicDnsApp)
      .put('/api/integrations/shopify/credentials')
      .set('Authorization', 'Bearer tok_owner_a')
      .send({
        storeHost: 'https://evil-arbitrary-domain.com',
        accessToken: 'shpat_secret_12345',
      })
      .expect(400);

    await request(publicDnsApp)
      .put('/api/integrations/shopify/credentials')
      .set('Authorization', 'Bearer tok_owner_a')
      .send({
        storeHost: 'https://urbanloom-test.myshopify.com',
        accessToken: 'shpat_secret_12345',
      })
      .expect(200);

    // Redirect 3xx during sync is blocked (redirect: 'manual')
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    fetchMock.mockResolvedValueOnce(
      new Response('', {
        status: 302,
        headers: { location: 'http://169.254.169.254/latest/meta-data/' },
      })
    );
    const redirRes = await request(publicDnsApp)
      .post('/api/integrations/shopify/sync')
      .set('Authorization', 'Bearer tok_owner_a')
      .expect(502);
    expect(redirRes.body.error).toMatch(/redirect/i);
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('urbanloom-test.myshopify.com'),
      expect.objectContaining({ redirect: 'manual' })
    );

    // Upstream 500 response body is NOT leaked to the client
    fetchMock.mockResolvedValueOnce(
      new Response('INTERNAL_DB_STACK_TRACE_SECRET_TOKEN_XYZ', { status: 500 })
    );
    const upstreamErrRes = await request(publicDnsApp)
      .post('/api/integrations/shopify/sync')
      .set('Authorization', 'Bearer tok_owner_a')
      .expect(502);
    expect(JSON.stringify(upstreamErrRes.body)).not.toContain('INTERNAL_DB_STACK_TRACE_SECRET_TOKEN_XYZ');
  });

  it('3. enforces App Check (when enabled), sane open-access limits, anti-spam-relay email allowlist, and hides internals on /api/health', async () => {
    process.env.REQUIRE_APP_CHECK = 'true';
    process.env.CRON_SECRET = 'cron_test_secret_value_0123456789';
    setAppCheckVerifierForTest(async (token) => {
      if (token === 'valid_appcheck_tok') return { appId: 'app_1' };
      throw new Error('Bad AppCheck');
    });

    const app = createApiApp({ autoRunWebhookWorker: false });

    // Minimal /api/health hides internal topology/env flags and sends strict security headers without unsafe-inline scripts
    const health = await request(app).get('/api/health').set('Host', 'rtoiq.com');
    expect(health.status).toBe(200);
    expect(health.body).toEqual({ ok: true });
    expect(health.body.openAccessMode).toBeUndefined();
    expect(health.body.webhooksFailClosed).toBeUndefined();
    expect(health.body.env).toBeUndefined();
    // A fully configured (non-production) app is ready
    expect((await request(app).get('/api/health/ready').set('Host', 'rtoiq.com')).status).toBe(200);
    const csp = String(health.headers['content-security-policy'] || '');
    expect(csp).toContain("script-src 'self'");

    const vercelConfig = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'vercel.json'), 'utf8')
    ) as {
      headers: Array<{ source: string; headers: Array<{ key: string; value: string }> }>;
      crons: Array<{ path: string; schedule: string }>;
    };
    const rootCsp =
      vercelConfig.headers
        .find((h) => h.source === '/(.*)')
        ?.headers.find((h) => h.key === 'Content-Security-Policy')?.value || '';
    const scriptDirective = rootCsp.split('script-src')[1]?.split(';')[0] || '';
    expect(scriptDirective).toContain("'self'");
    expect(scriptDirective).not.toContain("'unsafe-inline'");
    const apiCacheHeader =
      vercelConfig.headers
        .find((h) => h.source === '/api/(.*)')
        ?.headers.find((h) => h.key === 'Cache-Control')?.value || '';
    expect(apiCacheHeader).toContain('no-store');
    expect(vercelConfig.crons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: '/api/cron/retention-purge', schedule: '0 2 * * *' }),
      ])
    );

    // Unauthenticated without App Check rejected; with App Check succeeds + sends Cache-Control: no-store
    await request(app)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_owner_a')
      .expect(401);

    const sessA = await request(app)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_owner_a')
      .set('X-Firebase-AppCheck', 'valid_appcheck_tok')
      .expect(200);
    expect(sessA.headers['cache-control']).toContain('no-store');
    expect(sessA.body.entitlements.limits).toEqual(OPEN_ACCESS_LIMITS);

    // Sane limits enforced: maxWorkspaces = 5 (1 default + 4 new -> 6th returns 402)
    const maxWs = Number(OPEN_ACCESS_LIMITS.maxWorkspaces);
    expect(maxWs).toBeGreaterThan(1);
    for (let i = 2; i <= maxWs; i += 1) {
      await request(app)
        .post('/api/workspaces')
        .set('Authorization', 'Bearer tok_owner_a')
        .set('X-Firebase-AppCheck', 'valid_appcheck_tok')
        .send({ name: `Storefront ${i}` })
        .expect(201);
    }
    await request(app)
      .post('/api/workspaces')
      .set('Authorization', 'Bearer tok_owner_a')
      .set('X-Firebase-AppCheck', 'valid_appcheck_tok')
      .send({ name: 'Storefront Overflow' })
      .expect(402);

    // maxApiKeys = 5 (6th returns 429) and plaintext key only returned on creation
    let firstPlainKey = '';
    for (let i = 1; i <= OPEN_ACCESS_RESOURCE_CAPS.maxApiKeys; i += 1) {
      const kRes = await request(app)
        .post('/api/api-keys')
        .set('Authorization', 'Bearer tok_owner_a')
        .set('X-Firebase-AppCheck', 'valid_appcheck_tok')
        .send({ name: `Key ${i}`, scopes: ['risk:check'] })
        .expect(201);
      if (i === 1) firstPlainKey = kRes.body.plaintextKey;
    }
    await request(app)
      .post('/api/api-keys')
      .set('Authorization', 'Bearer tok_owner_a')
      .set('X-Firebase-AppCheck', 'valid_appcheck_tok')
      .send({ name: 'Key Overflow', scopes: ['risk:check'] })
      .expect(429);

    const listedKeys = await request(app)
      .get('/api/api-keys')
      .set('Authorization', 'Bearer tok_owner_a')
      .expect(200);
    expect(JSON.stringify(listedKeys.body)).not.toContain(firstPlainKey);

    // Server-to-server X-Tenant-Api-Key /api/risk/check works without App Check token
    await request(app)
      .post('/api/risk/check')
      .set('X-Tenant-Api-Key', firstPlainKey)
      .send({ customerId: 'CUST-1', paymentMode: 'COD', orderValue: 1200 })
      .expect(200);

    // Backup payload size limit (>5 MiB -> 413) & omits plaintext payload on creation
    const oversizedNotes = 'x'.repeat(OPEN_ACCESS_RESOURCE_CAPS.maxBackupBytes + 1024);
    await request(app)
      .post('/api/backups')
      .set('Authorization', 'Bearer tok_owner_a')
      .set('X-Firebase-AppCheck', 'valid_appcheck_tok')
      .send({
        backupType: 'manual',
        payload: { orders: [], reviews: { huge: oversizedNotes }, notifications: [] },
      })
      .expect(413);

    const bkCreate = await request(app)
      .post('/api/backups')
      .set('Authorization', 'Bearer tok_owner_a')
      .set('X-Firebase-AppCheck', 'valid_appcheck_tok')
      .send({
        backupType: 'manual',
        payload: { orders: [], reviews: {}, notifications: [] },
      })
      .expect(201);
    expect(bkCreate.body.backup.payload).toBeUndefined();

    // Anti-spam-relay on /api/alerts/email: stranger blocked (403), own email allowed
    const strangerEmail = await request(app)
      .post('/api/alerts/email')
      .set('Authorization', 'Bearer tok_owner_a')
      .set('X-Firebase-AppCheck', 'valid_appcheck_tok')
      .send({
        recipients: ['victim@external-domain.org'],
        title: 'Test alert',
        message: 'Testing spam relay guard',
        severity: 'high',
      });
    expect(strangerEmail.status).toBe(403);
    expect(strangerEmail.body.code).toBe('RECIPIENT_NOT_ALLOWED');

    await request(app)
      .post('/api/alerts/email')
      .set('Authorization', 'Bearer tok_owner_a')
      .set('X-Firebase-AppCheck', 'valid_appcheck_tok')
      .send({
        recipients: ['owner.a@brand-a.in'],
        title: 'Test self alert',
        message: 'Allowed recipient',
        severity: 'high',
      })
      .expect(200);

    // Protected cron endpoints require valid CRON_SECRET Bearer token
    await request(app).get('/api/cron/retention-purge').expect(401);
    await request(app)
      .get('/api/cron/retention-purge')
      .set('Authorization', 'Bearer wrong_secret')
      .expect(401);
    await request(app)
      .get('/api/cron/retention-purge')
      .set('Authorization', 'Bearer cron_test_secret_value_0123456789')
      .expect(200);
    await request(app).get('/api/cron/billing-maintenance').expect(401);
    await request(app)
      .get('/api/cron/billing-maintenance')
      .set('Authorization', 'Bearer wrong_secret')
      .expect(401);

    // Billing endpoints remain disabled with 410 while auth is still enforced first
    await request(app)
      .post('/api/billing/checkout')
      .set('Authorization', 'Bearer tok_owner_a')
      .send({ planId: 'PRO', billingCycle: 'MONTHLY', currency: 'INR' })
      .expect(410);
  });

  it('3b. blocks fake X-Api-Key / X-Tenant-Api-Key App Check bypass on /api/auth/session while allowing valid API keys on /api/risk/check', async () => {
    process.env.REQUIRE_APP_CHECK = 'true';
    setAppCheckVerifierForTest(async (token) => {
      if (token === 'valid_appcheck_tok') return { appId: 'app_1' };
      throw new Error('Bad AppCheck');
    });

    const app = createApiApp({ autoRunWebhookWorker: false });

    // Fake X-Api-Key or X-Tenant-Api-Key without App Check must fail with 401 APP_CHECK_REQUIRED
    const fakeKeySession1 = await request(app)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_owner_a')
      .set('X-Api-Key', 'x')
      .expect(401);
    expect(fakeKeySession1.body.code).toBe('APP_CHECK_REQUIRED');

    const fakeKeySession2 = await request(app)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_owner_a')
      .set('X-Tenant-Api-Key', 'x')
      .expect(401);
    expect(fakeKeySession2.body.code).toBe('APP_CHECK_REQUIRED');

    // Valid test App Check token passes
    await request(app)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_owner_a')
      .set('X-Firebase-AppCheck', 'valid_appcheck_tok')
      .expect(200);

    // Create a legitimate scoped API key for /api/risk/check
    const keyRes = await request(app)
      .post('/api/api-keys')
      .set('Authorization', 'Bearer tok_owner_a')
      .set('X-Firebase-AppCheck', 'valid_appcheck_tok')
      .send({ name: 'Checkout Risk Key', scopes: ['risk:check'] })
      .expect(201);
    const validKey = String(keyRes.body.plaintextKey || '');
    expect(validKey).toBeTruthy();

    // API-key route (/api/risk/check) succeeds with valid key and no App Check token
    const riskWithTenantKey = await request(app)
      .post('/api/risk/check')
      .set('X-Tenant-Api-Key', validKey)
      .send({ customerId: 'CUST-VALID-KEY', paymentMode: 'COD', orderValue: 1500 })
      .expect(200);
    expect(riskWithTenantKey.body.ok).toBe(true);

    await request(app)
      .post('/api/risk/check')
      .set('X-Api-Key', validKey)
      .send({ customerId: 'CUST-VALID-KEY-2', paymentMode: 'COD', orderValue: 1500 })
      .expect(200);

    // API-key route rejects invalid key (even without App Check)
    const invalidKeyRes = await request(app)
      .post('/api/risk/check')
      .set('X-Tenant-Api-Key', 'rtoiq_invalid_key_0000')
      .send({ customerId: 'CUST-BAD-KEY', paymentMode: 'COD', orderValue: 1500 })
      .expect(401);
    expect(invalidKeyRes.body.code).toBe('INVALID_API_KEY');

    const invalidAliasKeyRes = await request(app)
      .post('/api/risk/check')
      .set('X-Api-Key', 'x')
      .send({ customerId: 'CUST-BAD-KEY-2', paymentMode: 'COD', orderValue: 1500 })
      .expect(401);
    expect(invalidAliasKeyRes.body.code).toBe('INVALID_API_KEY');

    // Browser/Firebase Bearer auth on /api/risk/check still requires App Check when REQUIRE_APP_CHECK=true
    const bearerNoAppCheck = await request(app)
      .post('/api/risk/check')
      .set('Authorization', 'Bearer tok_owner_a')
      .send({ customerId: 'CUST-BEARER-NO-AC', paymentMode: 'COD', orderValue: 1500 })
      .expect(401);
    expect(bearerNoAppCheck.body.code).toBe('APP_CHECK_REQUIRED');

    await request(app)
      .post('/api/risk/check')
      .set('Authorization', 'Bearer tok_owner_a')
      .set('X-Firebase-AppCheck', 'valid_appcheck_tok')
      .send({ customerId: 'CUST-BEARER-AC', paymentMode: 'COD', orderValue: 1500 })
      .expect(200);
  });

  it('4. strictly isolates tenant B from reading or modifying tenant A orders, reviews, integrations, backups, invitations, and API keys', async () => {
    const app = createApiApp({ autoRunWebhookWorker: false });

    const sessA = await request(app)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_owner_a')
      .expect(200);
    const sessB = await request(app)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_owner_b')
      .expect(200);

    const tenantA = sessA.body.tenant.id as string;

    // Seed Tenant A resources
    await request(app)
      .post('/api/risk/sync-index')
      .set('Authorization', 'Bearer tok_owner_a')
      .send({
        orders: [
          {
            orderId: 'ORD-TENANT-A-99',
            orderDate: '2026-11-20',
            customerId: 'CUST-A-SECRET',
            phone: '9876543210',
            address: '100 Feet Road, Indiranagar',
            pincode: '560038',
            paymentMode: 'COD',
            orderValue: 4999,
            orderStatus: 'RTO',
            returnFlag: true,
          },
        ],
      })
      .expect(200);

    await request(app)
      .put('/api/reviews/CUST-A-SECRET')
      .set('Authorization', 'Bearer tok_owner_a')
      .send({ decision: 'cod_restricted', notes: 'Tenant A private review', riskScoreAtReview: 90 })
      .expect(200);

    const bkA = await request(app)
      .post('/api/backups')
      .set('Authorization', 'Bearer tok_owner_a')
      .send({ backupType: 'manual', payload: { orders: [{ orderId: 'ORD-A-BK' }], reviews: {}, notifications: [] } })
      .expect(201);
    const bkAId = bkA.body.backup.id as string;

    const invA = await request(app)
      .post('/api/team/invitations')
      .set('Authorization', 'Bearer tok_owner_a')
      .send({ email: 'analyst.a@brand-a.in', role: 'ANALYST' })
      .expect(201);
    const invAId = invA.body.invitation.id as string;

    const keyA = await request(app)
      .post('/api/api-keys')
      .set('Authorization', 'Bearer tok_owner_a')
      .send({ name: 'Tenant A Key', scopes: ['risk:check'] })
      .expect(201);
    const keyAId = keyA.body.apiKey.id as string;

    await request(app)
      .put('/api/integrations/shiprocket/credentials')
      .set('Authorization', 'Bearer tok_owner_a')
      .send({ webhookSecret: 'shiprocket_secret_A_999' })
      .expect(200);

    // Attempt 1: User B passes Tenant A header -> all rejected with 403 TENANT_ACCESS_DENIED
    await request(app)
      .get('/api/reviews')
      .set('Authorization', 'Bearer tok_owner_b')
      .set('X-Tenant-Id', tenantA)
      .expect(403);
    await request(app)
      .put('/api/reviews/CUST-A-SECRET')
      .set('Authorization', 'Bearer tok_owner_b')
      .set('X-Tenant-Id', tenantA)
      .send({ decision: 'approved', notes: 'tamper' })
      .expect(403);
    await request(app)
      .get('/api/integrations/status')
      .set('Authorization', 'Bearer tok_owner_b')
      .set('X-Tenant-Id', tenantA)
      .expect(403);
    await request(app)
      .get(`/api/backups/${bkAId}`)
      .set('Authorization', 'Bearer tok_owner_b')
      .set('X-Tenant-Id', tenantA)
      .expect(403);
    await request(app)
      .delete(`/api/team/invitations/${invAId}`)
      .set('Authorization', 'Bearer tok_owner_b')
      .set('X-Tenant-Id', tenantA)
      .expect(403);
    await request(app)
      .delete(`/api/api-keys/${keyAId}`)
      .set('Authorization', 'Bearer tok_owner_b')
      .set('X-Tenant-Id', tenantA)
      .expect(403);

    // Attempt 2: User B uses their own tenant context and tries accessing Tenant A IDs or Tenant A orders
    const riskB = await request(app)
      .post('/api/risk/check')
      .set('Authorization', 'Bearer tok_owner_b')
      .send({ customerId: 'CUST-A-SECRET', phone: '9876543210', paymentMode: 'COD', orderValue: 4999 })
      .expect(200);
    expect(riskB.body.ledgerOrdersEvaluated).toBe(0);

    const revB = await request(app)
      .get('/api/reviews')
      .set('Authorization', 'Bearer tok_owner_b')
      .expect(200);
    expect(revB.body.reviews).toEqual([]);

    const intB = await request(app)
      .get('/api/integrations/status')
      .set('Authorization', 'Bearer tok_owner_b')
      .expect(200);
    expect(intB.body.connectors.shiprocket.tokenConfigured).toBe(false);

    await request(app)
      .get(`/api/backups/${bkAId}`)
      .set('Authorization', 'Bearer tok_owner_b')
      .expect(404);
    await request(app)
      .post(`/api/backups/${bkAId}/restore`)
      .set('Authorization', 'Bearer tok_owner_b')
      .expect(404);
    await request(app)
      .delete(`/api/backups/${bkAId}`)
      .set('Authorization', 'Bearer tok_owner_b')
      .expect(404);
    await request(app)
      .delete(`/api/team/invitations/${invAId}`)
      .set('Authorization', 'Bearer tok_owner_b')
      .expect(404);
    await request(app)
      .delete(`/api/api-keys/${keyAId}`)
      .set('Authorization', 'Bearer tok_owner_b')
      .expect(404);

    // MFA enforcement on SSE Bearer stream
    await request(app)
      .patch('/api/tenants/current')
      .set('Authorization', 'Bearer tok_owner_a')
      .send({ requireMfa: true })
      .expect(200);

    const sseDenied = await request(app)
      .get('/api/integrations/stream')
      .set('Authorization', 'Bearer tok_owner_a_nomfa')
      .set('X-Tenant-Id', tenantA);
    expect(sseDenied.status).toBe(403);
    expect(sseDenied.body.code).toBe('MFA_REQUIRED');

    // ensureTestDataFiles refuses to run against production
    const prevVitest = process.env.VITEST;
    const prevNodeEnv = process.env.NODE_ENV;
    try {
      delete process.env.VITEST;
      process.env.APP_ENV = 'production';
      process.env.NODE_ENV = 'production';
      expect(() => ensureTestDataFiles()).toThrow(/strictly disabled in production/i);
    } finally {
      if (prevVitest === undefined) delete process.env.VITEST;
      else process.env.VITEST = prevVitest;
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
    }
  });

  it('5. boots serverless app without throwing when required production env vars are missing, serves 200 on /api/health, and returns clean 503 JSON on DB/Firebase init errors', async () => {
    const prevVitest = process.env.VITEST;
    const prevNodeEnv = process.env.NODE_ENV;
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    try {
      delete process.env.VITEST;
      process.env.APP_ENV = 'production';
      process.env.NODE_ENV = 'production';
      process.env.RTOIQ_OPEN_ACCESS = 'true';
      process.env.PUBLIC_APP_URL = 'https://rtoiq.com';
      process.env.CORS_ALLOWED_ORIGINS = 'https://rtoiq.com';
      delete process.env.DATABASE_URL;
      delete process.env.REDIS_URL;
      delete process.env.CRON_SECRET;
      delete process.env.FIREBASE_CLIENT_EMAIL;
      delete process.env.FIREBASE_PRIVATE_KEY;

      // Importing/creating app must NOT throw even when DATABASE_URL and CRON_SECRET are missing
      const app = createApiApp({ autoRunWebhookWorker: false });

      // Logs name the missing variables without printing secret values
      const loggedLines = [
        ...errorSpy.mock.calls.map((c) => c.join(' ')),
        ...warnSpy.mock.calls.map((c) => c.join(' ')),
      ].join('\n');
      expect(loggedLines).toContain('DATABASE_URL');
      expect(loggedLines).toContain('CRON_SECRET');

      // /api/health still returns 200 {"ok":true}
      const health = await request(app).get('/api/health').set('Host', 'rtoiq.com');
      expect(health.status).toBe(200);
      expect(health.body).toEqual({ ok: true });

      // Readiness reports the incomplete configuration as a visible failure, without naming variables
      const ready = await request(app).get('/api/health/ready').set('Host', 'rtoiq.com');
      expect(ready.status).toBe(503);
      expect(ready.body).toEqual({ ok: false, code: 'CONFIG_INCOMPLETE' });

      // Auth checks still enforce 401 when unauthenticated
      await request(app).post('/api/auth/session').expect(401);

      // Authenticated DB-dependent route returns clean JSON 503 without stack traces, SQL, or file paths
      const sessRes = await request(app)
        .post('/api/auth/session')
        .set('Authorization', 'Bearer tok_owner_a');
      expect(sessRes.status).toBe(503);
      expect(sessRes.body.code).toBe('DATABASE_UNAVAILABLE');
      const serialized = JSON.stringify(sessRes.body);
      expect(serialized).not.toMatch(/at\s+\w+\s+\(|SELECT\s+|INSERT\s+|\.ts:/i);

      // Firebase Admin failure returns clean JSON 503 without crashing
      setTokenVerifierForTest(async () => {
        throw new Error('FIREBASE_PROJECT_ID is not configured on the server.');
      });
      const fbFail = await request(app)
        .post('/api/auth/session')
        .set('Authorization', 'Bearer some_jwt');
      expect(fbFail.status).toBe(503);
      expect(fbFail.body.code).toBe('FIREBASE_UNAVAILABLE');
    } finally {
      if (prevVitest === undefined) delete process.env.VITEST;
      else process.env.VITEST = prevVitest;
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
    }
  });
});
