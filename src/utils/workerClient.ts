import {
  ImportPipelineOptions,
  ImportPipelineResult,
  runImportPipeline,
} from './importPipeline';
import {
  analyseOrders,
  NormalizedOrder,
  RiskAnalysisResult,
} from './riskEngine';
import type {
  AnalyticsWorkerRequest,
  AnalyticsWorkerResponse,
} from '../workers/analytics.worker';

let workerInstance: Worker | null = null;
let workerFailed = false;
let nextRequestId = 1;

const pendingRequests = new Map<
  number,
  {
    resolve: (val: unknown) => void;
    reject: (err: Error) => void;
  }
>();

function getAnalyticsWorker(): Worker | null {
  if (workerFailed || typeof Worker === 'undefined') return null;
  if (workerInstance) return workerInstance;

  try {
    const worker = new Worker(
      new URL('../workers/analytics.worker.ts', import.meta.url),
      { type: 'module' }
    );

    worker.onmessage = (event: MessageEvent<AnalyticsWorkerResponse>) => {
      const data = event.data;
      const entry = pendingRequests.get(data.id);
      if (!entry) return;
      pendingRequests.delete(data.id);
      if (data.ok) {
        entry.resolve(data.result);
      } else {
        entry.reject(new Error(data.error));
      }
    };

    worker.onerror = (err) => {
      workerFailed = true;
      workerInstance = null;
      const reason = new Error(err?.message || 'Background worker failed.');
      for (const [, pending] of pendingRequests) {
        pending.reject(reason);
      }
      pendingRequests.clear();
    };

    workerInstance = worker;
    return worker;
  } catch {
    workerFailed = true;
    return null;
  }
}

export async function runImportPipelineAsync(
  rawCsvText: string,
  options: ImportPipelineOptions = {},
  fileName?: string
): Promise<ImportPipelineResult> {
  const worker = getAnalyticsWorker();
  if (!worker) {
    return runImportPipeline(rawCsvText, options, fileName);
  }

  const id = nextRequestId++;
  return new Promise<ImportPipelineResult>((resolve, reject) => {
    pendingRequests.set(id, {
      resolve: (val) => resolve(val as ImportPipelineResult),
      reject,
    });
    const req: AnalyticsWorkerRequest = {
      id,
      type: 'RUN_IMPORT_PIPELINE',
      rawCsvText,
      options,
      fileName,
    };
    worker.postMessage(req);
  }).catch((err) => {
    if (workerFailed) {
      return runImportPipeline(rawCsvText, options, fileName);
    }
    throw err;
  });
}

export async function analyseOrdersAsync(
  orders: NormalizedOrder[],
  options?: { highRiskThreshold?: number }
): Promise<RiskAnalysisResult> {
  const worker = getAnalyticsWorker();
  if (!worker) {
    return analyseOrders(orders, options);
  }

  const id = nextRequestId++;
  return new Promise<RiskAnalysisResult>((resolve, reject) => {
    pendingRequests.set(id, {
      resolve: (val) => resolve(val as RiskAnalysisResult),
      reject,
    });
    const req: AnalyticsWorkerRequest = {
      id,
      type: 'ANALYSE_ORDERS',
      orders,
      options,
    };
    worker.postMessage(req);
  }).catch((err) => {
    if (workerFailed) {
      return analyseOrders(orders, options);
    }
    throw err;
  });
}
