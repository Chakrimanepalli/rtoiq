export interface BatchProgress {
  done: number;
  total: number;
  batch: number;
  batches: number;
  failedRows: number;
  attempt: number;
}

export interface FailedChunk<T> {
  batchIndex: number;
  items: T[];
  error: string;
}

export interface ResilientBatchOptions {
  batchSize?: number;
  maxRetries?: number;
  baseDelayMs?: number;
  isCancelled?: () => boolean;
  onProgress?: (progress: BatchProgress) => void;
}

export interface ResilientBatchResult<T> {
  succeeded: number;
  failed: FailedChunk<T>[];
  cancelled: boolean;
}

function waitMs(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function runBatchesWithRetry<T>(
  items: T[],
  worker: (chunk: T[]) => Promise<void>,
  options: ResilientBatchOptions = {}
): Promise<ResilientBatchResult<T>> {
  const batchSize = Math.max(1, Math.floor(options.batchSize ?? 500));
  const maxRetries = Math.max(0, Math.floor(options.maxRetries ?? 2));
  const baseDelayMs = Math.max(0, Math.floor(options.baseDelayMs ?? 250));

  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += batchSize) {
    chunks.push(items.slice(i, i + batchSize));
  }

  const total = items.length;
  const batches = chunks.length;
  let done = 0;
  let failedRows = 0;
  const failed: FailedChunk<T>[] = [];

  options.onProgress?.({
    done: 0,
    total,
    batch: 0,
    batches,
    failedRows: 0,
    attempt: 0,
  });

  if (batches === 0) {
    return { succeeded: 0, failed: [], cancelled: false };
  }

  for (let idx = 0; idx < chunks.length; idx++) {
    if (options.isCancelled?.()) {
      return { succeeded: done, failed, cancelled: true };
    }

    const chunk = chunks[idx];
    let chunkSaved = false;
    let lastError = 'Unknown batch write error';

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (options.isCancelled?.()) {
        return { succeeded: done, failed, cancelled: true };
      }

      if (attempt > 0) {
        options.onProgress?.({
          done,
          total,
          batch: idx + 1,
          batches,
          failedRows,
          attempt,
        });
        await waitMs(baseDelayMs * Math.pow(2, attempt - 1));
        if (options.isCancelled?.()) {
          return { succeeded: done, failed, cancelled: true };
        }
      }

      try {
        await worker(chunk);
        done += chunk.length;
        chunkSaved = true;
        options.onProgress?.({
          done,
          total,
          batch: idx + 1,
          batches,
          failedRows,
          attempt: 0,
        });
        break;
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err || 'Batch write failed');
      }
    }

    if (!chunkSaved) {
      failedRows += chunk.length;
      failed.push({
        batchIndex: idx,
        items: chunk,
        error: lastError,
      });
      options.onProgress?.({
        done,
        total,
        batch: idx + 1,
        batches,
        failedRows,
        attempt: 0,
      });
    }
  }

  return { succeeded: done, failed, cancelled: false };
}
