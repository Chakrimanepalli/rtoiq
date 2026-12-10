import React from 'react';
import { Download, History, ShieldCheck, Trash2 } from 'lucide-react';
import {
  OperatorAuditEntry,
  PlaybookConfig,
  PlaybookImpactSummary,
  downloadAuditTrailCsv,
} from '../utils/workspaces';

interface AutomationPlaybooksPanelProps {
  storeName: string;
  postalLabel: string;
  rtoAlertThreshold: number;
  highRiskThreshold: number;
  canEditRules: boolean;
  canPurgeData: boolean;
  playbooksAllowed?: boolean;
  onRequireMax?: (reason: string) => void;
  config: PlaybookConfig;
  impact: PlaybookImpactSummary;
  auditEntries: OperatorAuditEntry[];
  formatCurrency: (val: number) => string;
  onUpdateConfig: (next: PlaybookConfig) => void;
  onClearAuditTrail: () => void;
}

export const AutomationPlaybooksPanel: React.FC<AutomationPlaybooksPanelProps> = ({
  storeName,
  postalLabel,
  rtoAlertThreshold,
  highRiskThreshold,
  canEditRules,
  canPurgeData,
  playbooksAllowed = true,
  onRequireMax,
  config,
  impact,
  auditEntries,
  formatCurrency,
  onUpdateConfig,
  onClearAuditTrail,
}) => {
  const triggerMaxUpgrade = () => {
    onRequireMax?.(
      'Automated Risk Playbooks and Audit Trail CSV exports are included on the Max plan.'
    );
  };

  return (
    <section className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-neutral-200 dark:divide-neutral-800 border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] rounded-xl overflow-hidden">
      {/* Left: Automated Checkout & Risk Playbooks */}
      <div className="p-5 space-y-4">
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-neutral-200 dark:border-neutral-800">
          <div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-black dark:text-white" />
              <h3 className="text-sm font-semibold text-black dark:text-white">
                Automated Risk Playbooks
              </h3>
              {!playbooksAllowed && (
                <button
                  type="button"
                  onClick={triggerMaxUpgrade}
                  className="text-[11px] font-mono font-semibold text-amber-600 dark:text-amber-400 underline cursor-pointer"
                >
                  After beta
                </button>
              )}
            </div>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
              Active guardrails applied across checkout risk checks and dispatch queues.
            </p>
          </div>
        </div>

        <div className="divide-y divide-neutral-200 dark:divide-neutral-800">
          {/* Playbook 1: High-Value COD Verification */}
          <div className="py-3 space-y-2">
            <div className="flex items-start justify-between gap-3">
              <label className="flex items-start gap-2.5 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!canEditRules}
                  checked={config.autoVerifyHighCod}
                  onChange={(e) =>
                    onUpdateConfig({ ...config, autoVerifyHighCod: e.target.checked })
                  }
                  className="mt-0.5 accent-black dark:accent-white"
                />
                <span>
                  <span className="font-semibold text-black dark:text-white block">
                    High-Value COD WhatsApp Verification
                  </span>
                  <span className="text-neutral-500 dark:text-neutral-400">
                    Require confirmation for COD orders above cutoff from medium/high-risk buyers.
                  </span>
                </span>
              </label>
              <span className="font-mono tabular-nums text-[11px] text-amber-600 dark:text-amber-400 shrink-0">
                {impact.highCodOrdersCount.toLocaleString()} orders
              </span>
            </div>

            <div className="pl-6 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                <span className="text-neutral-500 dark:text-neutral-400">COD Cutoff:</span>
                <input
                  type="number"
                  min={0}
                  max={1000000}
                  step={100}
                  disabled={!canEditRules || !config.autoVerifyHighCod}
                  value={config.highCodVerifyAmount}
                  onChange={(e) =>
                    onUpdateConfig({
                      ...config,
                      highCodVerifyAmount: Math.max(0, Number(e.target.value || 0)),
                    })
                  }
                  className="w-28 border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 rounded px-2 py-1 text-xs font-mono tabular-nums text-black dark:text-white disabled:opacity-50"
                />
              </div>
              <span className="text-[11px] font-mono tabular-nums text-neutral-500 dark:text-neutral-400">
                Exposure: {formatCurrency(impact.highCodOrdersValue)}
              </span>
            </div>
          </div>

          {/* Playbook 2: Identity Ring Hold */}
          <div className="py-3 flex items-start justify-between gap-3">
            <label className="flex items-start gap-2.5 text-xs cursor-pointer">
              <input
                type="checkbox"
                disabled={!canEditRules}
                checked={config.autoHoldIdentityRings}
                onChange={(e) =>
                  onUpdateConfig({ ...config, autoHoldIdentityRings: e.target.checked })
                }
                className="mt-0.5 accent-black dark:accent-white"
              />
              <span>
                <span className="font-semibold text-black dark:text-white block">
                  Prepaid-Only on Identity Ring Accounts
                </span>
                <span className="text-neutral-500 dark:text-neutral-400">
                  Restrict COD whenever phone/address links to a return ring or score ≥{' '}
                  {highRiskThreshold}/100.
                </span>
              </span>
            </label>
            <span className="font-mono tabular-nums text-[11px] text-[#EF4444] dark:text-red-400 shrink-0">
              {impact.ringCustomersCount.toLocaleString()} linked
            </span>
          </div>

          {/* Playbook 3: Zone RTO Guardrail */}
          <div className="py-3 flex items-start justify-between gap-3">
            <label className="flex items-start gap-2.5 text-xs cursor-pointer">
              <input
                type="checkbox"
                disabled={!canEditRules}
                checked={config.autoBlockHighRtoZones}
                onChange={(e) =>
                  onUpdateConfig({ ...config, autoBlockHighRtoZones: e.target.checked })
                }
                className="mt-0.5 accent-black dark:accent-white"
              />
              <span>
                <span className="font-semibold text-black dark:text-white block">
                  High-RTO {postalLabel} Guardrail (30+ Order Floor)
                </span>
                <span className="text-neutral-500 dark:text-neutral-400">
                  Auto-flag zones with RTO ≥ {rtoAlertThreshold}% and ≥ 30 historical orders.
                </span>
              </span>
            </label>
            <span className="font-mono tabular-nums text-[11px] text-[#16A34A] dark:text-emerald-400 shrink-0">
              {impact.blockedZonesCount.toLocaleString()} zones
            </span>
          </div>

          {/* Playbook 4: Auto Email on Surge */}
          <div className="pt-3 flex items-start justify-between gap-3">
            <label className="flex items-start gap-2.5 text-xs cursor-pointer">
              <input
                type="checkbox"
                disabled={!canEditRules}
                checked={config.autoEmailOnRtoSurge}
                onChange={(e) =>
                  onUpdateConfig({ ...config, autoEmailOnRtoSurge: e.target.checked })
                }
                className="mt-0.5 accent-black dark:accent-white"
              />
              <span>
                <span className="font-semibold text-black dark:text-white block">
                  Dispatch Email on Live RTO / Ring Surge
                </span>
                <span className="text-neutral-500 dark:text-neutral-400">
                  Notify opted-in operators automatically when an import or webhook triggers a high alert.
                </span>
              </span>
            </label>
          </div>
        </div>
      </div>

      {/* Right: Operator Activity & Audit Log */}
      <div className="p-5 flex flex-col justify-between space-y-4">
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-neutral-200 dark:border-neutral-800">
            <div>
              <div className="flex items-center gap-2">
                <History className="w-4 h-4 text-black dark:text-white" />
                <h3 className="text-sm font-semibold text-black dark:text-white">
                  Operator Audit Trail ({auditEntries.length})
                </h3>
              </div>
              <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                Immutable log of imports, rule updates, case reviews, and exports for {storeName}.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {auditEntries.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      if (!playbooksAllowed) {
                        triggerMaxUpgrade();
                        return;
                      }
                      downloadAuditTrailCsv(auditEntries, storeName);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-neutral-200 dark:border-neutral-800 hover:bg-neutral-50 dark:hover:bg-neutral-900 rounded-md cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3 h-3" />
                    <span>CSV</span>
                  </button>
                  {canPurgeData && (
                    <button
                      type="button"
                      onClick={onClearAuditTrail}
                      aria-label="Clear audit trail"
                      className="p-1.5 text-neutral-400 hover:text-[#EF4444] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </>
              )}
            </div>
          </div>

          <div className="border border-neutral-200 dark:border-neutral-800 rounded-lg divide-y divide-neutral-200 dark:divide-neutral-800 max-h-64 overflow-y-auto">
            {auditEntries.length === 0 ? (
              <div className="py-10 text-center text-xs text-neutral-500 dark:text-neutral-400">
                No operator actions logged yet in this store workspace.
              </div>
            ) : (
              auditEntries.map((entry) => (
                <div
                  key={entry.auditId}
                  className="px-3 py-2.5 flex items-start justify-between gap-3 text-xs"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-medium text-black dark:text-white truncate">
                      {entry.action}
                    </div>
                    <div className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                      {entry.actor} · {entry.role} · {entry.detail}
                    </div>
                  </div>
                  <span className="font-mono tabular-nums text-[11px] text-neutral-400 shrink-0">
                    {new Date(entry.timestamp).toLocaleTimeString()}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </section>
  );
};
