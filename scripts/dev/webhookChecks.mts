// Plain-Node verification of webhook worker capacity, retry, dead-letter and failure isolation (in-memory store).
// Run: node --experimental-strip-types [--import /tmp/stubs/register.mjs] scripts/dev/webhookChecks.mts
process.env.APP_ENV = 'test'; process.env.NODE_ENV = 'test'; process.env.RTOIQ_OPEN_ACCESS = 'false';
// Fake fixture assembled at runtime so no secret-shaped literal sits in source (keeps the Gitleaks scan meaningful).
process.env.ENCRYPTION_KEY = ['11223344', '55667788', '9900aabb', 'ccddeeff'].join('').repeat(2);
const R = new URL('../../server/', import.meta.url).href;
const { getDataStore, resetMemoryStoreForTests } = await import(R + 'store.ts');
const W = await import(R + 'jobs/webhookWorker.ts');
let pass = 0, fail = 0;
const check = (n: string, ok: boolean, x = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${x ? '  [' + x + ']' : ''}`); };

resetMemoryStoreForTests();
const store: any = getDataStore();
const u: any = await store.upsertUserFromAuth({ firebaseUid: 'w1', email: 'w@x.in', emailVerified: true, displayName: 'w', mfaEnrolled: false });
const tid = u.tenant.id;
const order = (id: string) => ({ orderId: id, paymentMode: 'COD', orderStatus: 'delivered' });
const enqueue = (id: string) => store.recordWebhookEventIdempotent({
  tenantId: tid, workspaceId: u.workspace?.id ?? null, source: 'shopify', topic: 'orders/create', externalEventId: id,
  payloadSha256: id, verified: true, signatureNote: '', status: 'RECEIVED', retryCount: 0, maxRetries: 3, lastError: '',
  ordersProcessed: 0, summary: '', orders: [order(id)], receivedAt: new Date().toISOString(), processedAt: null,
});
const statuses = () => { const m: Record<string, number> = {}; for (const e of store.webhookEvents.values()) m[e.status] = (m[e.status] || 0) + 1; return m; };
const ok = async (e: any) => e.orders;

// 1. capacity: 45 events, batch limit 10 -> one drain call clears them all
for (let i = 0; i < 45; i++) await enqueue('e' + i);
const d = await W.drainWebhookQueue({ batchLimit: 10, budgetMs: 20000, processorOverrideForTest: ok });
check('drain clears 45 queued events in a single invocation', d.processedCount === 45 && statuses().PROCESSED === 45, JSON.stringify(d));
check('drain used 5 batches (4 full + 1 short) and did not exhaust budget', d.batches === 5 && !d.budgetExhausted, String(d.batches));
const empty = await W.drainWebhookQueue({ batchLimit: 10, processorOverrideForTest: ok });
check('drain on an empty queue is a no-op', empty.claimedCount === 0 && empty.batches === 1);

// 2. budget respected: tiny budget stops early and reports it
for (let i = 0; i < 30; i++) await enqueue('b' + i);
const slow = async (e: any) => { await new Promise((r) => setTimeout(r, 40)); return e.orders; };
const cut = await W.drainWebhookQueue({ batchLimit: 5, budgetMs: 1000, processorOverrideForTest: slow });
check('time budget respected or queue fully drained', cut.budgetExhausted || cut.processedCount === 30, JSON.stringify(cut));

// 3. duplicate delivery: same external id does not enqueue twice
const dup1 = await enqueue('dupe'); const dup2 = await enqueue('dupe');
check('duplicate delivery is not enqueued twice', dup1.inserted === true && dup2.inserted === false);

// 4. retry then dead-letter (maxRetries 3), with backoff honoured
await enqueue('poison');
let now = new Date(Date.now() + 1000);
const failOnPoison = async (e: any) => { if (e.externalEventId === 'poison') throw new Error('boom'); return e.orders; };
const res: string[] = [];
for (let i = 0; i < 3; i++) {
  const r = await W.runWebhookWorkerBatch({ now, processorOverrideForTest: failOnPoison });
  res.push(`${r.retryingCount}/${r.deadLetteredCount}`);
  now = new Date(now.getTime() + 3600_000);
}
const poison = [...store.webhookEvents.values()].find((e: any) => e.externalEventId === 'poison');
check('poison event: retry, retry, then DEAD_LETTER after maxRetries', res.join(',') === '1/0,1/0,0/1' && poison.status === 'DEAD_LETTER', res.join(','));
const after = await W.runWebhookWorkerBatch({ now: new Date(now.getTime() + 3600_000), processorOverrideForTest: failOnPoison });
check('dead-lettered event is never picked up again automatically', after.claimedCount === 0);
check('backoff doubles then caps (5s,10s,..,3600s)', W.computeWebhookBackoffMs(1) === 5000 && W.computeWebhookBackoffMs(2) === 10000 && W.computeWebhookBackoffMs(20) === 3_600_000);

// 5. a failing status write for one job must not abort the rest of the batch
for (let i = 0; i < 6; i++) await enqueue('f' + i);
const orig = store.updateWebhookEventStatus.bind(store);
let thrown = 0;
store.updateWebhookEventStatus = async (t: string, id: string, patch: any) => {
  const evt = [...store.webhookEvents.values()].find((e: any) => e.id === id);
  if (evt?.externalEventId === 'f2' && thrown < 2) { thrown++; throw new Error('db hiccup'); }
  return orig(t, id, patch);
};
const iso = await W.runWebhookWorkerBatch({ limit: 10, now: new Date(now.getTime() + 7200_000), processorOverrideForTest: ok });
const fOk = [...store.webhookEvents.values()].filter((e: any) => e.externalEventId.startsWith('f') && e.status === 'PROCESSED').length;
check('one job\'s DB failure does not abort the other 5 in the batch (no throw out of the worker)', fOk === 5, `processed=${fOk}, claimed=${iso.claimedCount}`);
store.updateWebhookEventStatus = orig;
const later = await W.drainWebhookQueue({ batchLimit: 10, now: () => new Date(now.getTime() + 7200_000 + 120_000), processorOverrideForTest: ok });
const fAll = [...store.webhookEvents.values()].filter((e: any) => e.externalEventId.startsWith('f') && e.status === 'PROCESSED').length;
check('the job whose bookkeeping failed is re-claimed after its lease and completes (not lost)', fAll === 6, `processed=${fAll}, reclaimed=${later.claimedCount}`);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
