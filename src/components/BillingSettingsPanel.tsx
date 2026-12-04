import React, { useCallback, useEffect, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  Download,
  FileText,
  Receipt,
  RotateCcw,
  Save,
} from 'lucide-react';
import { formatPlanLimit, PLAN_CATALOG, PlanLimits, PlanTier } from '../utils/plans';

interface BillingStateOption {
  code: string;
  name: string;
}

interface BillingProfileData {
  legalName: string;
  billingEmail: string;
  billingAddress: string;
  billingStateCode: string;
  billingStateName: string;
  gstin: string;
  pan: string;
}

interface TaxConfigInfo {
  gstRatePercent: number;
  sellerStateCode: string;
  sacCode: string;
  invoicePrefix: string;
}

interface BillingInvoiceItem {
  id: string;
  documentType?: 'INVOICE' | 'CREDIT_NOTE';
  invoiceNumber: string;
  financialYear?: string;
  planId: PlanTier;
  billingCycle: 'MONTHLY' | 'ANNUAL';
  subtotalMinor?: number;
  taxRatePercent?: number;
  taxType?: 'CGST_SGST' | 'IGST' | 'NONE';
  cgstMinor?: number;
  sgstMinor?: number;
  igstMinor?: number;
  taxAmountMinor?: number;
  amountMinor: number;
  currency: string;
  status: string;
  issuedAt?: string;
  createdAt?: string;
}

interface BillingSubscriptionInfo {
  planId: PlanTier;
  billingCycle: 'MONTHLY' | 'ANNUAL';
  status: string;
  currentPeriodEnd: string;
  gracePeriodEndsAt: string | null;
  cancelAtPeriodEnd: boolean;
}

interface BillingEntitlementsInfo {
  planId: PlanTier;
  status: string;
  daysLeft: number;
  isGracePeriod: boolean;
  cancelAtPeriodEnd: boolean;
  currentPeriodEnd: string;
}

interface BillingSettingsPanelProps {
  planTier: PlanTier;
  planLimits: PlanLimits;
  ordersCount: number;
  storesCount: number;
  teamSeatsCount: number;
  canManageBilling: boolean;
  storeName: string;
  defaultBillingEmail?: string;
  getAuthHeaders?: () => Promise<Record<string, string>>;
  onOpenPlanModal: () => void;
  onBillingUpdated?: () => Promise<void> | void;
}

function formatMoneyMinor(minor: number, currency: string): string {
  const major = (Number(minor || 0) / 100).toFixed(2);
  if (currency.toUpperCase() === 'USD') {
    return `$${Number(major).toLocaleString('en-US', { minimumFractionDigits: 2 })}`;
  }
  return `₹${Number(major).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;
}

interface TrialInfo {
  trialsEnabled: boolean;
  trialDays: number;
  used: boolean;
  active: boolean;
  endsAt: string | null;
  daysLeft: number;
  eligible: boolean;
  needsOrganisationIdentity: boolean;
}

export const BillingSettingsPanel: React.FC<BillingSettingsPanelProps> = ({
  planTier,
  planLimits,
  ordersCount,
  storesCount,
  teamSeatsCount,
  canManageBilling,
  storeName,
  defaultBillingEmail,
  getAuthHeaders,
  onOpenPlanModal,
  onBillingUpdated,
}) => {
  const [loading, setLoading] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [resuming, setResuming] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [trial, setTrial] = useState<TrialInfo | null>(null);
  const [startingTrial, setStartingTrial] = useState(false);

  const [subscription, setSubscription] = useState<BillingSubscriptionInfo | null>(null);
  const [entitlements, setEntitlements] = useState<BillingEntitlementsInfo | null>(null);
  const [invoices, setInvoices] = useState<BillingInvoiceItem[]>([]);
  const [states, setStates] = useState<BillingStateOption[]>([]);
  const [taxConfig, setTaxConfig] = useState<TaxConfigInfo>({
    gstRatePercent: 18,
    sellerStateCode: '',
    sacCode: '998314',
    invoicePrefix: 'RTOIQ',
  });

  const [form, setForm] = useState<BillingProfileData>({
    legalName: storeName || '',
    billingEmail: defaultBillingEmail || '',
    billingAddress: '',
    billingStateCode: '',
    billingStateName: '',
    gstin: '',
    pan: '',
  });

  const loadBillingData = useCallback(async () => {
    if (!getAuthHeaders) return;
    setLoading(true);
    try {
      const headers = await getAuthHeaders();
      const [statusRes, profileRes] = await Promise.all([
        fetch('/api/billing/status', { headers }),
        fetch('/api/billing/profile', { headers }),
      ]);
      if (statusRes.ok) {
        const s = (await statusRes.json()) as {
          subscription?: BillingSubscriptionInfo;
          entitlements?: BillingEntitlementsInfo;
          invoices?: BillingInvoiceItem[];
          taxConfig?: TaxConfigInfo;
        };
        if (s.subscription) setSubscription(s.subscription);
        if (s.entitlements) setEntitlements(s.entitlements);
        if (Array.isArray(s.invoices)) setInvoices(s.invoices);
        if (s.taxConfig) setTaxConfig(s.taxConfig);
      }
      try {
        const trialRes = await fetch('/api/billing/trial', { headers });
        if (trialRes.ok) setTrial((await trialRes.json()) as TrialInfo);
      } catch {
        // Trial card stays hidden if the endpoint is unreachable.
      }
      if (profileRes.ok) {
        const p = (await profileRes.json()) as {
          profile?: BillingProfileData;
          states?: BillingStateOption[];
          taxConfig?: TaxConfigInfo;
        };
        if (p.profile) {
          setForm({
            legalName: p.profile.legalName || storeName || '',
            billingEmail: p.profile.billingEmail || defaultBillingEmail || '',
            billingAddress: p.profile.billingAddress || '',
            billingStateCode: p.profile.billingStateCode || '',
            billingStateName: p.profile.billingStateName || '',
            gstin: p.profile.gstin || '',
            pan: p.profile.pan || '',
          });
        }
        if (Array.isArray(p.states)) setStates(p.states);
        if (p.taxConfig) setTaxConfig(p.taxConfig);
      }
    } catch {
      // Static demo fallback ignores offline API errors cleanly
    } finally {
      setLoading(false);
    }
  }, [defaultBillingEmail, getAuthHeaders, storeName]);

  useEffect(() => {
    void loadBillingData();
  }, [loadBillingData]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!getAuthHeaders) return;
    setSavingProfile(true);
    setFeedback(null);
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch('/api/billing/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          legalName: form.legalName.trim(),
          billingEmail: form.billingEmail.trim(),
          billingAddress: form.billingAddress.trim(),
          billingStateCode: form.billingStateCode.trim(),
          gstin: form.gstin.trim().toUpperCase(),
          pan: form.pan.trim().toUpperCase(),
        }),
      });
      const data = (await resp.json()) as { error?: string; profile?: BillingProfileData };
      if (!resp.ok) {
        throw new Error(data.error || 'Failed to save GST billing profile.');
      }
      if (data.profile) setForm(data.profile);
      setFeedback({
        kind: 'ok',
        text: 'GST billing profile saved. Future invoices and checkout taxes will reflect these details.',
      });
      await onBillingUpdated?.();
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to update billing profile.',
      });
    } finally {
      setSavingProfile(false);
    }
  };

  const handleDownloadPdf = async (inv: BillingInvoiceItem) => {
    if (!getAuthHeaders) return;
    setDownloadingId(inv.id);
    setFeedback(null);
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch(`/api/billing/invoices/${encodeURIComponent(inv.id)}/pdf`, {
        headers,
      });
      if (!resp.ok) {
        const errData = (await resp.json().catch(() => ({}))) as { error?: string };
        throw new Error(errData.error || 'Unable to download invoice PDF.');
      }
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${inv.invoiceNumber.replace(/[^A-Za-z0-9_-]/g, '_')}.pdf`;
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
      setDownloadingId(null);
    }
  };

  const handleResume = async () => {
    if (!getAuthHeaders) return;
    setResuming(true);
    setFeedback(null);
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch('/api/billing/resume', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
      });
      const data = (await resp.json()) as { error?: string };
      if (!resp.ok) throw new Error(data.error || 'Unable to resume renewal.');
      setFeedback({ kind: 'ok', text: 'Subscription auto-renewal resumed.' });
      await loadBillingData();
      await onBillingUpdated?.();
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Unable to resume renewal.',
      });
    } finally {
      setResuming(false);
    }
  };

  const handleStartTrial = async () => {
    if (!getAuthHeaders) return;
    setStartingTrial(true);
    setFeedback(null);
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch('/api/billing/trial/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: '{}',
      });
      const data = (await resp.json()) as { error?: string };
      if (!resp.ok) throw new Error(data.error || 'Unable to start the free trial.');
      setFeedback({
        kind: 'ok',
        text: 'Your 14-day free trial has started. No card is needed and nothing is charged automatically.',
      });
      await loadBillingData();
      await onBillingUpdated?.();
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Unable to start the free trial.',
      });
    } finally {
      setStartingTrial(false);
    }
  };

  const activePlan = entitlements?.planId || planTier;
  const activeStatus = entitlements?.status || subscription?.status || 'ACTIVE';
  const isIntraState =
    Boolean(taxConfig.sellerStateCode && form.billingStateCode) &&
    taxConfig.sellerStateCode === form.billingStateCode;
  const halfRate = (taxConfig.gstRatePercent / 2).toFixed(2).replace(/\.00$/, '');

  return (
    <section className="border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] rounded-xl overflow-hidden">
      {/* Header Summary */}
      <div className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-neutral-200 dark:border-neutral-800">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-sm font-semibold text-black dark:text-white">
            <Receipt className="w-4 h-4 text-[#16A34A] dark:text-emerald-400" />
            <span>
              Plan, GST Invoicing &amp; Billing ({PLAN_CATALOG[activePlan].name} · {activeStatus})
            </span>
          </div>
          <p className="text-xs text-neutral-500 dark:text-neutral-400 font-mono tabular-nums">
            Orders: {ordersCount.toLocaleString()} / {formatPlanLimit(planLimits.maxOrders)}
            {' · '}Stores: {storesCount} / {formatPlanLimit(planLimits.maxStores)}
            {' · '}Seats: {teamSeatsCount} / {formatPlanLimit(planLimits.maxTeamMembers)}
            {entitlements && activePlan !== 'FREE' ? ` · ${entitlements.daysLeft}d left` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {entitlements?.cancelAtPeriodEnd && activePlan !== 'FREE' && canManageBilling && (
            <button
              type="button"
              onClick={handleResume}
              disabled={resuming}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-emerald-300 dark:border-emerald-700 text-[#16A34A] dark:text-emerald-300 rounded-lg cursor-pointer disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{resuming ? 'Resuming…' : 'Resume Renewal'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onOpenPlanModal}
            className="px-3.5 py-2 text-xs font-medium bg-black text-white hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-neutral-200 rounded-lg cursor-pointer whitespace-nowrap"
          >
            Manage Plans &amp; Upgrade
          </button>
        </div>
      </div>

      {trial?.trialsEnabled && (trial.active || trial.eligible || trial.needsOrganisationIdentity || trial.used) && (
        <div className="mx-5 mt-4 px-3.5 py-3 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/40 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <p className="font-semibold text-black dark:text-white">
              {trial.active
                ? `Free trial: ${trial.daysLeft} day${trial.daysLeft === 1 ? '' : 's'} left`
                : trial.used
                ? 'Your free trial has ended'
                : `Try Pro free for ${trial.trialDays} days`}
            </p>
            <p className="text-neutral-500 dark:text-neutral-400">
              {trial.active
                ? `Ends ${String(trial.endsAt || '').slice(0, 10)} (UTC). No card on file and no automatic payment. Upgrade any time to keep Pro features.`
                : trial.used
                ? 'You are on the Free plan. Your data is kept. Upgrade any time to restore Pro limits.'
                : trial.needsOrganisationIdentity
                ? 'No card needed. To start, connect your Shopify or WooCommerce store and run one successful sync. This proves the store is yours and prevents repeat trials.'
                : 'No card needed and nothing is charged automatically. When it ends you move to the Free plan and keep your data.'}
            </p>
          </div>
          {trial.eligible && canManageBilling && (
            <button
              type="button"
              onClick={handleStartTrial}
              disabled={startingTrial}
              className="px-3.5 py-2 text-xs font-medium bg-[#16A34A] text-white hover:bg-[#15803D] rounded-lg cursor-pointer whitespace-nowrap disabled:opacity-50"
            >
              {startingTrial ? 'Starting…' : `Start ${trial.trialDays}-day free trial`}
            </button>
          )}
        </div>
      )}

      {feedback && (
        <div
          className={`mx-5 mt-4 px-3.5 py-2.5 rounded-lg border text-xs flex items-center gap-2 ${
            feedback.kind === 'ok'
              ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30 text-[#16A34A] dark:text-emerald-300'
              : 'border-red-200 dark:border-red-900 bg-red-50/70 dark:bg-red-950/30 text-[#EF4444] dark:text-red-300'
          }`}
        >
          {feedback.kind === 'ok' && <CheckCircle2 className="w-4 h-4 shrink-0" />}
          <span>{feedback.text}</span>
        </div>
      )}

      {getAuthHeaders && (
        <div className="p-5 grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* GST Billing Profile Form */}
          <form onSubmit={handleSaveProfile} className="lg:col-span-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-neutral-600 dark:text-neutral-300">
                <Building2 className="w-3.5 h-3.5" />
                <span>GST Billing Profile</span>
              </div>
              <span className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
                SAC {taxConfig.sacCode} · {taxConfig.gstRatePercent}% GST
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block sm:col-span-2 text-xs">
                <span className="block text-neutral-600 dark:text-neutral-400 mb-1">
                  Legal Entity Name
                </span>
                <input
                  type="text"
                  required
                  disabled={!canManageBilling || loading}
                  value={form.legalName}
                  onChange={(e) => setForm((f) => ({ ...f, legalName: e.target.value }))}
                  placeholder="Acme Commerce Pvt Ltd"
                  className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 text-xs text-black dark:text-white disabled:opacity-60"
                />
              </label>

              <label className="block sm:col-span-2 text-xs">
                <span className="block text-neutral-600 dark:text-neutral-400 mb-1">
                  Billing Email (receives PDF tax invoices)
                </span>
                <input
                  type="email"
                  required
                  disabled={!canManageBilling || loading}
                  value={form.billingEmail}
                  onChange={(e) => setForm((f) => ({ ...f, billingEmail: e.target.value }))}
                  placeholder="accounts@yourbrand.in"
                  className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 text-xs text-black dark:text-white disabled:opacity-60"
                />
              </label>

              <label className="block sm:col-span-2 text-xs">
                <span className="block text-neutral-600 dark:text-neutral-400 mb-1">
                  Registered Billing Address
                </span>
                <textarea
                  rows={2}
                  required
                  disabled={!canManageBilling || loading}
                  value={form.billingAddress}
                  onChange={(e) => setForm((f) => ({ ...f, billingAddress: e.target.value }))}
                  placeholder="Street, City, State, PIN Code"
                  className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 text-xs text-black dark:text-white disabled:opacity-60"
                />
              </label>

              <label className="block text-xs">
                <span className="block text-neutral-600 dark:text-neutral-400 mb-1">
                  Billing State (Place of Supply)
                </span>
                <select
                  required
                  disabled={!canManageBilling || loading}
                  value={form.billingStateCode}
                  onChange={(e) => {
                    const code = e.target.value;
                    const found = states.find((s) => s.code === code);
                    setForm((f) => ({
                      ...f,
                      billingStateCode: code,
                      billingStateName: found?.name || '',
                    }));
                  }}
                  className="w-full px-2.5 py-2 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 text-xs text-black dark:text-white disabled:opacity-60"
                >
                  <option value="">Select state…</option>
                  {states.map((s) => (
                    <option key={s.code} value={s.code}>
                      {s.code} — {s.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block text-xs">
                <span className="block text-neutral-600 dark:text-neutral-400 mb-1">
                  GSTIN (optional)
                </span>
                <input
                  type="text"
                  maxLength={15}
                  disabled={!canManageBilling || loading}
                  value={form.gstin}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, gstin: e.target.value.toUpperCase() }))
                  }
                  placeholder="15-char GSTIN"
                  className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 font-mono text-xs uppercase text-black dark:text-white disabled:opacity-60"
                />
              </label>

              <label className="block sm:col-span-2 text-xs">
                <span className="block text-neutral-600 dark:text-neutral-400 mb-1">
                  PAN (optional)
                </span>
                <input
                  type="text"
                  maxLength={10}
                  disabled={!canManageBilling || loading}
                  value={form.pan}
                  onChange={(e) => setForm((f) => ({ ...f, pan: e.target.value.toUpperCase() }))}
                  placeholder="10-char PAN"
                  className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 font-mono text-xs uppercase text-black dark:text-white disabled:opacity-60"
                />
              </label>
            </div>

            <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-900/40 px-3 py-2 text-[11px] text-neutral-600 dark:text-neutral-400">
              {form.billingStateCode ? (
                <span>
                  Tax treatment:{' '}
                  <strong className="text-black dark:text-white">
                    {isIntraState
                      ? `Intra-state (CGST ${halfRate}% + SGST ${halfRate}%)`
                      : `Inter-state (IGST ${taxConfig.gstRatePercent}%)`}
                  </strong>
                  . Plan prices are GST-exclusive.
                </span>
              ) : (
                <span>
                  Set your billing state to apply Intra-state (CGST + SGST) vs Inter-state (IGST{' '}
                  {taxConfig.gstRatePercent}%) correctly on tax invoices.
                </span>
              )}
            </div>

            {canManageBilling && (
              <button
                type="submit"
                disabled={savingProfile}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-black text-white hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-neutral-200 rounded-lg cursor-pointer disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{savingProfile ? 'Saving Profile…' : 'Save Billing Profile'}</span>
              </button>
            )}
          </form>

          {/* Invoices & Credit Notes Table */}
          <div className="lg:col-span-7 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-neutral-600 dark:text-neutral-300">
                <FileText className="w-3.5 h-3.5" />
                <span>GST Tax Invoices &amp; Credit Notes ({invoices.length})</span>
              </div>
              <span className="text-[11px] text-neutral-500 dark:text-neutral-400">
                Sequential per FY (Apr–Mar)
              </span>
            </div>

            {invoices.length === 0 ? (
              <div className="border border-dashed border-neutral-200 dark:border-neutral-800 rounded-xl p-6 text-center text-xs text-neutral-500 dark:text-neutral-400">
                No invoices generated yet. Invoices and credit notes appear automatically when a
                paid plan is activated or renewed.
              </div>
            ) : (
              <div className="border border-neutral-200 dark:border-neutral-800 rounded-xl overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-neutral-50 dark:bg-neutral-900/60 border-b border-neutral-200 dark:border-neutral-800 text-[11px] uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                    <tr>
                      <th className="px-3 py-2.5 font-semibold">Document</th>
                      <th className="px-3 py-2.5 font-semibold">Date</th>
                      <th className="px-3 py-2.5 font-semibold text-right">Subtotal</th>
                      <th className="px-3 py-2.5 font-semibold text-right">GST</th>
                      <th className="px-3 py-2.5 font-semibold text-right">Total</th>
                      <th className="px-3 py-2.5 font-semibold">Status</th>
                      <th className="px-3 py-2.5 font-semibold text-right">PDF</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                    {invoices.map((inv) => {
                      const isCn = inv.documentType === 'CREDIT_NOTE';
                      const taxLabel =
                        inv.taxType === 'CGST_SGST'
                          ? 'CGST+SGST'
                          : inv.taxType === 'IGST'
                          ? 'IGST'
                          : '0%';
                      const subtotal = inv.subtotalMinor ?? inv.amountMinor;
                      const taxAmt = inv.taxAmountMinor ?? 0;

                      return (
                        <tr
                          key={inv.id}
                          className="hover:bg-neutral-50/70 dark:hover:bg-neutral-900/40"
                        >
                          <td className="px-3 py-2.5 font-mono whitespace-nowrap">
                            <div className="font-semibold text-black dark:text-white">
                              {inv.invoiceNumber}
                            </div>
                            <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                              {isCn ? 'Credit Note' : 'Tax Invoice'} · {inv.planId} (
                              {inv.billingCycle})
                            </div>
                          </td>
                          <td className="px-3 py-2.5 font-mono tabular-nums whitespace-nowrap text-neutral-600 dark:text-neutral-400">
                            {(inv.issuedAt || inv.createdAt || '').slice(0, 10)}
                          </td>
                          <td className="px-3 py-2.5 font-mono tabular-nums text-right whitespace-nowrap">
                            {formatMoneyMinor(subtotal, inv.currency)}
                          </td>
                          <td className="px-3 py-2.5 font-mono tabular-nums text-right whitespace-nowrap text-neutral-600 dark:text-neutral-300">
                            <div>{formatMoneyMinor(taxAmt, inv.currency)}</div>
                            <div className="text-[10px] text-neutral-500">{taxLabel}</div>
                          </td>
                          <td className="px-3 py-2.5 font-mono font-semibold tabular-nums text-right whitespace-nowrap">
                            {formatMoneyMinor(inv.amountMinor, inv.currency)}
                          </td>
                          <td className="px-3 py-2.5 font-mono text-[11px] whitespace-nowrap">
                            {inv.status}
                          </td>
                          <td className="px-3 py-2.5 text-right whitespace-nowrap">
                            <button
                              type="button"
                              disabled={downloadingId === inv.id}
                              onClick={() => handleDownloadPdf(inv)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-[11px] font-medium cursor-pointer disabled:opacity-50"
                            >
                              <Download className="w-3 h-3" />
                              <span>{downloadingId === inv.id ? 'Fetching…' : 'PDF'}</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
