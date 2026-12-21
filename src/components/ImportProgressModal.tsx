import React from 'react';
import { AlertTriangle, CheckCircle2, Download, RotateCcw, X } from 'lucide-react';
import type { BatchProgress, FailedChunk } from '../utils/resilientBatches';

export interface ImportProgressState {
  phase: 'backup' | 'saving' | 'done' | 'cancelled';
  progress: BatchProgress;
  startedAt: number;
  failed: FailedChunk<unknown>[];
  retrying?: boolean;
}

interface ImportProgressModalProps {
  state: ImportProgressState;
  onCancel: () => void;
  onRetry: () => void;
  onDownloadFailures: () => void;
  onClose: () => void;
}

export const ImportProgressModal: React.FC<ImportProgressModalProps> = ({
  state,
  onCancel,
  onRetry,
  onDownloadFailures,
  onClose,
}) => {
  const { progress: p, phase, failed } = state;
  const pct = p.total ? Math.min(100, Math.round(((p.done + p.failedRows) / p.total) * 100)) : 0;
  const elapsedSecs = Math.max(1, (Date.now() - state.startedAt) / 1000);
  const rowsPerSec = Math.round(p.done / elapsedSecs);
  const failedRowsCount = failed.reduce((sum, f) => sum + f.items.length, 0);
  const busy = phase === 'backup' || phase === 'saving' || Boolean(state.retrying);
  const barWidth = phase === 'backup' ? 8 : pct;

  const heading =
    phase === 'backup'
      ? 'Taking a safety backup…'
      : phase === 'saving' || state.retrying
      ? 'Saving orders…'
      : phase === 'cancelled'
      ? 'Import stopped'
      : failedRowsCount > 0
      ? 'Import finished with problems'
      : 'Import complete';

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Import progress"
    >
      <div className="w-full max-w-md rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-6 text-black dark:text-white shadow-2xl space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            {!busy && failedRowsCount === 0 && phase === 'done' ? (
              <CheckCircle2 className="w-5 h-5 text-[#16A34A] dark:text-emerald-400 shrink-0" />
            ) : !busy && failedRowsCount > 0 ? (
              <AlertTriangle className="w-5 h-5 text-[#EF4444] dark:text-red-400 shrink-0" />
            ) : null}
            <h2 className="text-base font-semibold tracking-tight">{heading}</h2>
          </div>
          {!busy && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close import progress"
              className="p-1 rounded-lg text-neutral-500 hover:text-black dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="w-full h-2 rounded-full bg-neutral-100 dark:bg-neutral-800 overflow-hidden">
          <div
            className={`h-full transition-[width] duration-200 ${
              failedRowsCount > 0 && !busy
                ? 'bg-amber-500'
                : 'bg-[#16A34A] dark:bg-emerald-500'
            }`}
            style={{ width: `${barWidth}%` }}
          />
        </div>

        <div className="grid grid-cols-2 gap-y-2 gap-x-4 text-xs text-neutral-500 dark:text-neutral-400 font-mono tabular-nums">
          <span>
            Saved:{' '}
            <strong className="text-black dark:text-white font-semibold">
              {p.done.toLocaleString()}
            </strong>{' '}
            / {p.total.toLocaleString()}
          </span>
          <span className="text-right">
            Batch {p.batch} of {p.batches}
          </span>
          <span>{rowsPerSec.toLocaleString()} rows/sec</span>
          <span className="text-right">
            {p.attempt > 0 ? `Retry attempt ${p.attempt}` : `${pct}%`}
          </span>
        </div>

        {failedRowsCount > 0 && !busy && (
          <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/30 p-3 text-xs space-y-1">
            <p className="font-semibold text-[#EF4444] dark:text-red-400">
              {failedRowsCount.toLocaleString()} rows could not be saved.
            </p>
            <p className="text-neutral-600 dark:text-neutral-300">
              Everything else is saved. Reason: {failed[0]?.error || 'Sync interrupted'}
            </p>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          {busy ? (
            <button
              type="button"
              onClick={onCancel}
              className="px-3.5 py-1.5 text-xs font-medium border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] hover:bg-neutral-50 dark:hover:bg-neutral-900 text-black dark:text-white rounded-lg cursor-pointer whitespace-nowrap"
            >
              Cancel
            </button>
          ) : (
            <>
              {failedRowsCount > 0 && (
                <button
                  type="button"
                  onClick={onDownloadFailures}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] hover:bg-neutral-50 dark:hover:bg-neutral-900 text-black dark:text-white rounded-lg cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download failed rows</span>
                </button>
              )}
              {failedRowsCount > 0 && (
                <button
                  type="button"
                  onClick={onRetry}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-black text-white hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-neutral-200 rounded-lg cursor-pointer whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Retry failed ({failedRowsCount.toLocaleString()})</span>
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className={`px-4 py-1.5 text-xs font-medium rounded-lg cursor-pointer whitespace-nowrap ${
                  failedRowsCount > 0
                    ? 'border border-neutral-200 dark:border-neutral-800 text-neutral-700 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-900'
                    : 'bg-black text-white hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-neutral-200'
                }`}
              >
                Close
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
