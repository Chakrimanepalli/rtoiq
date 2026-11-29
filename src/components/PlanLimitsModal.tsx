import React, { useCallback, useEffect, useState } from 'react';
import { Check, CreditCard, Download, Lock, RotateCcw, ShieldCheck, X, Zap } from 'lucide-react';
import {
  PLAN_CATALOG,
  PLAN_ORDER,
  PlanGatedFeature,
  PlanTier,
  formatPlanLimit,
  getPlanLimits,
  getRequiredPlanForFeature,
} from '../utils/plans';

interface BillingSubscriptionInfo {
  planId: PlanTier;
  billingCycle: 'MONTHLY' | 'ANNUAL';
  status: string;
  currentPeriodEnd: string | null;
  gracePeriodEndsAt?: string | null;
  graceUntil?: string | null;
  cancelAtPeriodEnd: boolean;
  scheduledPlanId?: PlanTier | null;
}

interface BillingEntitlementsInfo {
  planId: PlanTier;
  status: string;
  daysLeft: number;
  isGracePeriod: boolean;
  cancelAtPeriodEnd: boolean;
  currentPeriodEnd: string;
  gracePeriodEndsAt: string | null;
  scheduledPlanId: PlanTier | null;
}

interface BillingUsageInfo {
  periodMonth?: string;
  periodYm?: string;
  ordersIngested: number;
  webhooksProcessed: number;
  riskChecksExecuted: number;
  emailsSent: number;
  backupsCreated: number;
}

interface BillingInvoiceInfo {
  id: string;
  documentType?: 'INVOICE' | 'CREDIT_NOTE';
  invoiceNumber?: string;
  planId: PlanTier;
  billingCycle: 'MONTHLY' | 'ANNUAL';
  currency: string;
  subtotalMinor?: number;
  taxType?: 'CGST_SGST' | 'IGST' | 'NONE';
  taxAmountMinor?: number;
  amountMinor: number;
  status: string;
  issuedAt?: string;
  createdAt?: string;
}

interface PendingSandboxCheckout {
  planId: PlanTier;
  billingCycle: 'MONTHLY' | 'ANNUAL';
  currency: 'INR' | 'USD';
  subscriptionId: string;
  orderId: string;
  amountMinor: number;
  prorationCreditMinor: number;
  subtotalMinor: number;
  gstRatePercent: number;
  taxType: 'CGST_SGST' | 'IGST' | 'NONE';
  taxAmountMinor: number;
  netAmountMinor: number;
  sandboxSignature: string;
}

interface RazorpaySuccessResponse {
  razorpay_order_id?: string;
  razorpay_subscription_id?: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

interface RazorpayWindow {
  Razorpay?: new (options: Record<string, unknown>) => {
    open: () => void;
    on: (event: string, cb: (resp: { error?: { description?: string } }) => void) => void;
  };
}

interface PlanLimitsModalProps {
  isOpen: boolean;
  currentPlan: PlanTier;
  currencyCode: string;
  ordersCount: number;
  storesCount: number;
  teamCount: number;
  blockedReason?: string | null;
  blockedFeature?: PlanGatedFeature | null;
  userEmail?: string;
  storeName?: string;
  canManageBilling?: boolean;
  getAuthHeaders?: () => Promise<Record<string, string>>;
  onBillingUpdated?: () => Promise<void> | void;
  onSelectPlan?: (tier: PlanTier) => void;
  onClose: () => void;
}

const FEATURE_LABELS: Record<PlanGatedFeature, string> = {
  orders: 'Monthly Order Volume Limit',
  stores: 'Multi-Store Workspaces',
  team: 'Team Collaboration & RBAC',
  live_sync: 'Live Store & Courier Webhooks',
  email_alerts: 'Automated Email Risk Alerts',
  action_queues: 'Action Queues & Blocklist Exports',
  backups: 'Encrypted Server Backup Snapshots',
  checkout_api: 'Pre-Dispatch Checkout COD API',
  playbooks: 'Automated Risk Playbooks & Audit CSV',
};

function loadRazorpayCheckoutScript(): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if ((window as unknown as RazorpayWindow).Razorpay) return Promise.resolve(true);
  return new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export const PlanLimitsModal: React.FC<PlanLimitsModalProps> = ({
  isOpen,
  currentPlan,
  currencyCode,
  ordersCount,
  storesCount,
  teamCount,
  blockedReason,
  blockedFeature,
  userEmail,
  storeName,
  canManageBilling = true,
  getAuthHeaders,
  onBillingUpdated,
  onSelectPlan,
  onClose,
}) => {
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'annual'>('annual');
  const [subscription, setSubscription] = useState<BillingSubscriptionInfo | null>(null);
  const [entitlements, setEntitlements] = useState<BillingEntitlementsInfo | null>(null);
  const [usage, setUsage] = useState<BillingUsageInfo | null>(null);
  const [invoices, setInvoices] = useState<BillingInvoiceInfo[]>([]);
  const [busyTier, setBusyTier] = useState<string | null>(null);
  const [downloadingInvId, setDownloadingInvId] = useState<string | null>(null);
  const [gstRatePercent, setGstRatePercent] = useState<number>(18);
  const [pendingSandbox, setPendingSandbox] = useState<PendingSandboxCheckout | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const loadBillingStatus = useCallback(async () => {
    if (!getAuthHeaders) return;
    try {
      const headers = await getAuthHeaders();
      const [statusResp, entResp] = await Promise.all([
        fetch('/api/billing/status', { headers }),
        fetch('/api/billing/entitlements', { headers }),
      ]);
      if (statusResp.ok) {
        const data = (await statusResp.json()) as {
          subscription?: BillingSubscriptionInfo;
          usage?: BillingUsageInfo;
          invoices?: BillingInvoiceInfo[];
          taxConfig?: { gstRatePercent?: number };
        };
        if (data.subscription) setSubscription(data.subscription);
        if (data.usage) setUsage(data.usage);
        if (Array.isArray(data.invoices)) setInvoices(data.invoices);
        if (typeof data.taxConfig?.gstRatePercent === 'number') {
          setGstRatePercent(data.taxConfig.gstRatePercent);
        }
      }
      if (entResp.ok) {
        const entData = (await entResp.json()) as BillingEntitlementsInfo;
        if (entData?.planId) setEntitlements(entData);
      }
    } catch {
      // Offline / static mode
    }
  }, [getAuthHeaders]);

  useEffect(() => {
    if (!isOpen) return;
    setFeedback(null);
    setPendingSandbox(null);
    void loadBillingStatus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose, loadBillingStatus]);

  if (!isOpen) return null;

  const isInr = currencyCode === 'INR';
  const authoritativePlan = entitlements?.planId || currentPlan;
  const limits = getPlanLimits(authoritativePlan);
  const requiredTier: PlanTier = blockedFeature
    ? getRequiredPlanForFeature(blockedFeature, authoritativePlan)
    : authoritativePlan === 'FREE'
    ? 'PRO'
    : authoritativePlan === 'PRO'
    ? 'BUSINESS'
    : 'ENTERPRISE';

  const formatTierPrice = (tier: PlanTier): string => {
    const cfg = PLAN_CATALOG[tier];
    if (isInr) {
      const amount =
        billingCycle === 'annual' ? cfg.priceInrAnnualMonthly : cfg.priceInrMonthly;
      return `₹${amount.toLocaleString('en-IN')}`;
    }
    const amount =
      billingCycle === 'annual' ? cfg.priceUsdAnnualMonthly : cfg.priceUsdMonthly;
    return `$${amount.toLocaleString('en-US')}`;
  };

  const handleVerifyPayment = async (params: {
    planId: PlanTier;
    billingCycle: 'MONTHLY' | 'ANNUAL';
    currency: 'INR' | 'USD';
    razorpayOrderId?: string;
    razorpaySubscriptionId?: string;
    razorpayPaymentId: string;
    razorpaySignature: string;
  }) => {
    if (!getAuthHeaders) return;
    const headers = await getAuthHeaders();
    const verifyResp = await fetch('/api/billing/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(params),
    });
    const verifyData = (await verifyResp.json()) as { error?: string };
    if (!verifyResp.ok) {
      throw new Error(verifyData.error || 'Payment verification failed.');
    }
    setPendingSandbox(null);
    setFeedback({
      kind: 'ok',
      text: `${PLAN_CATALOG[params.planId].name} subscription verified and activated.`,
    });
    await loadBillingStatus();
    await onBillingUpdated?.();
  };

  const handleResumeSubscription = async () => {
    if (!getAuthHeaders) return;
    setBusyTier('RESUME');
    setFeedback(null);
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch('/api/billing/resume', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
      });
      const data = (await resp.json()) as { error?: string };
      if (!resp.ok) throw new Error(data.error || 'Unable to resume subscription.');
      setFeedback({
        kind: 'ok',
        text: 'Auto-renewal resumed. Your subscription will continue at period end.',
      });
      await loadBillingStatus();
      await onBillingUpdated?.();
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Unable to resume subscription.',
      });
    } finally {
      setBusyTier(null);
    }
  };

  const handleStartUpgrade = async (tierId: PlanTier) => {
    setFeedback(null);
    if (!canManageBilling) {
      setFeedback({
        kind: 'err',
        text: 'Only an organization Owner or Admin can modify subscriptions.',
      });
      return;
    }

    if (onSelectPlan && !getAuthHeaders) {
      onSelectPlan(tierId);
      onClose();
      return;
    }

    if (!getAuthHeaders) {
      setFeedback({
        kind: 'err',
        text: 'Authenticated server connection is required to initiate Razorpay subscription checkout.',
      });
      return;
    }

    setBusyTier(tierId);
    try {
      const headers = await getAuthHeaders();
      const apiCycle = billingCycle === 'annual' ? 'ANNUAL' : 'MONTHLY';
      const apiCurrency = isInr ? 'INR' : 'USD';
      const idempotencyKey = `chk_${tierId}_${apiCycle}_${apiCurrency}_${Math.floor(Date.now() / 5000)}`;

      const resp = await fetch('/api/billing/change-plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          planId: tierId,
          billingCycle: apiCycle,
          currency: apiCurrency,
          idempotencyKey,
        }),
      });
      const data = (await resp.json()) as {
        error?: string;
        action?: 'scheduled_downgrade' | 'checkout_required';
        effectiveAt?: string;
        sandboxSignature?: string;
        checkout?: {
          mode: 'razorpay' | 'sandbox';
          kind?: 'subscription' | 'order';
          keyId?: string;
          subscriptionId?: string;
          orderId: string;
          amountMinor: number;
          prorationCreditMinor?: number;
          subtotalMinor?: number;
          gstRatePercent?: number;
          taxType?: 'CGST_SGST' | 'IGST' | 'NONE';
          taxAmountMinor?: number;
          netAmountMinor?: number;
          currency: string;
          planId: PlanTier;
          billingCycle: 'MONTHLY' | 'ANNUAL';
          tenantName?: string;
          billingEmail?: string;
        };
      };

      if (!resp.ok) {
        throw new Error(data.error || 'Unable to process plan change.');
      }

      if (data.action === 'scheduled_downgrade') {
        setFeedback({
          kind: 'ok',
          text: `Scheduled change to ${PLAN_CATALOG[tierId].name} at period end (${String(
            data.effectiveAt || ''
          ).slice(0, 10)}). Full current features stay active until then.`,
        });
        await loadBillingStatus();
        await onBillingUpdated?.();
        return;
      }

      if (!data.checkout) {
        throw new Error('Checkout payload missing from server.');
      }

      if (data.checkout.mode === 'sandbox') {
        if (!data.sandboxSignature) {
          throw new Error('Sandbox checkout confirmation token unavailable.');
        }
        setPendingSandbox({
          planId: tierId,
          billingCycle: apiCycle,
          currency: apiCurrency,
          subscriptionId: data.checkout.subscriptionId || data.checkout.orderId,
          orderId: data.checkout.orderId,
          amountMinor: data.checkout.amountMinor,
          prorationCreditMinor: data.checkout.prorationCreditMinor || 0,
          subtotalMinor: data.checkout.subtotalMinor ?? data.checkout.amountMinor,
          gstRatePercent: data.checkout.gstRatePercent ?? gstRatePercent,
          taxType: data.checkout.taxType ?? 'IGST',
          taxAmountMinor: data.checkout.taxAmountMinor ?? 0,
          netAmountMinor: data.checkout.netAmountMinor ?? data.checkout.amountMinor,
          sandboxSignature: data.sandboxSignature,
        });
        return;
      }

      const loaded = await loadRazorpayCheckoutScript();
      const rzpCtor = (window as unknown as RazorpayWindow).Razorpay;
      if (!loaded || !rzpCtor) {
        throw new Error('Could not load Razorpay Checkout SDK. Check network/CSP settings.');
      }

      const rzpOptions: Record<string, unknown> = {
        key: data.checkout.keyId,
        name: 'RTOIQ',
        description: `${PLAN_CATALOG[tierId].name} (${apiCycle}) — ${storeName || 'Workspace'}`,
        prefill: {
          email: userEmail || data.checkout.billingEmail || '',
        },
        handler: (response: RazorpaySuccessResponse) => {
          void handleVerifyPayment({
            planId: tierId,
            billingCycle: apiCycle,
            currency: apiCurrency,
            razorpayOrderId: response.razorpay_order_id || '',
            razorpaySubscriptionId:
              response.razorpay_subscription_id || data.checkout?.subscriptionId || '',
            razorpayPaymentId: response.razorpay_payment_id,
            razorpaySignature: response.razorpay_signature,
          }).catch((err) => {
            setFeedback({
              kind: 'err',
              text: err instanceof Error ? err.message : 'Payment verification failed.',
            });
          });
        },
      };

      if (data.checkout.subscriptionId && data.checkout.kind === 'subscription') {
        rzpOptions.subscription_id = data.checkout.subscriptionId;
      } else {
        rzpOptions.amount = data.checkout.netAmountMinor ?? data.checkout.amountMinor;
        rzpOptions.currency = data.checkout.currency;
        rzpOptions.order_id = data.checkout.orderId;
      }

      const rzp = new rzpCtor(rzpOptions);
      rzp.on('payment.failed', (failure) => {
        setFeedback({
          kind: 'err',
          text: failure.error?.description || 'Razorpay payment failed or was canceled.',
        });
      });
      rzp.open();
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Checkout initiation failed.',
      });
    } finally {
      setBusyTier(null);
    }
  };

  const handleConfirmSandboxCheckout = async () => {
    if (!pendingSandbox) return;
    setBusyTier('SANDBOX_VERIFY');
    setFeedback(null);
    try {
      await handleVerifyPayment({
        planId: pendingSandbox.planId,
        billingCycle: pendingSandbox.billingCycle,
        currency: pendingSandbox.currency,
        razorpaySubscriptionId: pendingSandbox.subscriptionId,
        razorpayOrderId: pendingSandbox.orderId,
        razorpayPaymentId: `pay_sandbox_${Date.now().toString(36)}`,
        razorpaySignature: pendingSandbox.sandboxSignature,
      });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Sandbox verification failed.',
      });
    } finally {
      setBusyTier(null);
    }
  };

  const handleDownloadInvoicePdf = async (inv: BillingInvoiceInfo) => {
    if (!getAuthHeaders) return;
    setDownloadingInvId(inv.id);
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch(`/api/billing/invoices/${encodeURIComponent(inv.id)}/pdf`, {
        headers,
      });
      if (!resp.ok) {
        const err = (await resp.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || 'Unable to download PDF.');
      }
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${(inv.invoiceNumber || inv.id).replace(/[^A-Za-z0-9_-]/g, '_')}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'PDF download failed.',
      });
    } finally {
      setDownloadingInvId(null);
    }
  };

  const orderCountForMeter = usage ? Math.max(ordersCount, usage.ordersIngested) : ordersCount;
  const orderPct =
    limits.maxOrders === null
      ? 100
      : Math.min(100, Math.round((orderCountForMeter / limits.maxOrders) * 100));
  const storePct =
    limits.maxStores === null
      ? 100
      : Math.min(100, Math.round((storesCount / limits.maxStores) * 100));
  const teamPct =
    limits.maxTeamMembers === null
      ? 100
      : Math.min(100, Math.round((teamCount / limits.maxTeamMembers) * 100));

  const graceDisplay = entitlements?.gracePeriodEndsAt || subscription?.gracePeriodEndsAt || subscription?.graceUntil;
  const isCancelScheduled = entitlements?.cancelAtPeriodEnd || subscription?.cancelAtPeriodEnd;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Workspace Plans and Billing"
    >
      <div className="w-full max-w-6xl max-h-[92vh] overflow-y-auto rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] text-black dark:text-white shadow-2xl">
        {/* Header */}
        <div className="px-6 py-4 border-b border-neutral-200 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold tracking-tight font-display">
              Subscription Plans &amp; Metered Quotas: Free, Pro, Business, Enterprise
            </h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
              Verified on <span className="font-mono">rtoiq.com</span> · Current plan:{' '}
              <strong className="text-black dark:text-white">
                {PLAN_CATALOG[authoritativePlan].name}
              </strong>
              {entitlements?.status || subscription?.status
                ? ` (${entitlements?.status || subscription?.status})`
                : ''}
              {typeof entitlements?.daysLeft === 'number' && authoritativePlan !== 'FREE'
                ? ` · ${entitlements.daysLeft}d left`
                : ''}
              {graceDisplay ? ` · Grace until ${graceDisplay.slice(0, 10)}` : ''}
            </p>
          </div>

          <div className="flex items-center gap-3">
            {isCancelScheduled && authoritativePlan !== 'FREE' && canManageBilling && (
              <button
                type="button"
                onClick={handleResumeSubscription}
                disabled={busyTier === 'RESUME'}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-400 dark:border-emerald-700 text-xs font-medium text-[#16A34A] dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 cursor-pointer disabled:opacity-50"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{busyTier === 'RESUME' ? 'Resuming…' : 'Resume Renewal'}</span>
              </button>
            )}

            <div className="flex items-center border border-neutral-200 dark:border-neutral-800 bg-neutral-100 dark:bg-neutral-900 p-0.5 rounded-lg text-xs">
              <button
                type="button"
                onClick={() => setBillingCycle('monthly')}
                className={`px-2.5 py-1 font-medium rounded-md cursor-pointer whitespace-nowrap ${
                  billingCycle === 'monthly'
                    ? 'bg-black text-white dark:bg-white dark:text-black'
                    : 'text-neutral-500 dark:text-neutral-400'
                }`}
              >
                Monthly
              </button>
              <button
                type="button"
                onClick={() => setBillingCycle('annual')}
                className={`px-2.5 py-1 font-medium rounded-md cursor-pointer whitespace-nowrap ${
                  billingCycle === 'annual'
                    ? 'bg-black text-white dark:bg-white dark:text-black'
                    : 'text-neutral-500 dark:text-neutral-400'
                }`}
              >
                Annual (Save 20%)
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close plan modal"
              className="p-1.5 rounded-lg text-neutral-500 hover:text-black dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-6 space-y-5">
          {blockedReason && (
            <div className="p-3.5 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 flex items-start gap-2.5 text-xs">
              <Lock className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold text-amber-950 dark:text-amber-200">
                  {blockedFeature
                    ? `${FEATURE_LABELS[blockedFeature]} (${PLAN_CATALOG[requiredTier].name} Required)`
                    : `${PLAN_CATALOG[authoritativePlan].name} Plan Limit Reached`}
                </div>
                <p className="text-amber-900 dark:text-amber-300 mt-0.5">{blockedReason}</p>
              </div>
            </div>
          )}

          {feedback && (
            <div
              className={`px-4 py-2.5 rounded-lg border text-xs ${
                feedback.kind === 'ok'
                  ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30 text-[#16A34A] dark:text-emerald-300'
                  : 'border-red-200 dark:border-red-900 bg-red-50/70 dark:bg-red-950/30 text-[#EF4444] dark:text-red-300'
              }`}
            >
              {feedback.text}
            </div>
          )}

          {pendingSandbox && (
            <div className="p-4 rounded-xl border border-blue-300 dark:border-blue-800 bg-blue-50/60 dark:bg-blue-950/30 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="space-y-0.5">
                <div className="font-semibold text-blue-950 dark:text-blue-200 flex items-center gap-1.5">
                  <CreditCard className="w-4 h-4" />
                  <span>
                    Non-Production Sandbox Subscription: {PLAN_CATALOG[pendingSandbox.planId].name} (
                    {pendingSandbox.billingCycle})
                  </span>
                </div>
                <p className="text-blue-900 dark:text-blue-300 font-mono">
                  Sub {pendingSandbox.subscriptionId} · Subtotal{' '}
                  {(pendingSandbox.subtotalMinor / 100).toLocaleString()} {pendingSandbox.currency}{' '}
                  + {pendingSandbox.taxType === 'CGST_SGST' ? 'CGST+SGST' : 'IGST'} (
                  {pendingSandbox.gstRatePercent}%){' '}
                  {(pendingSandbox.taxAmountMinor / 100).toLocaleString()}{' '}
                  {pendingSandbox.currency} ={' '}
                  {(pendingSandbox.netAmountMinor / 100).toLocaleString()} {pendingSandbox.currency}
                  {pendingSandbox.prorationCreditMinor > 0
                    ? ` (incl. ${(pendingSandbox.prorationCreditMinor / 100).toLocaleString()} proration credit)`
                    : ''}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPendingSandbox(null)}
                  className="px-3 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 text-black dark:text-white cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busyTier === 'SANDBOX_VERIFY'}
                  onClick={handleConfirmSandboxCheckout}
                  className="px-3.5 py-1.5 rounded-lg bg-black text-white dark:bg-white dark:text-black font-semibold cursor-pointer disabled:opacity-50"
                >
                  {busyTier === 'SANDBOX_VERIFY' ? 'Verifying…' : 'Confirm Test Subscription'}
                </button>
              </div>
            </div>
          )}

          {/* Live Usage Meters */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="p-3.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-900/40 space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-neutral-500 dark:text-neutral-400">
                  Orders ({usage?.periodMonth || usage?.periodYm || 'Current Month'})
                </span>
                <span className="font-mono font-semibold tabular-nums">
                  {orderCountForMeter.toLocaleString()} / {formatPlanLimit(limits.maxOrders)}
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-neutral-200 dark:bg-neutral-800 overflow-hidden">
                <div
                  className={`h-full ${
                    limits.maxOrders !== null && orderPct >= 90
                      ? 'bg-[#EF4444]'
                      : 'bg-[#16A34A] dark:bg-emerald-500'
                  }`}
                  style={{ width: `${orderPct}%` }}
                />
              </div>
            </div>

            <div className="p-3.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-900/40 space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-neutral-500 dark:text-neutral-400">Store Workspaces</span>
                <span className="font-mono font-semibold tabular-nums">
                  {storesCount} / {formatPlanLimit(limits.maxStores)}
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-neutral-200 dark:bg-neutral-800 overflow-hidden">
                <div
                  className={`h-full ${
                    limits.maxStores !== null && storePct >= 100
                      ? 'bg-amber-500'
                      : 'bg-[#16A34A] dark:bg-emerald-500'
                  }`}
                  style={{ width: `${storePct}%` }}
                />
              </div>
            </div>

            <div className="p-3.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-900/40 space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-neutral-500 dark:text-neutral-400">Team Seats</span>
                <span className="font-mono font-semibold tabular-nums">
                  {teamCount} / {formatPlanLimit(limits.maxTeamMembers)}
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-neutral-200 dark:bg-neutral-800 overflow-hidden">
                <div
                  className={`h-full ${
                    limits.maxTeamMembers !== null && teamPct >= 100
                      ? 'bg-amber-500'
                      : 'bg-[#16A34A] dark:bg-emerald-500'
                  }`}
                  style={{ width: `${teamPct}%` }}
                />
              </div>
            </div>
          </div>

          {usage && (
            <div className="flex flex-wrap items-center gap-4 text-[11px] font-mono text-neutral-500 dark:text-neutral-400 px-1">
              <span>
                Webhooks: {usage.webhooksProcessed.toLocaleString()} /{' '}
                {formatPlanLimit(limits.maxWebhooksPerMonth)}
              </span>
              <span>
                Checkout Checks: {usage.riskChecksExecuted.toLocaleString()} /{' '}
                {formatPlanLimit(limits.maxRiskChecksPerMonth)}
              </span>
              <span>
                Alert Emails: {usage.emailsSent.toLocaleString()} /{' '}
                {formatPlanLimit(limits.maxEmailsPerMonth)}
              </span>
              <span>Backups Created: {usage.backupsCreated.toLocaleString()}</span>
            </div>
          )}

          {/* 4-Column Pricing Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
            {PLAN_ORDER.map((tierId) => {
              const cfg = PLAN_CATALOG[tierId];
              const isCurrent = authoritativePlan === tierId;
              const isHighlighted = Boolean(blockedReason && requiredTier === tierId);
              const priceText = formatTierPrice(tierId);

              return (
                <div
                  key={tierId}
                  className={`rounded-xl border p-4 flex flex-col justify-between space-y-4 ${
                    isCurrent
                      ? 'border-[#16A34A] dark:border-emerald-500 bg-emerald-50/20 dark:bg-emerald-950/10'
                      : isHighlighted
                      ? 'border-amber-500 dark:border-amber-400 bg-amber-50/20 dark:bg-amber-950/10'
                      : tierId === 'PRO'
                      ? 'border-neutral-400 dark:border-neutral-600'
                      : 'border-neutral-200 dark:border-neutral-800'
                  }`}
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-sm font-semibold">
                        {tierId === 'PRO' && (
                          <Check className="w-4 h-4 text-[#16A34A] dark:text-emerald-400" />
                        )}
                        {tierId === 'BUSINESS' && (
                          <ShieldCheck className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                        )}
                        {tierId === 'ENTERPRISE' && (
                          <Zap className="w-4 h-4 text-amber-500 dark:text-amber-400" />
                        )}
                        <span>{cfg.name}</span>
                      </span>
                      {isCurrent ? (
                        <span className="text-[11px] font-mono font-semibold text-[#16A34A] dark:text-emerald-400">
                          Current Plan
                        </span>
                      ) : cfg.badge ? (
                        <span className="text-[11px] font-mono font-semibold text-neutral-600 dark:text-neutral-300">
                          {cfg.badge}
                        </span>
                      ) : null}
                    </div>

                    <div className="flex items-baseline gap-1.5">
                      <span className="text-2xl font-bold font-mono tabular-nums">{priceText}</span>
                      <span className="text-xs text-neutral-500 dark:text-neutral-400">
                        / month {tierId !== 'FREE' && billingCycle === 'annual' ? '(billed yearly)' : ''}
                      </span>
                    </div>

                    <p className="text-xs text-neutral-500 dark:text-neutral-400">{cfg.tagline}</p>

                    <div className="grid grid-cols-3 gap-1.5 pt-2 border-t border-neutral-200 dark:border-neutral-800 text-[11px] font-mono">
                      <div className="rounded bg-neutral-100/80 dark:bg-neutral-900 px-2 py-1.5 min-w-0">
                        <div className="text-neutral-500 dark:text-neutral-400 text-[10px]">
                          Orders
                        </div>
                        <div className="font-semibold tabular-nums truncate">
                          {formatPlanLimit(cfg.limits.maxOrders, true)}
                        </div>
                      </div>
                      <div className="rounded bg-neutral-100/80 dark:bg-neutral-900 px-2 py-1.5 min-w-0">
                        <div className="text-neutral-500 dark:text-neutral-400 text-[10px]">
                          Stores
                        </div>
                        <div className="font-semibold tabular-nums truncate">
                          {formatPlanLimit(cfg.limits.maxStores)}
                        </div>
                      </div>
                      <div className="rounded bg-neutral-100/80 dark:bg-neutral-900 px-2 py-1.5 min-w-0">
                        <div className="text-neutral-500 dark:text-neutral-400 text-[10px]">
                          Seats
                        </div>
                        <div className="font-semibold tabular-nums truncate">
                          {formatPlanLimit(cfg.limits.maxTeamMembers)}
                        </div>
                      </div>
                    </div>

                    <ul className="space-y-2 pt-2 border-t border-neutral-200 dark:border-neutral-800 text-xs">
                      {cfg.highlights.map((item) => (
                        <li key={item} className="flex items-start gap-2">
                          <Check
                            className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                              tierId === 'FREE'
                                ? 'text-neutral-500'
                                : tierId === 'PRO'
                                ? 'text-[#16A34A] dark:text-emerald-400'
                                : tierId === 'BUSINESS'
                                ? 'text-blue-600 dark:text-blue-400'
                                : 'text-amber-500 dark:text-amber-400'
                            }`}
                          />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <button
                    type="button"
                    disabled={isCurrent || Boolean(busyTier) || !canManageBilling}
                    onClick={() => handleStartUpgrade(tierId)}
                    className={`w-full py-2 px-3 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap disabled:opacity-50 ${
                      tierId === 'FREE'
                        ? 'border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                        : 'bg-black text-white hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-neutral-200'
                    }`}
                  >
                    {busyTier === tierId
                      ? 'Initiating Checkout…'
                      : isCurrent
                      ? `Active on ${cfg.name}`
                      : tierId === 'FREE'
                      ? 'Cancel at Period End'
                      : `Subscribe to ${cfg.name} (${priceText}/mo)`}
                  </button>
                </div>
              );
            })}
          </div>

          {/* Proration & Billing Policy Disclosure */}
          <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-900/40 px-4 py-3 text-[11px] text-neutral-600 dark:text-neutral-400">
            <strong className="text-black dark:text-white">Billing, GST &amp; Proration Policy:</strong>{' '}
            All plan prices shown above are GST-exclusive; {gstRatePercent}% GST (CGST + SGST for intra-state or IGST for inter-state supplies based on your organization billing profile) is added at checkout. Upgrades apply immediately with a pro-rata credit calculated from unused days in your active cycle. Downgrades and cancellations take effect at the end of your current billing period; failed renewals enter a 7-day grace window before moving to Free.
          </div>

          {/* Invoices */}
          {invoices.length > 0 && (
            <div className="border border-neutral-200 dark:border-neutral-800 rounded-xl overflow-hidden">
              <div className="px-4 py-2.5 bg-neutral-50 dark:bg-neutral-900/60 border-b border-neutral-200 dark:border-neutral-800 text-xs font-semibold">
                GST Tax Invoices &amp; Credit Notes ({invoices.length})
              </div>
              <div className="divide-y divide-neutral-200 dark:divide-neutral-800 max-h-48 overflow-y-auto text-xs">
                {invoices.map((inv) => (
                  <div key={inv.id} className="px-4 py-2 flex items-center justify-between gap-2">
                    <span className="font-mono">
                      {inv.invoiceNumber ? `${inv.invoiceNumber} · ` : ''}
                      {inv.documentType === 'CREDIT_NOTE' ? 'Credit Note · ' : ''}
                      {inv.planId} ({inv.billingCycle}) · {(inv.issuedAt || inv.createdAt || '').slice(0, 10)}
                    </span>
                    <div className="flex items-center gap-3">
                      <span className="font-mono font-semibold tabular-nums">
                        {(inv.amountMinor / 100).toLocaleString()} {inv.currency}
                        {typeof inv.taxAmountMinor === 'number' && inv.taxAmountMinor > 0
                          ? ` (incl. ${(inv.taxAmountMinor / 100).toLocaleString()} GST)`
                          : ''}{' '}
                        · {inv.status}
                      </span>
                      {getAuthHeaders && (
                        <button
                          type="button"
                          disabled={downloadingInvId === inv.id}
                          onClick={() => handleDownloadInvoicePdf(inv)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-[11px] font-medium cursor-pointer disabled:opacity-50"
                        >
                          <Download className="w-3 h-3" />
                          <span>{downloadingInvId === inv.id ? '…' : 'PDF'}</span>
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
