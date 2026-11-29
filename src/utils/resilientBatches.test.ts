import { describe, expect, it } from 'vitest';
import { runBatchesWithRetry } from './resilientBatches';

describe('runBatchesWithRetry', () => {
  it('splits items into batches and reports complete progress', async () => {
    const items = Array.from({ length: 12 }, (_, i) => i + 1);
    const seenChunks: number[][] = [];
    const progressEvents: number[] = [];

    const result = await runBatchesWithRetry(
      items,
      async (chunk) => {
        seenChunks.push(chunk);
      },
      {
        batchSize: 5,
        baseDelayMs: 0,
        onProgress: (p) => progressEvents.push(p.done),
      }
    );

    expect(seenChunks).toEqual([
      [1, 2, 3, 4, 5],
      [6, 7, 8, 9, 10],
      [11, 12],
    ]);
    expect(result).toEqual({ succeeded: 12, failed: [], cancelled: false });
    expect(progressEvents[progressEvents.length - 1]).toBe(12);
  });

  it('retries transient failures and recovers chunk without failing remaining batches', async () => {
    const items = ['A', 'B', 'C', 'D'];
    let batch1Attempts = 0;

    const result = await runBatchesWithRetry(
      items,
      async (chunk) => {
        if (chunk[0] === 'A') {
          batch1Attempts += 1;
          if (batch1Attempts === 1) {
            throw new Error('Temporary network timeout');
          }
        }
      },
      { batchSize: 2, maxRetries: 2, baseDelayMs: 0 }
    );

    expect(batch1Attempts).toBe(2);
    expect(result).toEqual({ succeeded: 4, failed: [], cancelled: false });
  });

  it('records permanently failing chunk after retries while still saving subsequent chunks', async () => {
    const items = ['A', 'B', 'C', 'D'];

    const result = await runBatchesWithRetry(
      items,
      async (chunk) => {
        if (chunk[0] === 'A') {
          throw new Error('Permission denied on batch 1');
        }
      },
      { batchSize: 2, maxRetries: 1, baseDelayMs: 0 }
    );

    expect(result.cancelled).toBe(false);
    expect(result.succeeded).toBe(2);
    expect(result.failed).toHaveLength(1);
    expect(result.failed[0]).toEqual({
      batchIndex: 0,
      items: ['A', 'B'],
      error: 'Permission denied on batch 1',
    });
  });

  it('stops cleanly when cancellation signal flips true', async () => {
    let cancel = false;
    const processed: number[] = [];

    const result = await runBatchesWithRetry(
      [1, 2, 3, 4, 5, 6],
      async (chunk) => {
        processed.push(...chunk);
        cancel = true;
      },
      {
        batchSize: 2,
        baseDelayMs: 0,
        isCancelled: () => cancel,
      }
    );

    expect(processed).toEqual([1, 2]);
    expect(result).toEqual({ succeeded: 2, failed: [], cancelled: true });
  });
});
