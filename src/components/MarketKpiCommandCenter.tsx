import React, { useState, useMemo } from 'react';
import { Download, Sliders, TrendingUp, Layers, ShieldCheck } from 'lucide-react';
import {
  CustomerRiskProfile,
  NormalizedOrder,
  PincodeRiskMetric,
  RiskAnalysisSummary,
} from '../utils/riskEngine';
import {
  computeMarketPulseMetrics,
  DEFAULT_UNIT_ECONOMICS_CONFIG,
  UnitEconomicsConfig,
} from '../utils/salesMetrics';

interface Props {
  orders: NormalizedOrder[];
  customers: CustomerRiskProfile[];
  pincodes: PincodeRiskMetric[];
  summary: RiskAnalysisSummary;
  formatCurrency: (val: number) => string;
  currencySymbol: string;
  postalLabel: string;
  prepaidLabel: string;
  onExportPincodeBlocklist: (rtoCutoffPct: number) => void;
  onExportWhatsappQueue: (codRiskCutoff: number, rtoCutoffPct: number) => void;
  onExportAdSuppression: (highRiskCutoff: number) => void;
}

type CommandTab = 'simulator' | 'unit_economics' | 'brackets';

export const MarketKpiCommandCenter: React.FC<Props> = ({
  orders,
  customers,
  pincodes,
  summary,
  formatCurrency,
  currencySymbol,
  postalLabel,
  prepaidLabel,
  onExportPincodeBlocklist,
  onExportWhatsappQueue,
  onExportAdSuppression,
}) => {
  const [activeLens, setActiveLens] = useState<CommandTab>('simulator');
  const [econConfig, setEconConfig] = useState<UnitEconomicsConfig>(
    DEFAULT_UNIT_ECONOMICS_CONFIG
  );

  const metrics = useMemo(
    () =>
      computeMarketPulseMetrics(
        orders,
        customers,
        pincodes,
        summary,
        econConfig
      ),
    [orders, customers, pincodes, summary, econConfig]
  );

  const formatSignedDelta = (val: number, suffix = '%', invertGood = false) => {
    const dirLabel = val > 0 ? 'Up ' : val < 0 ? 'Down ' : '';
    const isGood = invertGood ? val <= 0 : val >= 0;
    const colorClass =
      val === 0
        ? 'text-neutral-500'
        : isGood
        ? 'text-[#16A34A] dark:text-emerald-400'
        : 'text-[#EF4444] dark:text-red-400';
    return (
      <span className={`font-mono font-semibold ${colorClass}`}>
        {dirLabel}
        {Math.abs(val).toFixed(1)}
        {suffix}
      </span>
    );
  };

  return (
    <section className="border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] rounded-xl overflow-hidden">
      {/* Clean Header & 3-Tab Switcher */}
      <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-black dark:text-white font-display">
            Shipping Cost &amp; Profit Calculator
          </h2>
          <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
            See how much shipping cost and profit you save by converting risky COD orders to Prepaid.
          </p>
        </div>

        <div className="flex flex-wrap items-center border border-neutral-200 dark:border-neutral-800 bg-neutral-100 dark:bg-neutral-900 p-0.5 rounded-lg text-xs">
          <button
            type="button"
            onClick={() => setActiveLens('simulator')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 font-medium rounded-md transition-colors duration-150 cursor-pointer whitespace-nowrap ${
              activeLens === 'simulator'
                ? 'bg-black text-white dark:bg-white dark:text-black font-semibold'
                : 'text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white'
            }`}
          >
            <Sliders className="w-3.5 h-3.5" />
            1. COD Savings Calculator
          </button>
          <button
            type="button"
            onClick={() => setActiveLens('unit_economics')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 font-medium rounded-md transition-colors duration-150 cursor-pointer whitespace-nowrap ${
              activeLens === 'unit_economics'
                ? 'bg-black text-white dark:bg-white dark:text-black font-semibold'
                : 'text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white'
            }`}
          >
            <TrendingUp className="w-3.5 h-3.5" />
            2. Store Profit &amp; Margin
          </button>
          <button
            type="button"
            onClick={() => setActiveLens('brackets')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 font-medium rounded-md transition-colors duration-150 cursor-pointer whitespace-nowrap ${
              activeLens === 'brackets'
                ? 'bg-black text-white dark:bg-white dark:text-black font-semibold'
                : 'text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            3. Sales by Order Value ({metrics.valueBrackets.length})
          </button>
        </div>
      </div>

      {/* TAB 1: COD SAVINGS CALCULATOR */}
      {activeLens === 'simulator' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-neutral-200 dark:divide-neutral-800 items-stretch">
          {/* Left: 3 Big Savings Outcomes + Action Exports */}
          <div className="lg:col-span-6 p-5 flex flex-col justify-between space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-neutral-200 dark:divide-neutral-800 pb-4 border-b border-neutral-200 dark:border-neutral-800">
              <div className="pb-3 sm:pb-0 sm:pr-4">
                <div className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                  Estimated Profit Saved
                </div>
                <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-[#16A34A] dark:text-emerald-400">
                  {formatCurrency(metrics.projectedNetProfitUplift)}
                </div>
                <div className="mt-0.5 text-[11px] font-mono text-[#16A34A] dark:text-emerald-400">
                  {metrics.projectedMarginBpsGain} bps margin increase
                </div>
              </div>

              <div className="py-3 sm:py-0 sm:px-4">
                <div className="text-xs text-neutral-500 dark:text-neutral-400">
                  Shipping Cost Saved
                </div>
                <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-blue-600 dark:text-blue-400">
                  {formatCurrency(metrics.savedDeadFreightAndHandling)}
                </div>
                <div className="mt-0.5 text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
                  <span className="text-[#16A34A] dark:text-emerald-400 font-semibold">
                    {metrics.preventedRtoOrdersCount.toLocaleString()}
                  </span>{' '}
                  RTO orders avoided
                  {metrics.preventedReturnOrdersCount > 0 ? (
                    <>
                      {' '}·{' '}
                      <span className="text-[#16A34A] dark:text-emerald-400 font-semibold">
                        {metrics.preventedReturnOrdersCount.toLocaleString()}
                      </span>{' '}
                      returns
                    </>
                  ) : null}
                </div>
              </div>

              <div className="pt-3 sm:pt-0 sm:pl-4">
                <div className="text-xs text-neutral-500 dark:text-neutral-400">
                  Risky COD Orders
                </div>
                <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400">
                  {metrics.flaggedCodOrdersCount.toLocaleString()}
                </div>
                <div className="mt-0.5 text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
                  <span className="text-blue-600 dark:text-blue-400 font-semibold">
                    {metrics.recoveredPrepaidOrdersCount.toLocaleString()}
                  </span>{' '}
                  switch to {prepaidLabel}
                </div>
              </div>
            </div>

            <div className="space-y-2.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-black dark:text-white">
                <ShieldCheck className="w-4 h-4 text-black dark:text-white" />
                Download Action Lists for Your Store
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onExportPincodeBlocklist(econConfig.pincodeRtoCutoffPct)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] hover:bg-neutral-50 dark:hover:bg-neutral-900 text-black dark:text-white rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  1. High RTO {postalLabel} List CSV
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onExportWhatsappQueue(
                      econConfig.codRiskCutoffScore,
                      econConfig.pincodeRtoCutoffPct
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] hover:bg-neutral-50 dark:hover:bg-neutral-900 text-black dark:text-white rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  2. WhatsApp COD Confirm List CSV
                </button>
                <button
                  type="button"
                  onClick={() => onExportAdSuppression(econConfig.codRiskCutoffScore)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] hover:bg-neutral-50 dark:hover:bg-neutral-900 text-black dark:text-white rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  3. Ad Exclusion List CSV
                </button>
              </div>
            </div>
          </div>

          {/* Right: 6 Compact Sliders */}
          <div className="lg:col-span-6 p-5 bg-neutral-50/60 dark:bg-neutral-900/30 space-y-3.5">
            <div className="flex items-center justify-between pb-2.5 border-b border-neutral-200 dark:border-neutral-800">
              <span className="text-xs font-semibold text-black dark:text-white">
                Your Store Costs &amp; COD Settings
              </span>
              <button
                type="button"
                onClick={() => setEconConfig(DEFAULT_UNIT_ECONOMICS_CONFIG)}
                className="text-[11px] font-mono underline text-neutral-500 hover:text-black dark:hover:text-white cursor-pointer"
              >
                Reset Defaults
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-xs">
              <div>
                <div className="flex justify-between mb-1">
                  <span className="text-neutral-500 dark:text-neutral-400">Product Cost %</span>
                  <span className="font-mono font-semibold text-black dark:text-white">{econConfig.cogsPct}%</span>
                </div>
                <input
                  type="range"
                  min={15}
                  max={75}
                  step={1}
                  value={econConfig.cogsPct}
                  onChange={(e) =>
                    setEconConfig({ ...econConfig, cogsPct: Number(e.target.value) })
                  }
                  className="w-full accent-black dark:accent-white cursor-pointer"
                />
              </div>

              <div>
                <div className="flex justify-between mb-1">
                  <span className="text-neutral-500 dark:text-neutral-400">Forward Shipping</span>
                  <span className="font-mono font-semibold text-black dark:text-white">{formatCurrency(econConfig.forwardShippingPerOrder)}</span>
                </div>
                <input
                  type="range"
                  min={20}
                  max={200}
                  step={5}
                  value={econConfig.forwardShippingPerOrder}
                  onChange={(e) =>
                    setEconConfig({
                      ...econConfig,
                      forwardShippingPerOrder: Number(e.target.value),
                    })
                  }
                  className="w-full accent-black dark:accent-white cursor-pointer"
                />
              </div>

              <div>
                <div className="flex justify-between mb-1">
                  <span className="text-neutral-500 dark:text-neutral-400">RTO Return Fee</span>
                  <span className="font-mono font-semibold text-black dark:text-white">{formatCurrency(econConfig.reverseRtoPenaltyPerOrder)}</span>
                </div>
                <input
                  type="range"
                  min={20}
                  max={200}
                  step={5}
                  value={econConfig.reverseRtoPenaltyPerOrder}
                  onChange={(e) =>
                    setEconConfig({
                      ...econConfig,
                      reverseRtoPenaltyPerOrder: Number(e.target.value),
                    })
                  }
                  className="w-full accent-black dark:accent-white cursor-pointer"
                />
              </div>

              <div>
                <div className="flex justify-between mb-1">
                  <span className="text-neutral-500 dark:text-neutral-400">Max COD Risk Score</span>
                  <span className="font-mono font-semibold text-black dark:text-white">{econConfig.codRiskCutoffScore}</span>
                </div>
                <input
                  type="range"
                  min={25}
                  max={85}
                  step={5}
                  value={econConfig.codRiskCutoffScore}
                  onChange={(e) =>
                    setEconConfig({
                      ...econConfig,
                      codRiskCutoffScore: Number(e.target.value),
                    })
                  }
                  className="w-full accent-black dark:accent-white cursor-pointer"
                />
              </div>

              <div>
                <div className="flex justify-between mb-1">
                  <span className="text-neutral-500 dark:text-neutral-400">Max {postalLabel} RTO %</span>
                  <span className="font-mono font-semibold text-black dark:text-white">{econConfig.pincodeRtoCutoffPct}%</span>
                </div>
                <input
                  type="range"
                  min={10}
                  max={60}
                  step={5}
                  value={econConfig.pincodeRtoCutoffPct}
                  onChange={(e) =>
                    setEconConfig({
                      ...econConfig,
                      pincodeRtoCutoffPct: Number(e.target.value),
                    })
                  }
                  className="w-full accent-black dark:accent-white cursor-pointer"
                />
              </div>

              <div>
                <div className="flex justify-between mb-1">
                  <span className="text-neutral-500 dark:text-neutral-400">Switch to {prepaidLabel}</span>
                  <span className="font-mono font-semibold text-black dark:text-white">{econConfig.prepaidConversionPct}%</span>
                </div>
                <input
                  type="range"
                  min={20}
                  max={90}
                  step={5}
                  value={econConfig.prepaidConversionPct}
                  onChange={(e) =>
                    setEconConfig({
                      ...econConfig,
                      prepaidConversionPct: Number(e.target.value),
                    })
                  }
                  className="w-full accent-black dark:accent-white cursor-pointer"
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: STORE PROFIT & MARGIN */}
      {activeLens === 'unit_economics' && (
        <div className="divide-y divide-neutral-200 dark:divide-neutral-800">
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 divide-y sm:divide-y-0 sm:divide-x divide-neutral-200 dark:divide-neutral-800 text-xs">
            <div className="p-4">
              <div className="text-neutral-500 dark:text-neutral-400">Net Profit</div>
              <div className="mt-1 text-base font-bold font-mono text-[#16A34A] dark:text-emerald-400">
                {formatCurrency(metrics.contributionMarginCm2)}
              </div>
              <div className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
                {metrics.contributionMarginPct.toFixed(1)}% of sales
              </div>
            </div>

            <div className="p-4">
              <div className="text-neutral-500 dark:text-neutral-400">Wasted Shipping Cost</div>
              <div className="mt-1 text-base font-bold font-mono text-[#EF4444] dark:text-red-400">
                {formatCurrency(metrics.totalDeadFreightAndLogisticsBurn)}
              </div>
              <div className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
                {formatCurrency(metrics.deadFreightPerOrder)} per order
              </div>
            </div>

            <div className="p-4">
              <div className="text-neutral-500 dark:text-neutral-400">Max Ad Cost per Order</div>
              <div className="mt-1 text-base font-bold font-mono text-blue-600 dark:text-blue-400">
                {formatCurrency(metrics.maxProfitableCac)}
              </div>
              <div className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
                Safe ad budget
              </div>
            </div>

            <div className="p-4">
              <div className="text-neutral-500 dark:text-neutral-400">Minimum ROAS</div>
              <div className="mt-1 text-base font-bold font-mono text-amber-600 dark:text-amber-400">
                {metrics.breakEvenRoas.toFixed(2)}x
              </div>
              <div className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
                Min ad return
              </div>
            </div>

            <div className="p-4">
              <div className="text-neutral-500 dark:text-neutral-400">Repeat Customer %</div>
              <div className="mt-1 text-base font-bold font-mono text-blue-600 dark:text-blue-400">
                {metrics.repeatPurchaseRatePct.toFixed(1)}%
              </div>
              <div className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
                {metrics.repeatCustomers.toLocaleString()} repeat customers
              </div>
            </div>

            <div className="p-4">
              <div className="text-neutral-500 dark:text-neutral-400">Sales per Customer</div>
              <div className="mt-1 text-base font-bold font-mono text-[#16A34A] dark:text-emerald-400">
                {formatCurrency(metrics.netRealizedCustomerLtv)}
              </div>
              <div className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
                Total: {formatCurrency(metrics.grossCustomerLtv)}
              </div>
            </div>

            <div className="p-4">
              <div className="text-neutral-500 dark:text-neutral-400">New vs Repeat RTO</div>
              <div className="mt-1 text-base font-bold font-mono text-amber-600 dark:text-amber-400">
                {metrics.firstTimeBuyerRtoPct.toFixed(1)}% / {metrics.repeatBuyerRtoPct.toFixed(1)}%
              </div>
              <div className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
                Reorder gap: {metrics.avgInterPurchaseDays}d
              </div>
            </div>

            <div className="p-4">
              <div className="text-neutral-500 dark:text-neutral-400">Recent Sales Trend</div>
              <div className="mt-1 text-sm font-mono">
                Sales {formatSignedDelta(metrics.netRevenueDeltaPct, '%', false)}
              </div>
              <div className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
                RTO {formatSignedDelta(metrics.rtoRateDeltaPts, ' pts', true)}
                {metrics.trendOutlierOrdersExcluded > 0
                  ? ` · excludes ${metrics.trendOutlierOrdersExcluded} outlier orders above ${formatCurrency(Math.round(metrics.trendOutlierCap))} from this percent`
                  : ''}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: SALES BY ORDER VALUE */}
      {activeLens === 'brackets' && (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/50 text-neutral-500 dark:text-neutral-400">
                <th className="py-2.5 px-4 font-medium">Order Value Range</th>
                <th className="py-2.5 px-4 font-medium text-right">Orders</th>
                <th className="py-2.5 px-4 font-medium text-right">Total Sales</th>
                <th className="py-2.5 px-4 font-medium text-right">Delivered Sales</th>
                <th className="py-2.5 px-4 font-medium text-right">COD Orders</th>
                <th className="py-2.5 px-4 font-medium text-right">RTO Orders (%)</th>
                <th className="py-2.5 px-4 font-medium text-right">Returned (%)</th>
                <th className="py-2.5 px-4 font-medium">Recommended Rule</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
              {metrics.valueBrackets.map((b) => (
                <tr
                  key={b.bracketId}
                  className="hover:bg-neutral-50 dark:hover:bg-neutral-900/40 transition-colors"
                >
                  <td className="py-2.5 px-4 font-mono font-semibold text-black dark:text-white">
                    {b.bracketLabel}
                  </td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-right text-neutral-600 dark:text-neutral-300">
                    {b.orders.toLocaleString()}
                  </td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-right text-blue-600 dark:text-blue-400">
                    {formatCurrency(b.gmv)}
                  </td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-right text-[#16A34A] dark:text-emerald-400 font-medium">
                    {formatCurrency(b.netRealized)}
                  </td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-right text-neutral-600 dark:text-neutral-300">
                    {b.codOrders.toLocaleString()} ({b.codSharePct.toFixed(1)}%)
                  </td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-right">
                    <span
                      className={
                        b.rtoRatePct >= 20
                          ? 'text-[#EF4444] dark:text-red-400 font-semibold'
                          : 'text-amber-600 dark:text-amber-400'
                      }
                    >
                      {b.rtoOrders.toLocaleString()} ({b.rtoRatePct.toFixed(1)}%)
                    </span>
                  </td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-right">
                    <span
                      className={
                        b.returnRatePct >= 15
                          ? 'text-[#EF4444] dark:text-red-400 font-semibold'
                          : 'text-amber-600 dark:text-amber-400'
                      }
                    >
                      {b.returnOrders.toLocaleString()} ({b.returnRatePct.toFixed(1)}%)
                    </span>
                  </td>
                  <td className="py-2.5 px-4 text-black dark:text-neutral-200">
                    {b.rtoRatePct >= 20
                      ? `Take ${prepaidLabel} deposit or confirm on WhatsApp`
                      : b.returnRatePct >= 15
                      ? 'Offer size guide & instant exchange'
                      : 'Safe for standard checkout'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};
