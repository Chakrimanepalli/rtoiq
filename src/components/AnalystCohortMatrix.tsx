import React, { useMemo } from 'react';
import {
  CustomerRiskProfile,
  NormalizedOrder,
  isCancelledStatus,
  isCodPayment,
  isRtoStatus,
  orderGmvValue,
} from '../utils/riskEngine';

interface Props {
  orders: NormalizedOrder[];
  customers: CustomerRiskProfile[];
  formatCurrency: (val: number) => string;
  prepaidLabel?: string;
}

export const AnalystCohortMatrix: React.FC<Props> = ({
  orders,
  customers,
  formatCurrency,
  prepaidLabel = 'Prepaid (Card / Instant Pay)',
}) => {
  const stats = useMemo(() => {
    const prepaid = orders.filter((o) => !isCodPayment(o.paymentMode));
    const cod = orders.filter((o) => isCodPayment(o.paymentMode));

    const summarizeRail = (list: NormalizedOrder[]) => {
      const count = list.length;
      const gmv = list.reduce((s, o) => s + orderGmvValue(o), 0);
      const rtoList = list.filter((o) => isRtoStatus(o.orderStatus));
      const cancList = list.filter(
        (o) => !isRtoStatus(o.orderStatus) && !o.returnFlag && isCancelledStatus(o.orderStatus)
      );
      const retList = list.filter(
        (o) =>
          !isRtoStatus(o.orderStatus) &&
          (o.returnFlag || (!isCancelledStatus(o.orderStatus) && o.refundFlag))
      );
      const refList = list.filter((o) => o.refundFlag);
      const deliveredList = list.filter(
        (o) =>
          !isRtoStatus(o.orderStatus) &&
          !isCancelledStatus(o.orderStatus) &&
          !o.returnFlag &&
          !o.refundFlag
      );

      return {
        count,
        gmv,
        deliveredCount: deliveredList.length,
        deliveredPct: (deliveredList.length / Math.max(count, 1)) * 100,
        rtoCount: rtoList.length,
        rtoGmv: rtoList.reduce((s, o) => s + orderGmvValue(o), 0),
        rtoPct: (rtoList.length / Math.max(count, 1)) * 100,
        retCount: retList.length,
        retGmv: retList.reduce((s, o) => s + orderGmvValue(o), 0),
        retPct: (retList.length / Math.max(count, 1)) * 100,
        refCount: refList.length,
        refGmv: refList.reduce((s, o) => s + orderGmvValue(o), 0),
        refPct: (refList.length / Math.max(count, 1)) * 100,
        cancGmv: cancList.reduce((s, o) => s + orderGmvValue(o), 0),
      };
    };

    const prepaidMetrics = summarizeRail(prepaid);
    const codMetrics = summarizeRail(cod);
    const allMetrics = summarizeRail(orders);

    const sortedByLoss = [...customers].sort(
      (a, b) => b.refundValue - a.refundValue || b.returns - a.returns
    );
    const top1 = sortedByLoss[0];
    const top1ReturnShare = top1
      ? (top1.returns / Math.max(allMetrics.retCount, 1)) * 100
      : 0;
    const top1RefundShare = top1
      ? (top1.refundValue / Math.max(allMetrics.refGmv, 1)) * 100
      : 0;

    const grossGmv = allMetrics.gmv;
    const rtoLossGmv = allMetrics.rtoGmv;
    // Full refund total, same figure as Order Summary. It overlaps RTO, returns, and cancellations.
    const cashRefundGmv = orders
      .filter((o) => o.refundFlag)
      .reduce((s, o) => s + orderGmvValue(o), 0);
    const cancelledGmv = allMetrics.cancGmv;
    const returnsAndRtoGmv = Number((rtoLossGmv + allMetrics.retGmv).toFixed(2));
    const netRetainedGmv = Math.max(
      0,
      Number((grossGmv - rtoLossGmv - allMetrics.retGmv - cancelledGmv).toFixed(2))
    );

    return {
      prepaid: prepaidMetrics,
      cod: codMetrics,
      all: allMetrics,
      top1,
      top1ReturnShare,
      top1RefundShare,
      grossGmv,
      rtoLossGmv,
      cashRefundGmv,
      cancelledGmv,
      returnsAndRtoGmv,
      netRetainedGmv,
    };
  }, [orders, customers]);

  return (
    <section className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-neutral-200 dark:divide-neutral-800 border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#121417]">
      {/* Left 7 Columns: Prepaid vs COD Comparison */}
      <div className="lg:col-span-7 flex flex-col justify-between">
        <div>
          <div className="px-5 py-3.5 border-b border-neutral-200 dark:border-neutral-800">
            <h2 className="text-sm font-semibold text-neutral-900 dark:text-white">
              Prepaid vs COD Order Performance
            </h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
              Compare delivery, return, and RTO rates between Prepaid and Cash on Delivery orders
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-[#FAF9F6] dark:bg-[#0B0C0E] text-neutral-500">
                  <th className="py-2.5 px-3.5 font-medium">Payment Type</th>
                  <th className="py-2.5 px-3.5 font-medium text-right">Orders</th>
                  <th className="py-2.5 px-3.5 font-medium text-right">Total Sales</th>
                  <th className="py-2.5 px-3.5 font-medium text-right">Delivered %</th>
                  <th className="py-2.5 px-3.5 font-medium text-right">Returned</th>
                  <th className="py-2.5 px-3.5 font-medium text-right">Refund Amount</th>
                  <th className="py-2.5 px-3.5 font-medium text-right">RTO Orders</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800 font-mono tabular-nums">
                <tr>
                  <td className="py-2.5 px-3.5 font-sans font-semibold text-neutral-900 dark:text-white">
                    Prepaid ({prepaidLabel})
                  </td>
                  <td className="py-2.5 px-3.5 text-right text-neutral-700 dark:text-neutral-300">
                    {stats.prepaid.count}
                  </td>
                  <td className="py-2.5 px-3.5 text-right text-neutral-900 dark:text-white">
                    {formatCurrency(stats.prepaid.gmv)}
                  </td>
                  <td className="py-2.5 px-3.5 text-right text-neutral-700 dark:text-neutral-300">
                    {stats.prepaid.deliveredPct.toFixed(1)}%
                  </td>
                  <td className="py-2.5 px-3.5 text-right text-neutral-700 dark:text-neutral-300">
                    {stats.prepaid.retCount} ({stats.prepaid.retPct.toFixed(1)}%)
                  </td>
                  <td className="py-2.5 px-3.5 text-right text-neutral-900 dark:text-white">
                    {formatCurrency(stats.prepaid.refGmv)}
                  </td>
                  <td className="py-2.5 px-3.5 text-right text-neutral-700 dark:text-neutral-300">
                    {stats.prepaid.rtoCount} ({stats.prepaid.rtoPct.toFixed(1)}%)
                  </td>
                </tr>

                <tr>
                  <td className="py-2.5 px-3.5 font-sans font-semibold text-neutral-900 dark:text-white">
                    Cash on Delivery (COD)
                  </td>
                  <td className="py-2.5 px-3.5 text-right text-neutral-700 dark:text-neutral-300">
                    {stats.cod.count}
                  </td>
                  <td className="py-2.5 px-3.5 text-right text-neutral-900 dark:text-white">
                    {formatCurrency(stats.cod.gmv)}
                  </td>
                  <td className="py-2.5 px-3.5 text-right text-neutral-700 dark:text-neutral-300">
                    {stats.cod.deliveredPct.toFixed(1)}%
                  </td>
                  <td className="py-2.5 px-3.5 text-right text-neutral-700 dark:text-neutral-300">
                    {stats.cod.retCount} ({stats.cod.retPct.toFixed(1)}%)
                  </td>
                  <td className="py-2.5 px-3.5 text-right text-neutral-900 dark:text-white">
                    {formatCurrency(stats.cod.refGmv)}
                  </td>
                  <td className="py-2.5 px-3.5 text-right text-amber-700 dark:text-amber-400 font-semibold">
                    {stats.cod.rtoCount} ({stats.cod.rtoPct.toFixed(1)}%)
                  </td>
                </tr>

                <tr className="bg-[#FAF9F6] dark:bg-[#0B0C0E] font-semibold">
                  <td className="py-2.5 px-3.5 font-sans text-neutral-900 dark:text-white">
                    All Store Orders
                  </td>
                  <td className="py-2.5 px-3.5 text-right text-neutral-900 dark:text-white">
                    {stats.all.count}
                  </td>
                  <td className="py-2.5 px-3.5 text-right text-neutral-900 dark:text-white">
                    {formatCurrency(stats.all.gmv)}
                  </td>
                  <td className="py-2.5 px-3.5 text-right text-neutral-900 dark:text-white">
                    {stats.all.deliveredPct.toFixed(1)}%
                  </td>
                  <td className="py-2.5 px-3.5 text-right text-neutral-900 dark:text-neutral-100">
                    {stats.all.retCount} ({stats.all.retPct.toFixed(1)}%)
                  </td>
                  <td className="py-2.5 px-3.5 text-right text-[#C83E2B] dark:text-red-400">
                    {formatCurrency(stats.all.refGmv)}
                  </td>
                  <td className="py-2.5 px-3.5 text-right text-neutral-900 dark:text-white">
                    {stats.all.rtoCount} ({stats.all.rtoPct.toFixed(1)}%)
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        {stats.top1 && (
          <div className="px-5 py-3 border-t border-neutral-200 dark:border-neutral-800 bg-[#FAF9F6] dark:bg-[#0B0C0E] text-xs">
            <span className="font-semibold text-neutral-900 dark:text-white">
              Store Tip:{' '}
            </span>
            <span className="text-neutral-600 dark:text-neutral-400">
              Customer{' '}
              <span className="font-mono font-semibold text-neutral-900 dark:text-white">
                {stats.top1.customerId}
              </span>{' '}
              accounts for{' '}
              <span className="font-mono font-semibold text-[#C83E2B] dark:text-red-400">
                {stats.top1ReturnShare.toFixed(1)}% of all returns
              </span>{' '}
              and{' '}
              <span className="font-mono font-semibold text-[#C83E2B] dark:text-red-400">
                {stats.top1RefundShare.toFixed(1)}% of total refunds
              </span>
              .
            </span>
          </div>
        )}
      </div>

      {/* Right 5 Columns: Sales to Delivered Revenue Breakdown */}
      <div className="lg:col-span-5 p-5 flex flex-col justify-between">
        <div>
          <div className="pb-3 border-b border-neutral-200 dark:border-neutral-800 flex items-baseline justify-between">
            <div>
              <h2 className="text-sm font-semibold text-neutral-900 dark:text-white">
                Sales &amp; Returns Summary
              </h2>
              <p className="text-xs text-neutral-500 mt-0.5">
                Delivered sales value after returns and RTO orders
              </p>
            </div>
            <span className="text-xs font-mono tabular-nums font-semibold text-neutral-900 dark:text-white">
              {(
                (stats.netRetainedGmv / Math.max(stats.grossGmv, 1)) *
                100
              ).toFixed(1)}
              % delivered
            </span>
          </div>

          <div className="divide-y divide-neutral-200 dark:divide-neutral-800 mt-2 text-xs">
            <div className="py-2.5 flex items-center justify-between">
              <span className="text-neutral-700 dark:text-neutral-300 font-medium">
                Total Order Value ({stats.all.count} orders)
              </span>
              <span className="font-mono tabular-nums font-semibold text-neutral-900 dark:text-white">
                {formatCurrency(stats.grossGmv)}
              </span>
            </div>

            <div className="py-2.5 flex items-center justify-between">
              <span className="text-neutral-600 dark:text-neutral-400">
                RTO Undelivered Value ({stats.all.rtoCount} orders)
              </span>
              <span className="font-mono tabular-nums text-amber-700 dark:text-amber-400">
                {formatCurrency(stats.rtoLossGmv)}
              </span>
            </div>

            <div className="py-2.5 flex items-center justify-between">
              <span className="text-neutral-600 dark:text-neutral-400">
                Refunded Order Value ({stats.all.refCount} orders, same total as Order Summary)
              </span>
              <span className="font-mono tabular-nums text-[#C83E2B] dark:text-red-400">
                {formatCurrency(stats.cashRefundGmv)}
              </span>
            </div>

            <div className="py-2.5 flex items-center justify-between">
              <span className="text-neutral-600 dark:text-neutral-400">
                Cancelled Order Value
              </span>
              <span className="font-mono tabular-nums text-neutral-600 dark:text-neutral-400">
                {formatCurrency(stats.cancelledGmv)}
              </span>
            </div>

            <div className="py-3 flex items-center justify-between font-semibold">
              <span className="text-neutral-900 dark:text-white">
                Delivered Sales Revenue
              </span>
              <span className="font-mono tabular-nums text-sm text-[#16A34A] dark:text-emerald-400">
                {formatCurrency(stats.netRetainedGmv)}
              </span>
            </div>
          </div>
        </div>

        <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800 text-xs text-neutral-500 font-mono tabular-nums flex items-center justify-between">
          <span>
            Returns &amp; RTO Value:{' '}
            {formatCurrency(stats.returnsAndRtoGmv)}
          </span>
          <span>
            {(
              (stats.returnsAndRtoGmv / Math.max(stats.grossGmv, 1)) *
              100
            ).toFixed(1)}
            % of sales
          </span>
        </div>
      </div>
    </section>
  );
};
