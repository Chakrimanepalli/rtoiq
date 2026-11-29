import crypto from 'node:crypto';
import http from 'node:http';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApiApp } from './app.ts';
import { setTokenVerifierForTest } from './auth.ts';
import { buildSampleWebhookPayload } from './connectors.ts';
import { runWebhookWorkerBatch } from './jobs/webhookWorker.ts';
import { MemoryRateLimitDriver } from './rateLimiter.ts';
import { createMemoryRealtimeBus } from './realtime.ts';
import { getDataStore, resetMemoryStoreForTests } from './store.ts';

function setupTestUsers() {
  setTokenVerifierForTest(async (token: string) => {
    if (token === 'tok_owner_a') {
      return {
        uid: 'uid_owner_a',
        email: 'ownera@d2cbrand.in',
        emailVerified: true,
        displayName: 'Owner A',
        authTimeSeconds: Math.floor(Date.now() / 1000) - 60,
        mfaVerified: true,
      };
    }
    if (token === 'tok_analyst_a') {
      return {
        uid: 'uid_analyst_a',
        email: 'analysta@d2cbrand.in',
        emailVerified: true,
        displayName: 'Analyst A',
        authTimeSeconds: Math.floor(Date.now() / 1000) - 60,
        mfaVerified: true,
      };
    }
    if (token === 'tok_owner_b') {
      return {
        uid: 'uid_owner_b',
        email: 'ownerb@otherstore.in',
        emailVerified: true,
        displayName: 'Owner B',
        authTimeSeconds: Math.floor(Date.now() / 1000) - 60,
        mfaVerified: true,
      };
    }
    throw new Error('Invalid test token');
  });
}

async function openSseReader(
  baseUrl: string,
  ticket: string
): Promise<{
  chunks: string[];
  close: () => void;
  waitForText: (substr: string, timeoutMs?: number) => Promise<void>;
}> {
  const chunks: string[] = [];
  let reqHandle: http.ClientRequest | null = null;
  let connectedResolve: (() => void) | null = null;
  const connectedPromise = new Promise<void>((resolve) => {
    connectedResolve = resolve;
  });

  reqHandle = http.get(`${baseUrl}/api/integrations/stream?ticket=${encodeURIComponent(ticket)}`, (res) => {
    res.setEncoding('utf8');
    res.on('data', (chunk: string) => {
      chunks.push(chunk);
      if (chunks.join('').includes('event: connected') && connectedResolve) {
        connectedResolve();
        connectedResolve = null;
      }
    });
  });

  await Promise.race([
    connectedPromise,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('SSE stream failed to connect in time')), 3000)
    ),
  ]);

  return {
    chunks,
    close: () => {
      reqHandle?.destroy();
    },
    waitForText: async (substr: string, timeoutMs = 2500) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (chunks.join('').includes(substr)) return;
        await new Promise((r) => setTimeout(r, 25));
      }
      throw new Error(`Timed out waiting for SSE chunk containing "${substr}". Got: ${chunks.join('')}`);
    },
  };
}

describe('Phase 5 Hosting, Cross-Instance Scale, Shared Rate Limiting & Webhook Queue', () => {
  beforeEach(() => {
    resetMemoryStoreForTests();
    setupTestUsers();
    process.env.ALLOW_TEST_BILLING_SANDBOX = 'true';
  });

  afterEach(() => {
    setTokenVerifierForTest(null);
    delete process.env.ALLOW_TEST_BILLING_SANDBOX;
    delete process.env.RATE_LIMIT_CHECKOUT_MAX;
    delete process.env.RATE_LIMIT_EXPORT_MAX;
  });

  it('consumes single-use stream tickets across instances and isolates SSE fan-out strictly per tenant', async () => {
    const sharedBus = createMemoryRealtimeBus();
    const app1 = createApiApp({ realtimeBus: sharedBus, autoRunWebhookWorker: false });
    const app2 = createApiApp({ realtimeBus: sharedBus, autoRunWebhookWorker: false });
    const store = getDataStore();

    const sessA = await request(app1)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_owner_a')
      .expect(200);
    const tenantA = sessA.body.tenant;

    const sessB = await request(app1)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_owner_b')
      .expect(200);
    const tenantB = sessB.body.tenant;

    await store.activateSubscriptionPlan({
      tenantId: tenantA.id,
      planId: 'PRO',
      billingCycle: 'MONTHLY',
      status: 'ACTIVE',
    });
    await store.activateSubscriptionPlan({
      tenantId: tenantB.id,
      planId: 'PRO',
      billingCycle: 'MONTHLY',
      status: 'ACTIVE',
    });

    // Tickets issued on Instance 1
    const ticketARes = await request(app1)
      .post('/api/integrations/stream-ticket')
      .set('Authorization', 'Bearer tok_owner_a')
      .expect(200);
    const ticketBRes = await request(app1)
      .post('/api/integrations/stream-ticket')
      .set('Authorization', 'Bearer tok_owner_b')
      .expect(200);

    const server2 = http.createServer(app2);
    await new Promise<void>((resolve) => server2.listen(0, '127.0.0.1', resolve));
    const addr = server2.address() as { port: number };
    const baseUrl2 = `http://127.0.0.1:${addr.port}`;

    // Connect both tenants' SSE clients on Instance 2 using tickets created on Instance 1
    const sseA = await openSseReader(baseUrl2, ticketARes.body.ticket);
    const sseB = await openSseReader(baseUrl2, ticketBRes.body.ticket);

    try {
      // Single-use enforcement across instances: replaying ticketA on Instance 2 is rejected
      await request(app2)
        .get(`/api/integrations/stream?ticket=${encodeURIComponent(ticketARes.body.ticket)}`)
        .expect(401);

      // Enqueue Tenant A webhook on Instance 1, process with worker + publish via shared bus
      await request(app1)
        .post(`/api/webhooks/t/${tenantA.slug}/shopify/orders`)
        .set('X-Shopify-Webhook-Id', 'shp_sse_cross_1')
        .send(buildSampleWebhookPayload('shopify'))
        .expect(200);

      const batch = await runWebhookWorkerBatch({ bus: sharedBus });
      expect(batch.processedCount).toBe(1);

      await sseA.waitForText('event: integration_orders');
      const aPayload = sseA.chunks.join('');
      expect(aPayload).toContain('SHP-9401');

      // Give event loop a brief tick to verify Tenant B NEVER receives Tenant A's event
      await new Promise((r) => setTimeout(r, 120));
      const bPayload = sseB.chunks.join('');
      expect(bPayload).not.toContain('integration_orders');
      expect(bPayload).not.toContain('SHP-9401');
    } finally {
      sseA.close();
      sseB.close();
      await new Promise<void>((resolve) => server2.close(() => resolve()));
      await sharedBus.close();
    }
  });

  it('supports ETag / If-None-Match conditional polling on /api/integrations/events', async () => {
    const app = createApiApp({ autoRunWebhookWorker: false });
    const store = getDataStore();

    const sessA = await request(app)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_owner_a')
      .expect(200);
    const tenantA = sessA.body.tenant;
    await store.activateSubscriptionPlan({
      tenantId: tenantA.id,
      planId: 'PRO',
      billingCycle: 'MONTHLY',
      status: 'ACTIVE',
    });

    await request(app)
      .post(`/api/webhooks/t/${tenantA.slug}/shiprocket/ndr`)
      .set('X-Event-Id', 'sr_etag_1')
      .send(buildSampleWebhookPayload('shiprocket'))
      .expect(200);

    const first = await request(app)
      .get('/api/integrations/events')
      .set('Authorization', 'Bearer tok_owner_a')
      .expect(200);
    const etag1 = first.headers.etag as string;
    expect(etag1).toBeTruthy();
    expect(first.body.events[0].status).toBe('RECEIVED');

    // Repeat with same ETag -> 304 Not Modified
    await request(app)
      .get('/api/integrations/events')
      .set('Authorization', 'Bearer tok_owner_a')
      .set('If-None-Match', etag1)
      .expect(304);

    // Worker completes the event -> stale ETag returns 200 with updated status
    await runWebhookWorkerBatch();
    const second = await request(app)
      .get('/api/integrations/events')
      .set('Authorization', 'Bearer tok_owner_a')
      .set('If-None-Match', etag1)
      .expect(200);
    expect(second.headers.etag).not.toBe(etag1);
    expect(second.body.events[0].status).toBe('PROCESSED');
  });

  it('enforces shared cross-instance rate limits per API key on checkout checks and per user on exports', async () => {
    process.env.RATE_LIMIT_CHECKOUT_MAX = '2';
    process.env.RATE_LIMIT_EXPORT_MAX = '1';

    const sharedRl = new MemoryRateLimitDriver();
    const app1 = createApiApp({ rateLimitDriver: sharedRl });
    const app2 = createApiApp({ rateLimitDriver: sharedRl });
    const store = getDataStore();

    const sessA = await request(app1)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_owner_a')
      .expect(200);
    await store.activateSubscriptionPlan({
      tenantId: sessA.body.tenant.id,
      planId: 'BUSINESS',
      billingCycle: 'MONTHLY',
      status: 'ACTIVE',
    });

    const sessB = await request(app1)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_owner_b')
      .expect(200);
    await store.activateSubscriptionPlan({
      tenantId: sessB.body.tenant.id,
      planId: 'BUSINESS',
      billingCycle: 'MONTHLY',
      status: 'ACTIVE',
    });

    const keyARes = await request(app1)
      .post('/api/api-keys')
      .set('Authorization', 'Bearer tok_owner_a')
      .send({ name: 'Key A' })
      .expect(201);
    const keyBRes = await request(app1)
      .post('/api/api-keys')
      .set('Authorization', 'Bearer tok_owner_b')
      .send({ name: 'Key B' })
      .expect(201);

    // Hit /api/risk/check across app1 then app2 with Key A -> 3rd call hits 429
    await request(app1)
      .post('/api/risk/check')
      .set('X-Tenant-Api-Key', keyARes.body.plaintextKey)
      .send({ customerId: 'C1', paymentMode: 'COD', orderValue: 1000 })
      .expect(200);
    await request(app2)
      .post('/api/risk/check')
      .set('X-Tenant-Api-Key', keyARes.body.plaintextKey)
      .send({ customerId: 'C1', paymentMode: 'COD', orderValue: 1000 })
      .expect(200);
    await request(app1)
      .post('/api/risk/check')
      .set('X-Tenant-Api-Key', keyARes.body.plaintextKey)
      .send({ customerId: 'C1', paymentMode: 'COD', orderValue: 1000 })
      .expect(429);

    // Key B has its own shared rate-limit bucket
    await request(app2)
      .post('/api/risk/check')
      .set('X-Tenant-Api-Key', keyBRes.body.plaintextKey)
      .send({ customerId: 'C2', paymentMode: 'COD', orderValue: 1000 })
      .expect(200);

    // Shared export limiter across app1 -> app2
    await request(app1)
      .get('/api/account/export')
      .set('Authorization', 'Bearer tok_owner_a')
      .expect(200);
    await request(app2)
      .get('/api/account/export')
      .set('Authorization', 'Bearer tok_owner_a')
      .expect(429);
  });

  it('queues multi-provider webhooks in <2s, enforces idempotency, retries with backoff to DEAD_LETTER, and recovers via RBAC retry endpoint', async () => {
    const app = createApiApp({ autoRunWebhookWorker: false });
    const store = getDataStore();

    const sessA = await request(app)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_owner_a')
      .expect(200);
    const tenantA = sessA.body.tenant;
    await store.activateSubscriptionPlan({
      tenantId: tenantA.id,
      planId: 'PRO',
      billingCycle: 'MONTHLY',
      status: 'ACTIVE',
    });

    // Invite analyst + owner B for RBAC and cross-tenant dead-letter tests
    const sessAnalyst = await request(app)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_analyst_a')
      .expect(200);
    await request(app)
      .post('/api/auth/session')
      .set('Authorization', 'Bearer tok_owner_b')
      .expect(200);

    const invToken = `inv_${crypto.randomBytes(12).toString('hex')}`;
    await store.createTenantInvitation({
      tenantId: tenantA.id,
      email: 'analysta@d2cbrand.in',
      displayName: 'Analyst A',
      role: 'ANALYST',
      tokenHash: crypto.createHash('sha256').update(invToken).digest('hex'),
      invitedBy: sessA.body.user.id,
      expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    });
    await store.acceptTenantInvitation(
      crypto.createHash('sha256').update(invToken).digest('hex'),
      sessAnalyst.body.user
    );

    // 1. Ingest webhooks for all 4 providers (idempotency by provider + eventId)
    for (const src of ['shopify', 'woocommerce', 'shiprocket', 'delhivery'] as const) {
      const started = Date.now();
      const payload = buildSampleWebhookPayload(src);
      const res1 = await request(app)
        .post(`/api/webhooks/t/${tenantA.slug}/${src}/orders`)
        .set('X-Event-Id', `idem_${src}_001`)
        .send(payload)
        .expect(200);
      expect(Date.now() - started).toBeLessThan(2000);
      expect(res1.body.queued).toBe(true);
      expect(res1.body.event.status).toBe('RECEIVED');

      // Duplicate delivery returns duplicate: true without enqueuing another row
      const resDup = await request(app)
        .post(`/api/webhooks/t/${tenantA.slug}/${src}/orders`)
        .set('X-Event-Id', `idem_${src}_001`)
        .send(payload)
        .expect(200);
      expect(resDup.body.duplicate).toBe(true);
    }

    // Worker processes 3 of them cleanly (shopify, woocommerce, shiprocket) and fails delhivery 5 times
    let simNow = new Date();
    for (let attempt = 1; attempt <= 5; attempt++) {
      const batch = await runWebhookWorkerBatch({
        now: simNow,
        processorOverrideForTest: async (evt) => {
          if (evt.source === 'delhivery') {
            throw new Error(`Transient Delhivery parser error on attempt ${attempt}`);
          }
          return evt.orders;
        },
      });
      if (attempt === 1) {
        expect(batch.processedCount).toBe(3);
        expect(batch.retryingCount).toBe(1);
      } else if (attempt < 5) {
        expect(batch.retryingCount).toBe(1);
      } else {
        expect(batch.deadLetteredCount).toBe(1);
      }
      // Advance virtual clock beyond exponential backoff for next retry
      simNow = new Date(simNow.getTime() + 3600 * 1000);
    }

    // RBAC checks on dead-letter endpoints
    await request(app).get('/api/integrations/dead-letter').expect(401);
    await request(app)
      .get('/api/integrations/dead-letter')
      .set('Authorization', 'Bearer tok_owner_b')
      .set('X-Tenant-Id', tenantA.id)
      .expect(403);
    await request(app)
      .get('/api/integrations/dead-letter')
      .set('Authorization', 'Bearer tok_analyst_a')
      .set('X-Tenant-Id', tenantA.id)
      .expect(403);

    const deadRes = await request(app)
      .get('/api/integrations/dead-letter')
      .set('Authorization', 'Bearer tok_owner_a')
      .expect(200);
    expect(deadRes.body.events).toHaveLength(1);
    const deadEventId = deadRes.body.events[0].eventId as string;
    expect(deadRes.body.events[0].status).toBe('DEAD_LETTER');
    expect(deadRes.body.events[0].lastError).toContain('Transient Delhivery parser error');

    // Cross-tenant and analyst retry attempts rejected
    await request(app)
      .post(`/api/integrations/events/${deadEventId}/retry`)
      .set('Authorization', 'Bearer tok_owner_b')
      .set('X-Tenant-Id', tenantA.id)
      .expect(403);
    await request(app)
      .post(`/api/integrations/events/${deadEventId}/retry`)
      .set('Authorization', 'Bearer tok_analyst_a')
      .set('X-Tenant-Id', tenantA.id)
      .expect(403);

    // Owner retries dead-letter job -> worker completes it -> dead-letter queue becomes empty
    const retryRes = await request(app)
      .post(`/api/integrations/events/${deadEventId}/retry`)
      .set('Authorization', 'Bearer tok_owner_a')
      .expect(200);
    expect(retryRes.body.event.status).toBe('RECEIVED');
    expect(retryRes.body.event.retryCount).toBe(0);

    const finalBatch = await runWebhookWorkerBatch();
    expect(finalBatch.processedCount).toBe(1);

    const afterDeadRes = await request(app)
      .get('/api/integrations/dead-letter')
      .set('Authorization', 'Bearer tok_owner_a')
      .expect(200);
    expect(afterDeadRes.body.events).toHaveLength(0);

    const indexed = await store.getRiskIndexOrders(tenantA.id, sessA.body.workspace.id);
    expect(indexed.some((o) => o.orderId === 'DLV-NDR-802')).toBe(true);
  });
});
