import os from 'node:os';
import path from 'node:path';
import { type CanonicalOrderPayload, normalizeWebhookBySource } from '../connectors.ts';
import { logStructured } from '../logger.ts';
import type { RealtimeEventBus } from '../realtime.ts';
import { getDataStore } from '../store.ts';
import type { StoredWebhookEvent } from '../types.ts';

export interface WebhookWorkerBatchResult {
  claimedCount: number;
  processedCount: number;
  retryingCount: number;
  deadLetteredCount: number;
}

export type WebhookJobProcessorFn = (
  event: StoredWebhookEvent
) => Promise<CanonicalOrderPayload[]>;

let activeLoopTimer: NodeJS.Timeout | null = null;
let batchInFlight = false;
let pendingWakeup = false;

export function computeWebhookBackoffMs(retryCount: number): number {
  const expSeconds = Math.min(3600, 5 * Math.pow(2, Math.max(0, retryCount - 1)));
  return expSeconds * 1000;
}

async function defaultProcessWebhookJob(
  event: StoredWebhookEvent
): Promise<CanonicalOrderPayload[]> {
  if (Array.isArray(event.orders) && event.orders.length > 0) {
    return event.orders;
  }
  if (event.rawPayload !== undefined) {
    const normalized = normalizeWebhookBySource(event.source, event.rawPayload);
    if (normalized.length > 0) return normalized;
  }
  throw new Error(`Unable to normalize ${event.source} webhook payload into canonical orders.`);
}

export async function runWebhookWorkerBatch(options?: {
  workerId?: string;
  limit?: number;
  now?: Date;
  bus?: RealtimeEventBus | null;
  processorOverrideForTest?: WebhookJobProcessorFn;
}): Promise<WebhookWorkerBatchResult> {
  const store = getDataStore();
  const now = options?.now ?? new Date();
  const workerId =
    options?.workerId || `worker-${os.hostname()}-${process.pid}`.slice(0, 64);
  const claimed = await store.claimWebhookJobsBatch(
    workerId,
    options?.limit ?? 20,
    now.toISOString()
  );

  let processedCount = 0;
  let retryingCount = 0;
  let deadLetteredCount = 0;

  for (const job of claimed) {
    try {
      const processor = options?.processorOverrideForTest || defaultProcessWebhookJob;
      const orders = await processor(job);
      if (!orders || orders.length === 0) {
        throw new Error(`Empty normalized order list for ${job.source} event ${job.id}.`);
      }

      let targetWorkspaceId = job.workspaceId;
      if (!targetWorkspaceId) {
        const ws = await store.listWorkspaces(job.tenantId);
        targetWorkspaceId = ws[0]?.id || null;
      }
      if (!targetWorkspaceId) {
        throw new Error(`No active workspace found for tenant ${job.tenantId}.`);
      }

      await store.appendRiskIndexOrders(job.tenantId, targetWorkspaceId, orders);
      const first = orders[0];
      const summary =
        job.summary ||
        `${first.orderId} · ${first.paymentMode} · ${first.orderStatus}${
          first.returnReason ? ` (${first.returnReason})` : ''
        }`;

      const completedAt = new Date().toISOString();
      const updated = await store.updateWebhookEventStatus(job.tenantId, job.id, {
        status: 'PROCESSED',
        lastError: '',
        orders,
        ordersProcessed: orders.length,
        summary,
        processedAt: completedAt,
        deadLetteredAt: null,
      });

      await store.recordAuditLog({
        tenantId: job.tenantId,
        workspaceId: targetWorkspaceId,
        actorUserId: null,
        actorLabel: `webhook:${job.source}`,
        actorRole: 'SYSTEM',
        action: `webhook.${job.source}.processed`,
        resourceType: 'webhook_event',
        resourceId: job.id,
        detail: summary,
        ipHash: '',
        requestId: '',
      });

      if (updated && options?.bus) {
        await options.bus.publishTenantEvent(job.tenantId, updated);
      }
      processedCount += 1;
    } catch (err) {
      try {
        const errMessage = err instanceof Error ? err.message : String(err);
        const nextRetryCount = job.retryCount + 1;
        const maxRetries = job.maxRetries ?? 5;

        if (nextRetryCount >= maxRetries) {
          const deadAt = now.toISOString();
          await store.updateWebhookEventStatus(job.tenantId, job.id, {
            status: 'DEAD_LETTER',
            retryCount: nextRetryCount,
            lastError: errMessage.slice(0, 500),
            deadLetteredAt: deadAt,
          });
          await store.recordAuditLog({
            tenantId: job.tenantId,
            workspaceId: job.workspaceId,
            actorUserId: null,
            actorLabel: `worker:${job.source}`,
            actorRole: 'SYSTEM',
            action: `webhook.${job.source}.dead_letter`,
            resourceType: 'webhook_event',
            resourceId: job.id,
            detail: `Moved to dead-letter after ${nextRetryCount} attempts: ${errMessage.slice(0, 200)}`,
            ipHash: '',
            requestId: '',
          });
          deadLetteredCount += 1;
        } else {
          const nextRetryAt = new Date(
            now.getTime() + computeWebhookBackoffMs(nextRetryCount)
          ).toISOString();
          await store.updateWebhookEventStatus(job.tenantId, job.id, {
            status: 'RETRYING',
            retryCount: nextRetryCount,
            lastError: errMessage.slice(0, 500),
            nextRetryAt,
          });
          retryingCount += 1;
        }

        logStructured('warn', 'webhook.worker.job_failed', {
          eventId: job.id,
          tenantId: job.tenantId,
          source: job.source,
          retryCount: nextRetryCount,
          maxRetries,
          deadLettered: nextRetryCount >= maxRetries,
          error: errMessage,
        });
      } catch (bookkeepingErr) {
        // Never let one job's failed bookkeeping abort the rest of the batch. The job's 60s lease expires
        // and it is claimed again, so it is retried rather than lost.
        logStructured('error', 'webhook.worker.bookkeeping_failed', {
          eventId: job.id,
          tenantId: job.tenantId,
          error: bookkeepingErr instanceof Error ? bookkeepingErr.message : String(bookkeepingErr),
        });
      }
    }
  }

  return {
    claimedCount: claimed.length,
    processedCount,
    retryingCount,
    deadLetteredCount,
  };
}

/**
 * Drains the queue for a bounded time: repeated batches until a batch comes back short/empty or the budget is spent.
 * Used by the cron endpoint so one invocation clears a backlog instead of 20 events per trigger.
 * Env: WEBHOOK_WORKER_BATCH_LIMIT (default 20, max 200), WEBHOOK_WORKER_BUDGET_MS (default 20000, max 50000).
 */
export async function drainWebhookQueue(options?: {
  bus?: RealtimeEventBus | null;
  now?: () => Date;
  batchLimit?: number;
  budgetMs?: number;
  processorOverrideForTest?: WebhookJobProcessorFn;
}): Promise<WebhookWorkerBatchResult & { batches: number; budgetExhausted: boolean }> {
  const clamp = (v: number, lo: number, hi: number, d: number) =>
    Number.isFinite(v) && v > 0 ? Math.max(lo, Math.min(hi, Math.floor(v))) : d;
  const limit = clamp(options?.batchLimit ?? Number(process.env.WEBHOOK_WORKER_BATCH_LIMIT), 1, 200, 20);
  const budgetMs = clamp(options?.budgetMs ?? Number(process.env.WEBHOOK_WORKER_BUDGET_MS), 1000, 50_000, 20_000);
  const started = Date.now();
  const total = { claimedCount: 0, processedCount: 0, retryingCount: 0, deadLetteredCount: 0 };
  let batches = 0;
  let budgetExhausted = false;
  for (;;) {
    const r = await runWebhookWorkerBatch({
      bus: options?.bus,
      limit,
      now: options?.now?.(),
      processorOverrideForTest: options?.processorOverrideForTest,
    });
    batches += 1;
    total.claimedCount += r.claimedCount;
    total.processedCount += r.processedCount;
    total.retryingCount += r.retryingCount;
    total.deadLetteredCount += r.deadLetteredCount;
    if (r.claimedCount < limit) break;
    if (Date.now() - started >= budgetMs) {
      budgetExhausted = true;
      break;
    }
  }
  return { ...total, batches, budgetExhausted };
}

export function scheduleWebhookWorkerTick(bus?: RealtimeEventBus | null): void {
  if (batchInFlight) {
    pendingWakeup = true;
    return;
  }
  batchInFlight = true;
  setImmediate(() => {
    runWebhookWorkerBatch({ bus })
      .catch((err) => {
        logStructured('warn', 'webhook.worker.tick_error', {
          error: err instanceof Error ? err.message : String(err),
        });
      })
      .finally(() => {
        batchInFlight = false;
        if (pendingWakeup) {
          pendingWakeup = false;
          scheduleWebhookWorkerTick(bus);
        }
      });
  });
}

export function startWebhookWorkerLoop(
  bus?: RealtimeEventBus | null,
  intervalMs = Number(process.env.WEBHOOK_WORKER_INTERVAL_MS || 1000)
): void {
  if (activeLoopTimer) return;
  const safeInterval = Math.max(250, Math.min(60_000, intervalMs));
  activeLoopTimer = setInterval(() => {
    scheduleWebhookWorkerTick(bus);
  }, safeInterval);
  activeLoopTimer.unref?.();
}

export function stopWebhookWorkerLoop(): void {
  if (activeLoopTimer) {
    clearInterval(activeLoopTimer);
    activeLoopTimer = null;
  }
}

const isDirectExecution =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  path.basename(process.argv[1]) === 'webhookWorker.ts';

if (isDirectExecution) {
  runWebhookWorkerBatch()
    .then((summary) => {
      console.log(JSON.stringify(summary, null, 2));
      process.exit(0);
    })
    .catch((err) => {
      console.error('Webhook worker failed:', err);
      process.exit(1);
    });
}
