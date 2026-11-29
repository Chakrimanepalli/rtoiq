import React, { useState, useEffect } from 'react';
import { X } from 'lucide-react';
import {
  CustomerRiskProfile,
  NormalizedOrder,
  isCancelledStatus,
  isRtoStatus,
} from '../utils/riskEngine';
import { BLUEPRINT_CONSTRAINTS, clampString } from '../firebase';
import { maskAddress, maskPhone } from '../utils/currency';

export type ReviewDecision =
  | 'approved'
  | 'watchlist'
  | 'cod_restricted'
  | 'manual_verification';

export interface CustomerReviewRecord {
  reviewId: string;
  ownerId: string;
  customerId: string;
  decision: ReviewDecision;
  notes: string;
  riskScoreAtReview: number;
  updatedAt?: unknown;
}

interface Props {
  customer: CustomerRiskProfile;
  customerOrders: NormalizedOrder[];
  existingReview?: CustomerReviewRecord;
  formatCurrency: (val: number) => string;
  piiMaskingEnabled?: boolean;
  onClose: () => void;
  onSaveReview: (decision: ReviewDecision, notes: string) => Promise<void>;
}

const DECISION_OPTIONS: {
  value: ReviewDecision;
  label: string;
  whenToUse: string;
  desc: string;
}[] = [
  {
    value: 'manual_verification',
    label: 'Confirm Order on Phone or WhatsApp',
    whenToUse: 'Best for High Risk',
    desc: 'Hold their next order until your team confirms their delivery address on call or WhatsApp.',
  },
  {
    value: 'cod_restricted',
    label: 'Allow Prepaid Only (Turn Off COD)',
    whenToUse: 'Best for Repeat RTO',
    desc: 'Allow online Prepaid orders only so your store does not lose return shipping charges on COD.',
  },
  {
    value: 'watchlist',
    label: 'Check Return Item Before Refund',
    whenToUse: 'Best for Medium Risk',
    desc: 'Ship normally, and ask warehouse staff to check returned items before issuing a refund.',
  },
  {
    value: 'approved',
    label: 'Mark as Safe Customer',
    whenToUse: 'Size Exchange / Normal Shopper',
    desc: 'Genuine customer who ordered multiple sizes. Clear the warning for future orders.',
  },
];

export const CustomerReviewModal: React.FC<Props> = ({
  customer,
  customerOrders,
  existingReview,
  formatCurrency,
  piiMaskingEnabled = false,
  onClose,
  onSaveReview,
}) => {
  const [decision, setDecision] = useState<ReviewDecision>(
    existingReview?.decision ||
      (customer.riskLevel === 'High'
        ? 'manual_verification'
        : customer.riskLevel === 'Medium'
        ? 'watchlist'
        : 'approved')
  );
  const [notes, setNotes] = useState<string>(existingReview?.notes || '');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSaveReview(
        decision,
        clampString(notes, BLUEPRINT_CONSTRAINTS.MAX_REVIEW_NOTES_LENGTH)
      );
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const codRtoPct =
    customer.codOrders > 0
      ? ((customer.rtoCount / customer.codOrders) * 100).toFixed(0)
      : '0';
  const serialRtoTriggered = Boolean(
    customer.serialRtoFlag ??
      (customer.rtoCount >= 3 ||
        (customer.codOrders >= 3 && customer.rtoCount / customer.codOrders >= 0.6))
  );
  const highRate3PlusTriggered =
    customer.returns < 3 && customer.orders >= 3 && customer.returnRate >= 0.6;
  const linkedAccounts = Array.from(
    new Set([...customer.sharedPhoneAccounts, ...customer.sharedAddressAccounts])
  );
  const fraudRingTriggered = Boolean(customer.isFraudRingMember);
  const sharedHouseholdOnly = Boolean(customer.isSharedHousehold && !fraudRingTriggered);

  const scoreBreakdown: {
    label: string;
    points: number;
    triggered: boolean;
    informational?: boolean;
    detail: string;
  }[] = [
    {
      label: '3 or more returned orders',
      points: 35,
      triggered: customer.returns >= 3,
      detail: `${customer.returns} returns recorded`,
    },
    ...(highRate3PlusTriggered
      ? [
          {
            label: 'High return rate (60%+ across 3+ orders)',
            points: 30,
            triggered: true,
            detail: `${(customer.returnRate * 100).toFixed(1)}% return rate across ${customer.orders} orders`,
          },
        ]
      : []),
    {
      label: 'Returned more than 50% of orders (min 4 orders)',
      points: 30,
      triggered: customer.orders >= 4 && customer.returnRate > 0.5,
      detail: `${(customer.returnRate * 100).toFixed(1)}% return rate across ${customer.orders} orders`,
    },
    {
      label: '2 or more cash refunds claimed',
      points: 20,
      triggered: customer.refunds >= 2,
      detail: `${customer.refunds} refunds (${formatCurrency(customer.refundValue)})`,
    },
    {
      label: 'Repeated COD RTO refusals (3+ RTO or 60%+ COD RTO)',
      points: 45,
      triggered: serialRtoTriggered,
      detail:
        customer.codOrders > 0
          ? `${customer.rtoCount} RTO across ${customer.codOrders} COD orders (${codRtoPct}%)`
          : `${customer.rtoCount} RTO recorded`,
    },
    {
      label: sharedHouseholdOnly
        ? 'Shared phone/address household (clean history)'
        : 'Linked identity ring with elevated return/RTO rate',
      points: sharedHouseholdOnly ? 0 : 40,
      triggered: fraudRingTriggered,
      informational: sharedHouseholdOnly,
      detail:
        linkedAccounts.length > 0
          ? `${sharedHouseholdOnly ? 'Clean cluster with' : 'Linked ring with'} ${linkedAccounts.join(', ')}`
          : 'No multi-account cluster detected',
    },
  ];

  const rawRuleSum = scoreBreakdown.reduce(
    (acc, r) => acc + (r.triggered ? r.points : 0),
    0
  );

  const maskedPrimaryAddress = maskAddress(
    customer.addresses[0] || 'No address',
    piiMaskingEnabled
  );
  const maskedPrimaryPhone =
    customer.phones.length > 0
      ? maskPhone(customer.phones[0], piiMaskingEnabled)
      : 'No phone';

  const netKeptValue =
    customerOrders.length > 0
      ? Number(
          customerOrders
            .filter(
              (o) =>
                !isRtoStatus(o.orderStatus) &&
                !isCancelledStatus(o.orderStatus) &&
                !o.returnFlag &&
                !o.refundFlag
            )
            .reduce((acc, o) => acc + o.orderValue, 0)
            .toFixed(2)
        )
      : Math.max(0, Number((customer.spend - customer.refundValue).toFixed(2)));

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label={`Customer review for ${customer.customerId}`}
    >
      <div className="bg-white dark:bg-[#111113] border border-neutral-200 dark:border-neutral-800 rounded-xl max-w-2xl w-full overflow-hidden my-8 shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-neutral-200 dark:border-neutral-800">
          <div>
            <div className="text-xs font-mono text-neutral-500">
              Customer Order History &amp; Action · {maskedPrimaryPhone}
            </div>
            <h3 className="text-base font-bold text-neutral-900 dark:text-neutral-100 mt-0.5 font-display">
              Customer {customer.customerId}: {customer.riskLevel} Risk ({customer.riskScore}/100)
            </h3>
          </div>
          <button
            onClick={onClose}
            aria-label="Close review modal"
            className="p-1.5 rounded-lg text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-6 max-h-[82vh] overflow-y-auto">
          {/* Customer Summary Banner */}
          <div className="bg-neutral-50 dark:bg-neutral-900/50 border border-neutral-200 dark:border-neutral-800 rounded-lg p-4 space-y-2">
            <div className="text-xs font-semibold text-neutral-900 dark:text-white">
              Order Summary for Customer {customer.customerId}
            </div>
            <p className="text-xs text-neutral-700 dark:text-neutral-300 leading-relaxed">
              This customer placed{' '}
              <span className="font-semibold">{customer.orders} orders</span> worth{' '}
              <span className="font-mono font-semibold">
                {formatCurrency(customer.spend)}
              </span>
              . They returned{' '}
              <span className="font-semibold">
                {customer.returns} orders ({(customer.returnRate * 100).toFixed(1)}%)
              </span>{' '}
              and took{' '}
              <span className="font-mono font-semibold">
                {formatCurrency(customer.refundValue)}
              </span>{' '}
              in refunds ({customer.refunds} refunds).{' '}
              {customer.rtoCount > 0
                ? `They also had ${customer.rtoCount} RTO undelivered order(s). `
                : ''}
              Delivered sales kept by your store:{' '}
              <span className="font-mono font-semibold">
                {formatCurrency(netKeptValue)}
              </span>
              .
            </p>
          </div>

          {/* 5-Column Key Numbers Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-neutral-200 dark:divide-neutral-800 border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden bg-white dark:bg-[#111113]">
            <div className="p-3">
              <div className="text-[11px] text-neutral-500">Risk Score</div>
              <div className="mt-1 text-base font-bold font-mono tabular-nums text-neutral-900 dark:text-neutral-100">
                {customer.riskScore} / 100
              </div>
              <div className="text-[11px] text-neutral-500">{customer.riskLevel} Risk</div>
            </div>
            <div className="p-3">
              <div className="text-[11px] text-neutral-500">RTO heuristic score</div>
              <div className="mt-1 text-base font-bold font-mono tabular-nums text-neutral-900 dark:text-neutral-100">
                {customer.rtoProbability}/100
              </div>
              <div className="text-[11px] text-neutral-500">
                {customer.codOrders} of {customer.orders} COD
              </div>
            </div>
            <div className="p-3">
              <div className="text-[11px] text-neutral-500">Returned Orders</div>
              <div className="mt-1 text-base font-bold font-mono tabular-nums text-neutral-900 dark:text-neutral-100">
                {customer.returns} of {customer.orders}
              </div>
              <div className="text-[11px] text-neutral-500">
                {(customer.returnRate * 100).toFixed(1)}% return rate
              </div>
            </div>
            <div className="p-3">
              <div className="text-[11px] text-neutral-500">Refund Amount</div>
              <div className="mt-1 text-base font-bold font-mono tabular-nums text-[#EF4444] dark:text-red-400">
                {formatCurrency(customer.refundValue)}
              </div>
              <div className="text-[11px] text-neutral-500">
                {customer.refunds} refunded orders
              </div>
            </div>
            <div className="p-3">
              <div className="text-[11px] text-neutral-500">Total Spend</div>
              <div className="mt-1 text-base font-bold font-mono tabular-nums text-neutral-900 dark:text-neutral-100">
                {formatCurrency(customer.spend)}
              </div>
              <div className="text-[11px] text-neutral-500 truncate" title={maskedPrimaryAddress}>
                {maskedPrimaryAddress}
              </div>
            </div>
          </div>

          {/* Score Breakdown Checklist */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="text-xs font-semibold text-neutral-900 dark:text-white">
                Why Risk Score is {customer.riskScore}/100:
              </span>
              {rawRuleSum > 100 && (
                <span className="text-[11px] font-mono text-neutral-500">
                  Raw {rawRuleSum} pts capped at 100
                </span>
              )}
            </div>
            <div className="border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden divide-y divide-neutral-200 dark:divide-neutral-800 text-xs">
              {scoreBreakdown.map((rule) => (
                <div
                  key={rule.label}
                  className={`px-3.5 py-2 flex items-center justify-between ${
                    rule.triggered
                      ? 'bg-neutral-50 dark:bg-neutral-900/50 text-neutral-900 dark:text-white font-medium'
                      : rule.informational
                      ? 'bg-emerald-50/40 dark:bg-emerald-950/20 text-emerald-800 dark:text-emerald-300'
                      : 'text-neutral-400 dark:text-neutral-500'
                  }`}
                >
                  <div>
                    <span>{rule.triggered ? '✓ ' : rule.informational ? 'ℹ ' : '○ '}</span>
                    <span>{rule.label}:</span>
                    <span className="text-neutral-500 font-normal"> {rule.detail}</span>
                  </div>
                  <span className="font-mono tabular-nums shrink-0 ml-2">
                    {rule.triggered ? `+${rule.points} pts` : '0 pts'}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Past Orders List */}
          <div>
            <div className="text-xs font-semibold text-neutral-900 dark:text-white mb-2">
              Orders from {customer.customerId} ({customerOrders.length})
            </div>
            <div className="border border-neutral-200 dark:border-neutral-800 overflow-x-auto max-h-44">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-[#FAF9F6] dark:bg-[#0B0C0E] text-neutral-500">
                    <th className="py-2 px-3 font-medium">Order ID</th>
                    <th className="py-2 px-3 font-medium">Order Date</th>
                    <th className="py-2 px-3 font-medium">Payment</th>
                    <th className="py-2 px-3 font-medium text-right">Order Value</th>
                    <th className="py-2 px-3 font-medium">Order Status</th>
                    <th className="py-2 px-3 font-medium">Return Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                  {customerOrders.map((ord) => (
                    <tr key={ord.orderId}>
                      <td className="py-2 px-3 font-mono text-neutral-900 dark:text-neutral-100">
                        {ord.orderId}
                      </td>
                      <td className="py-2 px-3 font-mono text-neutral-600 dark:text-neutral-400">
                        {ord.orderDate}
                      </td>
                      <td className="py-2 px-3 font-mono text-neutral-600 dark:text-neutral-400">
                        {ord.paymentMode}
                      </td>
                      <td className="py-2 px-3 font-mono tabular-nums text-right text-neutral-900 dark:text-neutral-100">
                        {formatCurrency(ord.orderValue)}
                      </td>
                      <td className="py-2 px-3 text-neutral-800 dark:text-neutral-200">
                        {ord.orderStatus}
                        {ord.refundFlag ? ' (Refunded)' : ''}
                      </td>
                      <td className="py-2 px-3 text-neutral-500">
                        {ord.returnReason || 'None'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Decision Form */}
          <form onSubmit={handleSubmit} className="space-y-4 pt-3 border-t border-neutral-200 dark:border-neutral-800">
            <div>
              <label className="block text-xs font-semibold text-neutral-900 dark:text-white mb-2">
                Select Action for {customer.customerId}&apos;s Next Order
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {DECISION_OPTIONS.map((opt) => {
                  const selected = decision === opt.value;
                  return (
                    <button
                      type="button"
                      key={opt.value}
                      onClick={() => setDecision(opt.value)}
                      className={`text-left p-3 border transition-colors cursor-pointer ${
                        selected
                          ? 'border-neutral-900 dark:border-neutral-100 bg-[#FAF9F6] dark:bg-[#0B0C0E]'
                          : 'border-neutral-200 dark:border-neutral-800 hover:border-neutral-400 dark:hover:border-neutral-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                          {opt.label}
                        </span>
                        <span className="text-[10px] font-mono text-neutral-500">
                          {opt.whenToUse}
                        </span>
                      </div>
                      <div className="text-xs text-neutral-500 dark:text-neutral-400 mt-1 leading-relaxed">
                        {opt.desc}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label
                htmlFor="review-notes"
                className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1.5"
              >
                Team Note (optional, visible to your dispatch and support staff)
              </label>
              <textarea
                id="review-notes"
                rows={2}
                maxLength={500}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Example: Called customer; they promised to accept prepaid delivery next time."
                className="w-full border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0B0C0E] px-3 py-2 text-xs text-neutral-900 dark:text-neutral-100 focus:outline-none focus:border-neutral-900 dark:focus:border-neutral-300"
              />
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-medium text-neutral-700 dark:text-neutral-300 border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-xs font-medium text-white bg-neutral-900 hover:bg-neutral-800 dark:bg-neutral-100 dark:text-neutral-950 dark:hover:bg-white disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {saving ? 'Saving...' : 'Save Decision'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
