import { runImportPipeline, ImportPipelineOptions, ImportPipelineResult } from '../utils/importPipeline';
import { analyseOrders, NormalizedOrder, RiskAnalysisResult } from '../utils/riskEngine';

export type AnalyticsWorkerRequest =
  | {
      id: number;
      type: 'RUN_IMPORT_PIPELINE';
      rawCsvText: string;
      options: ImportPipelineOptions;
      fileName?: string;
    }
  | {
      id: number;
      type: 'ANALYSE_ORDERS';
      orders: NormalizedOrder[];
      options?: { highRiskThreshold?: number };
    };

export type AnalyticsWorkerResponse =
  | {
      id: number;
      type: 'RUN_IMPORT_PIPELINE';
      ok: true;
      result: ImportPipelineResult;
    }
  | {
      id: number;
      type: 'ANALYSE_ORDERS';
      ok: true;
      result: RiskAnalysisResult;
    }
  | {
      id: number;
      ok: false;
      error: string;
    };

self.onmessage = (event: MessageEvent<AnalyticsWorkerRequest>) => {
  const payload = event.data;
  try {
    if (payload.type === 'RUN_IMPORT_PIPELINE') {
      const result = runImportPipeline(payload.rawCsvText, payload.options, payload.fileName);
      const response: AnalyticsWorkerResponse = {
        id: payload.id,
        type: 'RUN_IMPORT_PIPELINE',
        ok: true,
        result,
      };
      self.postMessage(response);
      return;
    }
    if (payload.type === 'ANALYSE_ORDERS') {
      const result = analyseOrders(payload.orders, payload.options);
      const response: AnalyticsWorkerResponse = {
        id: payload.id,
        type: 'ANALYSE_ORDERS',
        ok: true,
        result,
      };
      self.postMessage(response);
    }
  } catch (err) {
    const response: AnalyticsWorkerResponse = {
      id: payload.id,
      ok: false,
      error: err instanceof Error ? err.message : 'Analytics worker execution failed.',
    };
    self.postMessage(response);
  }
};
