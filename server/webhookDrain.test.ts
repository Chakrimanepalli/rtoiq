import crypto from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { drainWebhookQueue, runWebhookWorkerBatch } from './jobs/webhookWorker.ts';
import { getDataStore, resetMemoryStoreForTests } from './store.ts';

const enqueue = (tenantId: string, id: string, maxRetries = 3) =>
  getDataStore().recordWebhookEventIdempotent({
    tenantId,
    workspaceId: null,
    source: 'shopify',
    topic: 'orders/create',
    externalEventId: id,
    payloadSha256: crypto.createHash('sha256').update(id).digest('hex'),
    verified: true,
    signatureNote: '',
    status: 'RECEIVED',
    retryCount: 0,
    maxRetries,
    lastError: '',
    ordersProcessed: 0,
    summary: '',
    orders: [{ orderId: id, paymentMode: 'COD', orderStatus: 'delivered' } as never],
    receivedAt: new Date().toISOString(),
    processedAt: null,
  });

describe('webhook worker capacity and failure isolation', () => {
  let tenantId = '';
  beforeEach(async () => {
    resetMemoryStoreForTests();
    const u = await getDataStore().upsertUserFromAuth({
      firebaseUid: 'w1', email: 'w@x.in', emailVerified: true, displayName: 'w', mfaEnrolled: false,
    } as never);
    tenantId = u.tenant.id;
  });

  it('drains a backlog larger than one batch in a single invocation', async () => {
    for (let i = 0; i < 45; i++) await enqueue(tenantId, `e${i}`);
    const r = await drainWebhookQueue({ batchLimit: 10, processorOverrideForTest: async (e) => e.orders });
    expect(r.processedCount).toBe(45);
    expect(r.batches).toBe(5);
    expect(r.budgetExhausted).toBe(false);
  });

  it('does not enqueue duplicate deliveries twice', async () => {
    expect((await enqueue(tenantId, 'dupe')).inserted).toBe(true);
    expect((await enqueue(tenantId, 'dupe')).inserted).toBe(false);
  });

  it('retries with backoff and dead-letters after maxRetries, then never re-claims it', async () => {
    await enqueue(tenantId, 'poison');
    let now = new Date(Date.now() + 1000);
    const out: string[] = [];
    for (let i = 0; i < 3; i++) {
      const r = await runWebhookWorkerBatch({ now, processorOverrideForTest: async () => { throw new Error('boom'); } });
      out.push(`${r.retryingCount}/${r.deadLetteredCount}`);
      now = new Date(now.getTime() + 3_600_000);
    }
    expect(out).toEqual(['1/0', '1/0', '0/1']);
    const after = await runWebhookWorkerBatch({ now, processorOverrideForTest: async (e) => e.orders });
    expect(after.claimedCount).toBe(0);
  });
});
