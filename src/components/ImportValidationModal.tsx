import React, { useState, useEffect } from 'react';
import { X } from 'lucide-react';
import {
  CanonicalOrderStatus,
  CanonicalPayMode,
  ImportPipelineResult,
  SlashDateFormat,
} from '../utils/importPipeline';
import { CANONICAL_COLUMNS, analyseOrders } from '../utils/riskEngine';
import {
  downloadQuarantinedRowsCsv,
  downloadScoredOrdersCsv,
  downloadTransformationAuditCsv,
} from '../utils/exportReports';
import { CurrencyCode } from '../utils/currency';

interface Props {
  fileName: string;
  pipelineResult: ImportPipelineResult;
  slashDateFormat: SlashDateFormat;
  statusOverrides: Record<string, CanonicalOrderStatus>;
  paymentModeOverrides: Record<string, CanonicalPayMode>;
  columnOverrides?: Record<string, string>;
  allowZeroValueOrders?: boolean;
  currencyCode?: CurrencyCode;
  convertSampleRates?: boolean;
  onChangeSlashDateFormat: (fmt: SlashDateFormat) => void;
  onChangeStatusOverride: (rawStatusLower: string, mapped: CanonicalOrderStatus) => void;
  onChangePaymentOverride: (rawPaymentLower: string, mapped: CanonicalPayMode) => void;
  onChangeColumnOverride?: (sourceHeader: string, canonicalField: string) => void;
  onToggleAllowZeroValue?: (allow: boolean) => void;
  onConfirmImport: () => void;
  onCancelImport: () => void;
}

type ModalTab = 'summary' | 'quality' | 'schema' | 'lineage';

export const ImportValidationModal: React.FC<Props> = ({
  fileName,
  pipelineResult,
  slashDateFormat,
  statusOverrides,
  paymentModeOverrides,
  columnOverrides = {},
  allowZeroValueOrders = false,
  currencyCode = 'INR',
  convertSampleRates = false,
  onChangeSlashDateFormat,
  onChangeStatusOverride,
  onChangePaymentOverride,
  onChangeColumnOverride,
  onToggleAllowZeroValue,
  onConfirmImport,
  onCancelImport,
}) => {
  const [activeTab, setActiveTab] = useState<ModalTab>('summary');
  const { report, quarantinedRows, cleanRows, intelligence } = pipelineResult;
  const unknownStatusKeys = Object.keys(report.unknownStatuses);
  const unknownPaymentKeys = Object.keys(report.unknownPaymentModes);
  const scorecard = intelligence?.qualityScorecard;
  const drift = intelligence?.driftReport;

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCancelImport();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onCancelImport]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label={`Import validation summary for ${fileName}`}
    >
      <div className="bg-white dark:bg-[#111113] border border-neutral-200 dark:border-neutral-800 rounded-xl max-w-4xl w-full overflow-hidden my-8 shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/50">
          <div>
            <div className="text-xs font-mono text-neutral-500">
              Import Check &bull; {report.importId || 'IMP-0001'}
            </div>
            <h2 className="text-base font-bold text-neutral-900 dark:text-white mt-0.5 font-display">
              Review {fileName}
            </h2>
          </div>
          <button
            type="button"
            onClick={onCancelImport}
            aria-label="Cancel CSV import"
            className="p-2 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="px-6 border-b border-neutral-200 dark:border-neutral-800 bg-[#FAF9F6] dark:bg-[#0B0C0E] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1 overflow-x-auto">
            {(
              [
                { id: 'summary', label: 'Summary' },
                {
                  id: 'quality',
                  label: `Data Quality (${scorecard ? `${scorecard.overallScore}% ${scorecard.grade}` : '100%'})`,
                },
                {
                  id: 'schema',
                  label: `Columns (${intelligence?.columnProfiles.length ?? 0})`,
                },
                {
                  id: 'lineage',
                  label: `Fixes & Duplicates (${intelligence?.transformations.length ?? 0})`,
                },
              ] as { id: ModalTab; label: string }[]
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-2.5 text-xs font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                  activeTab === tab.id
                    ? 'border-neutral-900 dark:border-white font-semibold text-neutral-900 dark:text-white'
                    : 'border-transparent text-neutral-500 hover:text-neutral-900 dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Export Bar */}
          <div className="flex items-center gap-1.5 py-1.5">
            <button
              type="button"
              onClick={() => {
                const scored = analyseOrders(cleanRows).orders;
                downloadScoredOrdersCsv(scored, currencyCode, convertSampleRates);
              }}
              disabled={cleanRows.length === 0}
              className="px-2.5 py-1 text-[11px] font-medium rounded-md border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#111113] text-neutral-900 dark:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-40 cursor-pointer whitespace-nowrap"
            >
              Download Cleaned CSV
            </button>
            {intelligence && intelligence.transformations.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  downloadTransformationAuditCsv(intelligence.transformations, fileName)
                }
                className="px-2.5 py-1 text-[11px] font-medium rounded-md border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#121417] text-neutral-900 dark:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer whitespace-nowrap"
              >
                Download Change Log
              </button>
            )}
          </div>
        </div>

        <div className="p-6 max-h-[70vh] overflow-y-auto space-y-5 text-xs">
          {/* Primary Counters Strip (Always visible) */}
          <div className="grid grid-cols-2 sm:grid-cols-6 divide-y sm:divide-y-0 sm:divide-x divide-neutral-200 dark:divide-neutral-800 border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden bg-[#FAF9F6] dark:bg-[#0B0C0E]">
            <div className="p-3">
              <div className="text-[11px] text-neutral-500">Rows Read</div>
              <div className="mt-1 text-lg font-bold font-mono tabular-nums text-neutral-900 dark:text-white">
                {report.rowsRead.toLocaleString()}
              </div>
            </div>
            <div className="p-3">
              <div className="text-[11px] text-neutral-500">Ready to Import</div>
              <div className="mt-1 text-lg font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                {report.rowsAccepted.toLocaleString()}
              </div>
            </div>
            <div className="p-3">
              <div className="text-[11px] text-neutral-500">Skipped Rows</div>
              <div className="mt-1 text-lg font-bold font-mono tabular-nums text-[#C83E2B] dark:text-red-400">
                {report.rowsQuarantined.toLocaleString()}
              </div>
            </div>
            <div className="p-3">
              <div className="text-[11px] text-neutral-500">Duplicates Removed</div>
              <div className="mt-1 text-lg font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400">
                {report.duplicatesRemoved.toLocaleString()}
              </div>
            </div>
            <div className="p-3">
              <div className="text-[11px] text-neutral-500">Values Cleaned</div>
              <div className="mt-1 text-lg font-bold font-mono tabular-nums text-neutral-900 dark:text-white">
                {report.repairedValueCount.toLocaleString()}
              </div>
            </div>
            <div className="p-3">
              <div className="text-[11px] text-neutral-500">Quality Score</div>
              <div className="mt-1 text-lg font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                {scorecard ? `${scorecard.overallScore}% (${scorecard.grade})` : '100% (A)'}
              </div>
            </div>
          </div>

          {activeTab === 'summary' && (
            <>
              {/* Slash Date Format Selector (D-06) */}
              {report.hasSlashDates && (
                <div className="p-4 border border-amber-300 dark:border-amber-800 bg-amber-50/50 dark:bg-amber-950/20 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="font-semibold text-neutral-900 dark:text-white">
                      Slash/Dash Dates Detected ({report.slashDatesReinterpreted.toLocaleString()} rows
                      {report.ambiguousDateCount
                        ? `, ${report.ambiguousDateCount.toLocaleString()} ambiguous`
                        : ''}
                      ): dd/mm/yyyy or mm/dd/yyyy?
                    </div>
                    <p className="text-neutral-600 dark:text-neutral-400">
                      Choose which date format this file uses (default is dd/mm/yyyy for Indian D2C data). Invalid calendar dates are skipped automatically.
                    </p>
                  </div>
                  <div className="flex items-center border border-neutral-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-[#121417] p-0.5 shrink-0">
                    {(['dd/mm/yyyy', 'mm/dd/yyyy'] as const).map((fmt) => (
                      <button
                        key={fmt}
                        type="button"
                        onClick={() => onChangeSlashDateFormat(fmt)}
                        className={`px-3 py-1.5 rounded-md font-mono text-xs font-medium cursor-pointer ${
                          slashDateFormat === fmt
                            ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-950'
                            : 'text-neutral-600 dark:text-neutral-400'
                        }`}
                      >
                        {fmt}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Zero-Value Promotional Order Approval Toggle */}
              {(report.zeroValueOrderCount ?? 0) > 0 && onToggleAllowZeroValue && (
                <div className="p-4 border border-neutral-300 dark:border-neutral-700 rounded-lg bg-[#FAF9F6] dark:bg-[#0B0C0E] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="font-semibold text-neutral-900 dark:text-white">
                      Zero-Value Orders Detected ({report.zeroValueOrderCount} row
                      {report.zeroValueOrderCount === 1 ? '' : 's'})
                    </div>
                    <p className="text-neutral-600 dark:text-neutral-400">
                      By default, zero-value orders are skipped. Include promotional or replacement orders if you want ₹0 orders counted in order volume.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onToggleAllowZeroValue(!allowZeroValueOrders)}
                    className={`px-3 py-1.5 rounded-lg font-mono text-xs font-medium border cursor-pointer shrink-0 ${
                      allowZeroValueOrders
                        ? 'bg-neutral-900 text-white border-neutral-900 dark:bg-white dark:text-neutral-950'
                        : 'bg-white text-neutral-800 border-neutral-300 dark:bg-[#121417] dark:text-neutral-200 dark:border-neutral-700'
                    }`}
                  >
                    {allowZeroValueOrders
                      ? 'Zero-Value Promo Orders: Included'
                      : 'Include Zero-Value Promo Orders'}
                  </button>
                </div>
              )}

              {/* Validation Findings Breakdown */}
              <div className="border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden divide-y divide-neutral-200 dark:divide-neutral-800">
                <div className="px-4 py-2.5 bg-[#FAF9F6] dark:bg-[#0B0C0E] font-semibold text-neutral-900 dark:text-white">
                  What Was Checked &amp; Cleaned
                </div>

                <div className="px-4 py-2.5 flex items-center justify-between">
                  <span className="text-neutral-600 dark:text-neutral-400">
                    Duplicate order_id rows removed (exact copies dropped; conflicts keep the earliest valid row)
                  </span>
                  <span className="font-mono font-semibold text-neutral-900 dark:text-white">
                    {report.duplicatesRemoved} removed
                    {report.conflictingDuplicates > 0
                      ? ` (${report.conflictingDuplicates} conflicting duplicate${report.conflictingDuplicates > 1 ? 's' : ''})`
                      : ''}
                  </span>
                </div>

                <div className="px-4 py-2.5 flex items-center justify-between">
                  <span className="text-neutral-600 dark:text-neutral-400">
                    Currency-formatted order values stripped &amp; repaired (e.g. &ldquo;₹1,299&rdquo; &rarr; 1299)
                  </span>
                  <span className="font-mono font-semibold text-neutral-900 dark:text-white">
                    {report.repairedValueCount} rows (sum: {report.repairedValueSum.toLocaleString()})
                  </span>
                </div>

                <div className="px-4 py-2.5 flex items-center justify-between">
                  <span className="text-neutral-600 dark:text-neutral-400">
                    Order values above ₹1 crore flagged and included in GMV at the original amount
                  </span>
                  <span className="font-mono font-semibold text-neutral-900 dark:text-white">
                    {report.highValueExclusionCount} rows
                  </span>
                </div>

                <div className="px-4 py-2.5 flex items-center justify-between">
                  <span className="text-neutral-600 dark:text-neutral-400">
                    RTO synonyms mapped (&ldquo;Return to Origin&rdquo;, &ldquo;Undelivered&rdquo;, &ldquo;Lost in transit&rdquo;)
                  </span>
                  <span className="font-mono font-semibold text-neutral-900 dark:text-white">
                    {report.rtoAltMappedCount} rows
                    {report.lostInTransitCount > 0
                      ? ` (${report.lostInTransitCount} Lost in transit)`
                      : ''}
                  </span>
                </div>

                <div className="px-4 py-2.5 flex items-center justify-between">
                  <span className="text-neutral-600 dark:text-neutral-400">
                    Missing customer_id (kept in order totals, excluded from customer scoring)
                  </span>
                  <span className="font-mono font-semibold text-neutral-900 dark:text-white">
                    {report.missingCustomerIdCount} rows
                  </span>
                </div>

                <div className="px-4 py-2.5 flex items-center justify-between">
                  <span className="text-neutral-600 dark:text-neutral-400">
                    Missing phone or address (kept; nothing is invented)
                  </span>
                  <span className="font-mono font-semibold text-neutral-900 dark:text-white">
                    {report.missingPhoneCount} blank phones, {report.missingAddressCount} blank addresses
                  </span>
                </div>

                <div className="px-4 py-2.5 flex items-center justify-between">
                  <span className="text-neutral-600 dark:text-neutral-400">
                    Missing or 5-digit pincodes (kept in order totals, excluded from pincode stats)
                  </span>
                  <span className="font-mono font-semibold text-neutral-900 dark:text-white">
                    {report.missingPincodeCount} missing, {report.fiveDigitPincodeCount} five-digit
                  </span>
                </div>

                <div className="px-4 py-2.5 flex items-center justify-between">
                  <span className="text-neutral-600 dark:text-neutral-400">
                    Out-of-range dates flagged (before year 2000 or future dates)
                  </span>
                  <span className="font-mono font-semibold text-neutral-900 dark:text-white">
                    {report.outOfRangeDateCount} rows ({report.beforeYear2000Count} pre-2000, {report.futureDateCount} future)
                  </span>
                </div>

                {Object.entries(report.quarantineReasonCounts).map(([reason, count]) => (
                  <div key={reason} className="px-4 py-2.5 flex items-center justify-between">
                    <span className="text-neutral-600 dark:text-neutral-400">
                      Skipped: {reason.replace(/_/g, ' ')}
                    </span>
                    <span className="font-mono font-semibold text-neutral-900 dark:text-white">
                      {count} rows
                    </span>
                  </div>
                ))}

                {(report.shiftedColumnRowCount ?? 0) > 0 && (
                  <div className="px-4 py-2.5 flex items-center justify-between">
                    <span className="text-[#C83E2B] dark:text-red-400 font-medium">
                      Shifted-column misaligned rows skipped
                    </span>
                    <span className="font-mono font-semibold text-[#C83E2B] dark:text-red-400">
                      {report.shiftedColumnRowCount} rows
                    </span>
                  </div>
                )}
              </div>

              {/* Conflicting Duplicate Warnings (D-03) */}
              {report.conflicts.length > 0 && (
                <div className="p-3.5 border border-red-300 dark:border-red-900 bg-red-50/60 dark:bg-red-950/30 space-y-1.5">
                  <div className="font-semibold text-[#C83E2B] dark:text-red-400">
                    Conflict Warning: {report.conflictingDuplicates} duplicate order_id row(s) had different values
                  </div>
                  <div className="space-y-1 font-mono text-[11px] text-neutral-700 dark:text-neutral-300">
                    {report.conflicts.slice(0, 5).map((c) => (
                      <div key={`${c.orderId}_${c.duplicateRowNumber}`}>
                        Order {c.orderId} (Row {c.duplicateRowNumber} vs Row {c.firstRowNumber}): differed in [{c.differingFields.join(', ')}]; earliest valid row kept ({report.duplicatePolicy}).
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Unknown Status Mapping Dropdowns (D-01) */}
              {unknownStatusKeys.length > 0 && (
                <div className="border border-amber-300 dark:border-amber-800 bg-amber-50/40 dark:bg-amber-950/20 p-4 space-y-3">
                  <div className="font-semibold text-neutral-900 dark:text-white">
                    Unknown Order Statuses Found: Map to Canonical Status to Include Rows
                  </div>
                  <div className="space-y-2">
                    {unknownStatusKeys.map((rawStatus) => {
                      const lower = rawStatus.toLowerCase();
                      return (
                        <div
                          key={rawStatus}
                          className="flex items-center justify-between gap-4 bg-white dark:bg-[#121417] p-2.5 rounded-lg border border-neutral-200 dark:border-neutral-800"
                        >
                          <span className="font-mono">
                            &ldquo;{rawStatus}&rdquo; ({report.unknownStatuses[rawStatus]} rows)
                          </span>
                          <select
                            aria-label={`Map status ${rawStatus}`}
                            value={statusOverrides[lower] || ''}
                            onChange={(e) => {
                              if (e.target.value) {
                                onChangeStatusOverride(
                                  lower,
                                  e.target.value as CanonicalOrderStatus
                                );
                              }
                            }}
                            className="border border-neutral-300 dark:border-neutral-700 rounded-md bg-[#FAF9F6] dark:bg-[#0B0C0E] px-2.5 py-1.5 text-xs font-mono"
                          >
                            <option value="">Skip row(s)</option>
                            <option value="Delivered">Delivered</option>
                            <option value="Returned">Returned</option>
                            <option value="RTO">RTO</option>
                            <option value="Cancelled">Cancelled</option>
                          </select>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Unknown Payment Mode Mapping Dropdowns */}
              {unknownPaymentKeys.length > 0 && (
                <div className="border border-amber-300 dark:border-amber-800 rounded-lg bg-amber-50/40 dark:bg-amber-950/20 p-4 space-y-3">
                  <div className="font-semibold text-neutral-900 dark:text-white">
                    Unrecognized Payment Modes: Choose COD or PREPAID
                  </div>
                  <div className="space-y-2">
                    {unknownPaymentKeys.map((rawMode) => {
                      const lower = rawMode.toLowerCase();
                      return (
                        <div
                          key={rawMode}
                          className="flex items-center justify-between gap-4 bg-white dark:bg-[#121417] p-2.5 rounded-lg border border-neutral-200 dark:border-neutral-800"
                        >
                          <span className="font-mono">
                            &ldquo;{rawMode}&rdquo; ({report.unknownPaymentModes[rawMode]} rows)
                          </span>
                          <select
                            aria-label={`Map payment mode ${rawMode}`}
                            value={paymentModeOverrides[lower] || ''}
                            onChange={(e) => {
                              if (e.target.value) {
                                onChangePaymentOverride(
                                  lower,
                                  e.target.value as CanonicalPayMode
                                );
                              }
                            }}
                            className="border border-neutral-300 dark:border-neutral-700 rounded-md bg-[#FAF9F6] dark:bg-[#0B0C0E] px-2.5 py-1.5 text-xs font-mono"
                          >
                            <option value="">Skip row(s)</option>
                            <option value="PREPAID">PREPAID</option>
                            <option value="COD">COD</option>
                          </select>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Skipped Rows Preview */}
              {quarantinedRows.length > 0 && (
                <div className="border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden">
                  <div className="px-4 py-2 bg-[#FAF9F6] dark:bg-[#0B0C0E] border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#C83E2B] dark:text-red-400">
                      Skipped Rows ({quarantinedRows.length} excluded from totals)
                    </span>
                    <button
                      type="button"
                      onClick={() => downloadQuarantinedRowsCsv(quarantinedRows, fileName)}
                      className="px-2.5 py-1 text-[11px] font-medium rounded-md border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#121417] text-neutral-900 dark:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
                    >
                      Download Skipped Rows CSV
                    </button>
                  </div>
                  <div className="max-h-36 overflow-y-auto divide-y divide-neutral-200 dark:divide-neutral-800">
                    {quarantinedRows.slice(0, 15).map((q) => (
                      <div
                        key={`${q.rowNumber}_${q.orderId}`}
                        className="px-4 py-2 flex items-center justify-between font-mono text-[11px]"
                      >
                        <span>
                          Row {q.rowNumber} ({q.orderId})
                        </span>
                        <span className="text-[#C83E2B] dark:text-red-400">{q.reason}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          {activeTab === 'quality' && scorecard && (
            <div className="space-y-4">
              {/* Data Quality Breakdown */}
              <div className="border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden">
                <div className="px-4 py-2.5 bg-[#FAF9F6] dark:bg-[#0B0C0E] border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between">
                  <span className="font-semibold text-neutral-900 dark:text-white">
                    Data Quality Breakdown
                  </span>
                  <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400">
                    Overall: {scorecard.overallScore}% (Grade {scorecard.grade})
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 divide-y sm:divide-x divide-neutral-200 dark:divide-neutral-800">
                  {[
                    { label: 'Completeness', val: scorecard.completeness },
                    { label: 'Validity', val: scorecard.validity },
                    { label: 'Consistency', val: scorecard.consistency },
                    { label: 'Uniqueness', val: scorecard.uniqueness },
                    { label: 'Value Consistency', val: scorecard.accuracyProxy },
                    { label: 'ID & Link Checks', val: scorecard.referentialIntegrity },
                  ].map((dim) => (
                    <div key={dim.label} className="p-3">
                      <div className="text-[11px] text-neutral-500">{dim.label}</div>
                      <div className="mt-1 text-base font-bold font-mono text-neutral-900 dark:text-white">
                        {dim.val}%
                      </div>
                    </div>
                  ))}
                </div>
                <div className="px-4 py-2 bg-[#FAF9F6] dark:bg-[#0B0C0E] border-t border-neutral-200 dark:border-neutral-800 text-[11px] text-neutral-500">
                  {scorecard.proxyDisclaimer}
                </div>
              </div>

              {/* Quality Deductions */}
              {scorecard.deductions.length > 0 && (
                <div className="border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden divide-y divide-neutral-200 dark:divide-neutral-800">
                  <div className="px-4 py-2 bg-[#FAF9F6] dark:bg-[#0B0C0E] font-semibold text-neutral-900 dark:text-white">
                    Score Deductions
                  </div>
                  {scorecard.deductions.map((d, idx) => (
                    <div
                      key={`${d.dimension}_${idx}`}
                      className="px-4 py-2 flex items-center justify-between font-mono text-[11px]"
                    >
                      <span className="text-neutral-700 dark:text-neutral-300">
                        [{d.dimension}] {d.reason}
                      </span>
                      <span className="text-[#C83E2B] dark:text-red-400 font-semibold">
                        -{d.pointsDeducted} pts
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {/* Comparison vs Current Store Orders */}
              {drift && (
                <div className="border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden divide-y divide-neutral-200 dark:divide-neutral-800">
                  <div className="px-4 py-2.5 bg-[#FAF9F6] dark:bg-[#0B0C0E] flex items-center justify-between">
                    <span className="font-semibold text-neutral-900 dark:text-white">
                      Comparison vs. Current Store Orders
                    </span>
                    <span className="font-mono uppercase text-[11px] font-bold">
                      Change: {drift.driftSeverity}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 divide-x divide-neutral-200 dark:divide-neutral-800">
                    <div className="p-3">
                      <div className="text-[11px] text-neutral-500">Order Value Shift</div>
                      <div className="mt-1 font-mono font-bold text-sm">
                        {drift.orderValuePsi}
                      </div>
                    </div>
                    <div className="p-3">
                      <div className="text-[11px] text-neutral-500">Return Rate Shift</div>
                      <div className="mt-1 font-mono font-bold text-sm">
                        {drift.returnRateDeltaPct > 0 ? '+' : ''}
                        {drift.returnRateDeltaPct}%
                      </div>
                    </div>
                    <div className="p-3">
                      <div className="text-[11px] text-neutral-500">RTO Rate Shift</div>
                      <div className="mt-1 font-mono font-bold text-sm">
                        {drift.rtoRateDeltaPct > 0 ? '+' : ''}
                        {drift.rtoRateDeltaPct}%
                      </div>
                    </div>
                    <div className="p-3">
                      <div className="text-[11px] text-neutral-500">Missing Value Shift</div>
                      <div className="mt-1 font-mono font-bold text-sm">
                        {drift.missingValueDeltaPct > 0 ? '+' : ''}
                        {drift.missingValueDeltaPct}%
                      </div>
                    </div>
                  </div>
                  <div className="p-3 space-y-1 font-mono text-[11px] text-neutral-600 dark:text-neutral-400">
                    {drift.driftAlerts.map((alert, i) => (
                      <div key={i}>&bull; {alert}</div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {activeTab === 'schema' && intelligence && (
            <div className="space-y-4">
              {/* Unmatched Column Mappings */}
              {intelligence.schemaInference.uncertainMappings.length > 0 &&
                onChangeColumnOverride && (
                  <div className="p-4 border border-amber-300 dark:border-amber-800 rounded-lg bg-amber-50/40 dark:bg-amber-950/20 space-y-2">
                    <div className="font-semibold text-neutral-900 dark:text-white">
                      Confirm Column Mapping:
                    </div>
                    {intelligence.schemaInference.uncertainMappings.map((m) => (
                      <div
                        key={m.sourceHeader}
                        className="flex items-center justify-between gap-4 bg-white dark:bg-[#121417] p-2.5 rounded-lg border border-neutral-200 dark:border-neutral-800"
                      >
                        <span className="font-mono text-[11px]">
                          CSV column &ldquo;{m.sourceHeader}&rdquo; &rarr; suggested &ldquo;
                          {m.mappedCanonicalField}&rdquo; ({Math.round(m.confidence * 100)}%)
                        </span>
                        <select
                          value={columnOverrides[m.sourceHeader] || ''}
                          onChange={(e) =>
                            onChangeColumnOverride(m.sourceHeader, e.target.value)
                          }
                          className="border border-neutral-300 dark:border-neutral-700 rounded-md bg-[#FAF9F6] dark:bg-[#0B0C0E] px-2.5 py-1 text-xs font-mono"
                        >
                          <option value="">Keep unmapped</option>
                          {CANONICAL_COLUMNS.map((col) => (
                            <option key={col} value={col}>
                              {col}
                            </option>
                          ))}
                        </select>
                      </div>
                    ))}
                  </div>
                )}

              {/* Column Mapping Table */}
              <div className="border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-x-auto">
                <table className="w-full text-left border-collapse font-mono text-[11px]">
                  <thead>
                    <tr className="bg-[#FAF9F6] dark:bg-[#0B0C0E] border-b border-neutral-200 dark:border-neutral-800 text-neutral-500">
                      <th className="p-2.5">CSV Column</th>
                      <th className="p-2.5">Mapped Field</th>
                      <th className="p-2.5">Detected Type</th>
                      <th className="p-2.5">Blank %</th>
                      <th className="p-2.5">Unique</th>
                      <th className="p-2.5">Sample Range</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                    {intelligence.columnProfiles.map((prof, idx) => {
                      const schemaMap = intelligence.schemaInference.mappings[idx];
                      return (
                        <tr key={prof.columnName}>
                          <td className="p-2.5 font-semibold text-neutral-900 dark:text-white">
                            {prof.columnName}
                          </td>
                          <td className="p-2.5">
                            {schemaMap?.mappedCanonicalField ? (
                              <span className="text-emerald-700 dark:text-emerald-400">
                                {schemaMap.mappedCanonicalField} (
                                {Math.round(schemaMap.confidence * 100)}%)
                              </span>
                            ) : (
                              <span className="text-neutral-400">unmapped</span>
                            )}
                          </td>
                          <td className="p-2.5">{prof.inferredType}</td>
                          <td className="p-2.5">{prof.nullPct}%</td>
                          <td className="p-2.5">{prof.uniqueCount.toLocaleString()}</td>
                          <td className="p-2.5 text-neutral-600 dark:text-neutral-400">
                            {prof.minNumeric !== undefined
                              ? `min=${prof.minNumeric}, med=${prof.medianNumeric}, max=${prof.maxNumeric}, IQR=${prof.iqrNumeric} (outliers=${prof.outlierCountNumeric})`
                              : prof.minDate
                              ? `${prof.minDate} to ${prof.maxDate}`
                              : `len ${prof.minTextLength}..${prof.maxTextLength}`}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'lineage' && intelligence && (
            <div className="space-y-4">
              {/* Duplicate & Linked Order Groups */}
              <div className="border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden">
                <div className="px-4 py-2 bg-[#FAF9F6] dark:bg-[#0B0C0E] border-b border-neutral-200 dark:border-neutral-800 font-semibold text-neutral-900 dark:text-white">
                  Duplicate &amp; Linked Order Groups ({intelligence.entityResolution.length})
                </div>
                <div className="max-h-36 overflow-y-auto divide-y divide-neutral-200 dark:divide-neutral-800 font-mono text-[11px]">
                  {intelligence.entityResolution.length === 0 ? (
                    <div className="p-3 text-neutral-500">
                      No duplicate clusters or multi-account household links found.
                    </div>
                  ) : (
                    intelligence.entityResolution.slice(0, 20).map((cl) => (
                      <div key={cl.clusterId} className="p-2.5 space-y-0.5">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-neutral-900 dark:text-white">
                            [{cl.kind}] {cl.primaryOrderId}
                          </span>
                          <span className="text-neutral-500">
                            Confidence: {Math.round(cl.confidence * 100)}% &bull; Policy:{' '}
                            {cl.policy}
                          </span>
                        </div>
                        <div className="text-neutral-600 dark:text-neutral-400">
                          {cl.matchReason}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Unusual Values & Mismatches */}
              <div className="border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden">
                <div className="px-4 py-2 bg-[#FAF9F6] dark:bg-[#0B0C0E] border-b border-neutral-200 dark:border-neutral-800 font-semibold text-neutral-900 dark:text-white">
                  Unusual Values &amp; Mismatches ({intelligence.anomalies.length})
                </div>
                <div className="max-h-36 overflow-y-auto divide-y divide-neutral-200 dark:divide-neutral-800 font-mono text-[11px]">
                  {intelligence.anomalies.length === 0 ? (
                    <div className="p-3 text-neutral-500">
                      No unusual values, shifted columns, or status contradictions found.
                    </div>
                  ) : (
                    intelligence.anomalies.slice(0, 20).map((anom, i) => (
                      <div
                        key={`${anom.orderId}_${anom.field}_${i}`}
                        className="p-2.5 flex items-center justify-between gap-3"
                      >
                        <div>
                          <span className="font-semibold text-neutral-900 dark:text-white">
                            Row {anom.rowNumber} ({anom.orderId}) [{anom.classification}]
                          </span>{' '}
                          <span className="text-neutral-600 dark:text-neutral-400">
                            : {anom.reason}
                          </span>
                        </div>
                        <span className="text-neutral-500 shrink-0">{anom.detector}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Automatic Fixes Applied */}
              <div className="border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden">
                <div className="px-4 py-2 bg-[#FAF9F6] dark:bg-[#0B0C0E] border-b border-neutral-200 dark:border-neutral-800 font-semibold text-neutral-900 dark:text-white">
                  Automatic Fixes Applied ({intelligence.transformations.length})
                </div>
                <div className="max-h-44 overflow-y-auto divide-y divide-neutral-200 dark:divide-neutral-800 font-mono text-[11px]">
                  {intelligence.transformations.slice(0, 25).map((tr, i) => (
                    <div
                      key={`${tr.rowNumber}_${tr.field}_${i}`}
                      className="p-2.5 flex items-center justify-between gap-3"
                    >
                      <div>
                        <span className="font-semibold text-neutral-900 dark:text-white">
                          Row {tr.rowNumber} ({tr.orderId}) &bull; {tr.field}:
                        </span>{' '}
                        <span className="text-neutral-500">
                          &ldquo;{tr.originalValue}&rdquo; &rarr; &ldquo;{tr.correctedValue}&rdquo;
                        </span>
                        <div className="text-neutral-600 dark:text-neutral-400">
                          [{tr.classification}] {tr.reason} ({tr.ruleOrModel})
                        </div>
                      </div>
                      <span className="text-neutral-500 shrink-0">
                        {Math.round(tr.confidence * 100)}%
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          <div className="p-3 border border-neutral-200 dark:border-neutral-800 rounded-lg bg-neutral-50 dark:bg-neutral-900/50 text-[11px] text-neutral-500">
            <strong>Import Rules:</strong> Blank or negative order values are skipped rather than treated as 0. Orders above 10,000,000 (1e7) are flagged and included in GMV at full value. Missing customer_id or non-6-digit pincodes are kept in order totals but excluded from customer and pincode scoring.
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-6 py-3.5 border-t border-neutral-200 dark:border-neutral-800 bg-[#FAF9F6] dark:bg-[#0B0C0E] flex items-center justify-between gap-3 text-xs">
          <span className="text-neutral-500">
            Ready to import {report.rowsAccepted.toLocaleString()} orders.
          </span>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onCancelImport}
              className="px-4 py-2 min-h-[44px] rounded-lg font-medium border border-neutral-300 dark:border-neutral-700 text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={onConfirmImport}
              disabled={report.rowsAccepted === 0}
              className="px-4 py-2 min-h-[44px] rounded-lg font-medium text-white bg-neutral-900 hover:bg-neutral-800 dark:bg-neutral-100 dark:text-neutral-950 disabled:opacity-50 cursor-pointer"
            >
              Import {report.rowsAccepted.toLocaleString()} Orders
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
