import React, { useState } from 'react';
import { Download, FileText, Sheet } from 'lucide-react';

export interface ReportItem {
  id: string;
  title: string;
  description: string;
  format: 'PDF' | 'CSV';
  /** Disabled with this reason, e.g. no data loaded. */
  disabledReason?: string;
  run: () => void | Promise<void>;
}

/** Reports page: every export in one place (docs/design/SCREEN_IMPLEMENTATION_PLAN.md, Reports). */
export const ReportsPanel: React.FC<{ items: ReportItem[] }> = ({ items }) => {
  const [busy, setBusy] = useState<string | null>(null);
  const [status, setStatus] = useState<{ id: string; ok: boolean; text: string } | null>(null);

  const run = async (item: ReportItem) => {
    setBusy(item.id);
    setStatus(null);
    try {
      await item.run();
      setStatus({ id: item.id, ok: true, text: 'Download started.' });
    } catch (err) {
      console.error('Report export failed:', err);
      setStatus({ id: item.id, ok: false, text: 'Could not create this file. Check your connection and try again.' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4">
      <p className="text-sm text-fg-muted max-w-2xl">
        Files are built in your browser from the data loaded now. Nothing is stored on our servers.
      </p>
      <ul className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {items.map((item) => {
          const Icon = item.format === 'PDF' ? FileText : Sheet;
          const disabled = Boolean(item.disabledReason) || busy !== null;
          return (
            <li key={item.id} className="border border-border bg-surface rounded-xl p-5 flex flex-col gap-3">
              <div className="flex items-start gap-3">
                <Icon className="w-5 h-5 text-fg-subtle shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <h3 className="text-sm font-semibold text-fg">
                    {item.title} <span className="ml-1 text-[11px] font-normal text-fg-subtle">{item.format}</span>
                  </h3>
                  <p className="text-xs text-fg-muted mt-1 leading-relaxed">{item.description}</p>
                </div>
              </div>
              <div className="flex items-center gap-3 mt-auto">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => run(item)}
                  className="inline-flex items-center gap-1.5 h-9 px-3 rounded-md bg-primary text-primary-fg text-sm font-medium cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Download className="w-4 h-4" aria-hidden="true" />
                  {busy === item.id ? 'Preparing…' : 'Download'}
                </button>
                {item.disabledReason && <span className="text-xs text-fg-subtle">{item.disabledReason}</span>}
                {status?.id === item.id && (
                  <span role="status" className={`text-xs ${status.ok ? 'text-fg-muted' : 'text-danger'}`}>
                    {status.text}
                  </span>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
};
