import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  KeyRound,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  Terminal,
  Trash2,
  Truck,
  Webhook,
  X,
} from 'lucide-react';
import { NormalizedOrder } from '../utils/riskEngine';

export type ConnectorId = 'shopify' | 'woocommerce' | 'shiprocket' | 'delhivery';

export interface IntegrationEventItem {
  eventId: string;
  source: ConnectorId;
  topic: string;
  receivedAt: string;
  verified: boolean;
  signatureNote: string;
  ordersProcessed: number;
  summary: string;
  status?: 'RECEIVED' | 'PROCESSED' | 'FAILED' | 'RETRYING' | 'DEAD_LETTER';
  retryCount?: number;
  lastError?: string;
  nextRetryAt?: string | null;
  deadLetteredAt?: string | null;
  orders: NormalizedOrder[];
}

export interface IntegrationStatusResponse {
  tenantSlug?: string;
  connectors: {
    shopify: {
      apiConfigured: boolean;
      webhookSecretConfigured: boolean;
      storeHost: string;
      credentialsMask?: string;
      webhookSecretMask?: string;
      webhookPath: string;
      syncPath: string;
    };
    woocommerce: {
      apiConfigured: boolean;
      webhookSecretConfigured: boolean;
      storeHost: string;
      credentialsMask?: string;
      webhookSecretMask?: string;
      webhookPath: string;
      syncPath: string;
    };
    shiprocket: {
      tokenConfigured: boolean;
      webhookSecretMask?: string;
      webhookPath: string;
    };
    delhivery: {
      tokenConfigured: boolean;
      webhookSecretMask?: string;
      webhookPath: string;
    };
  };
  security?: {
    liveAuthEnforced: boolean;
    webhooksFailClosed: boolean;
    persistenceBacked: boolean;
    riskIndexCount: number;
  };
  recentEventCount: number;
  totalSyncedOrders: number;
}

interface TenantApiKeySummary {
  id: string;
  name: string;
  keyPrefix: string;
  scopes: string[];
  lastUsedAt: string | null;
  createdAt: string;
}

interface CheckoutCheckResult {
  decision: 'ALLOW_COD' | 'VERIFY_WHATSAPP' | 'REQUIRE_PREPAID';
  score: number;
  riskBand: 'High' | 'Medium' | 'Low';
  reasons: string[];
  matchedCustomerOrders: number;
  matchedRingAccounts: string[];
  ledgerOrdersEvaluated: number;
  zoneStats: {
    pincode: string;
    totalOrders: number;
    rtoRatePct: number;
    sampleReliable: boolean;
  };
}

interface LiveConnectorsModalProps {
  sseConnected: boolean;
  events: IntegrationEventItem[];
  postalLabel?: string;
  highRiskThreshold?: number;
  rtoAlertThreshold?: number;
  highCodVerifyAmount?: number;
  checkoutApiAllowed?: boolean;
  canManageCredentials?: boolean;
  onRequireMax?: (reason: string) => void;
  getAuthHeaders?: () => Promise<Record<string, string>>;
  onOrdersSynced: (orders: NormalizedOrder[], label: string) => void;
  onRefreshFeed: () => Promise<void>;
  onClearFeed: () => Promise<void>;
  onClose: () => void;
}

type ModalTab = 'connectors' | 'risk_api' | 'events';

export const LiveConnectorsModal: React.FC<LiveConnectorsModalProps> = ({
  sseConnected,
  events,
  postalLabel = 'Pincode',
  highRiskThreshold = 50,
  rtoAlertThreshold = 20,
  highCodVerifyAmount = 2500,
  checkoutApiAllowed = true,
  canManageCredentials = true,
  onRequireMax,
  getAuthHeaders,
  onOrdersSynced,
  onRefreshFeed,
  onClearFeed,
  onClose,
}) => {
  const [modalTab, setModalTab] = useState<ModalTab>('connectors');
  const [status, setStatus] = useState<IntegrationStatusResponse | null>(null);
  const [syncingSource, setSyncingSource] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const [customJsonText, setCustomJsonText] = useState('');
  const [customSource, setCustomSource] = useState<ConnectorId>('shiprocket');
  const [showCustomJson, setShowCustomJson] = useState(false);

  // Encrypted integration credentials form states
  const [editingProvider, setEditingProvider] = useState<ConnectorId | null>(null);
  const [credHost, setCredHost] = useState('');
  const [credToken, setCredToken] = useState('');
  const [credConsumerKey, setCredConsumerKey] = useState('');
  const [credConsumerSecret, setCredConsumerSecret] = useState('');
  const [credWebhookSecret, setCredWebhookSecret] = useState('');

  // Scoped Tenant API Keys & Dead-Letter Queue
  const [apiKeys, setApiKeys] = useState<TenantApiKeySummary[]>([]);
  const [deadLetterEvents, setDeadLetterEvents] = useState<IntegrationEventItem[]>([]);
  const [eventFilter, setEventFilter] = useState<'all' | 'dead_letter'>('all');
  const [newKeyName, setNewKeyName] = useState('');
  const [newlyIssuedKey, setNewlyIssuedKey] = useState<string | null>(null);

  // Pre-Dispatch Checkout Risk API state
  const [checkCustomerId, setCheckCustomerId] = useState('C001');
  const [checkPhone, setCheckPhone] = useState('9820112233');
  const [checkAddress, setCheckAddress] = useState('12 lake road, indiranagar');
  const [checkPincode, setCheckPincode] = useState('560001');
  const [checkPayMode, setCheckPayMode] = useState<'COD' | 'PREPAID'>('COD');
  const [checkOrderValue, setCheckOrderValue] = useState('2899');
  const [isCheckingRisk, setIsCheckingRisk] = useState(false);
  const [riskResult, setRiskResult] = useState<CheckoutCheckResult | null>(null);

  const origin = typeof window !== 'undefined' ? window.location.origin : '';

  const buildHeaders = useCallback(async (): Promise<Record<string, string>> => {
    const base: Record<string, string> = { 'Content-Type': 'application/json' };
    if (!getAuthHeaders) return base;
    const auth = await getAuthHeaders();
    return { ...base, ...auth };
  }, [getAuthHeaders]);

  const loadStatus = useCallback(async () => {
    try {
      const headers = getAuthHeaders ? await getAuthHeaders() : {};
      const res = await fetch('/api/integrations/status', { headers });
      if (res.ok) {
        const data = (await res.json()) as IntegrationStatusResponse;
        setStatus(data);
      }
    } catch {
      // Backend unavailable
    }
  }, [getAuthHeaders]);

  const loadApiKeys = useCallback(async () => {
    if (!getAuthHeaders || !canManageCredentials) return;
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/api-keys', { headers });
      if (res.ok) {
        const data = (await res.json()) as { apiKeys?: TenantApiKeySummary[] };
        if (Array.isArray(data.apiKeys)) setApiKeys(data.apiKeys);
      }
    } catch {
      // Ignore
    }
  }, [getAuthHeaders, canManageCredentials]);

  const loadDeadLetterEvents = useCallback(async () => {
    if (!getAuthHeaders || !canManageCredentials) return;
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/integrations/dead-letter', { headers });
      if (res.ok) {
        const data = (await res.json()) as { events?: IntegrationEventItem[] };
        if (Array.isArray(data.events)) setDeadLetterEvents(data.events);
      }
    } catch {
      // Ignore
    }
  }, [getAuthHeaders, canManageCredentials]);

  useEffect(() => {
    void loadStatus();
    void loadApiKeys();
    void loadDeadLetterEvents();
    void onRefreshFeed();
  }, [loadStatus, loadApiKeys, loadDeadLetterEvents, onRefreshFeed]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const handleCopyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedPath(key);
      setTimeout(() => setCopiedPath(null), 1800);
    } catch {
      setFeedback({ kind: 'err', text: `Copy manually: ${text}` });
    }
  };

  const openCredentialEditor = (provider: ConnectorId) => {
    setEditingProvider(provider);
    setCredHost(
      provider === 'shopify'
        ? status?.connectors.shopify.storeHost || ''
        : provider === 'woocommerce'
        ? status?.connectors.woocommerce.storeHost || ''
        : ''
    );
    setCredToken('');
    setCredConsumerKey('');
    setCredConsumerSecret('');
    setCredWebhookSecret('');
  };

  const handleSaveCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProvider) return;
    setSyncingSource(`save_${editingProvider}`);
    setFeedback(null);
    try {
      const headers = await buildHeaders();
      const res = await fetch(`/api/integrations/${editingProvider}/credentials`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          storeHost: credHost.trim() || undefined,
          accessToken: credToken.trim() || undefined,
          consumerKey: credConsumerKey.trim() || undefined,
          consumerSecret: credConsumerSecret.trim() || undefined,
          webhookSecret: credWebhookSecret.trim() || undefined,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setFeedback({ kind: 'err', text: data.error || 'Failed to save encrypted credentials.' });
        return;
      }
      setFeedback({
        kind: 'ok',
        text: `Encrypted ${editingProvider.toUpperCase()} credentials stored via AES-256-GCM.`,
      });
      setEditingProvider(null);
      await loadStatus();
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Unable to save integration credentials.',
      });
    } finally {
      setSyncingSource(null);
    }
  };

  const handleDeleteCredentials = async (provider: ConnectorId) => {
    setFeedback(null);
    try {
      const headers = await buildHeaders();
      const res = await fetch(`/api/integrations/${provider}/credentials`, {
        method: 'DELETE',
        headers,
      });
      if (res.ok) {
        setFeedback({ kind: 'ok', text: `Removed ${provider} credentials.` });
        await loadStatus();
      }
    } catch {
      setFeedback({ kind: 'err', text: `Failed to delete ${provider} credentials.` });
    }
  };

  const handleCreateApiKey = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newKeyName.trim();
    if (clean.length < 2) return;
    setFeedback(null);
    setNewlyIssuedKey(null);
    try {
      const headers = await buildHeaders();
      const res = await fetch('/api/api-keys', {
        method: 'POST',
        headers,
        body: JSON.stringify({ name: clean, scopes: ['risk:check'] }),
      });
      const data = (await res.json()) as { error?: string; plaintextKey?: string };
      if (!res.ok) {
        setFeedback({ kind: 'err', text: data.error || 'Failed to create API key.' });
        return;
      }
      setNewlyIssuedKey(data.plaintextKey || null);
      setNewKeyName('');
      await loadApiKeys();
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Unable to create API key.',
      });
    }
  };

  const handleRevokeApiKey = async (keyId: string) => {
    try {
      const headers = await buildHeaders();
      const res = await fetch(`/api/api-keys/${encodeURIComponent(keyId)}`, {
        method: 'DELETE',
        headers,
      });
      if (res.ok) {
        await loadApiKeys();
      }
    } catch {
      // Ignore
    }
  };

  const handleTriggerApiSync = async (source: 'shopify' | 'woocommerce') => {
    setSyncingSource(source);
    setFeedback(null);
    try {
      const headers = await buildHeaders();
      const res = await fetch(`/api/integrations/${source}/sync`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ limit: 100 }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ kind: 'err', text: data.error || `Failed to sync ${source}.` });
        return;
      }
      if (Array.isArray(data.orders) && data.orders.length > 0) {
        onOrdersSynced(
          data.orders,
          source === 'shopify' ? 'Shopify Admin API Sync' : 'WooCommerce REST Sync'
        );
      }
      setFeedback({
        kind: 'ok',
        text: data.event?.summary || `Synced ${data.orders?.length || 0} orders from ${source}.`,
      });
      await loadStatus();
      await onRefreshFeed();
    } catch (err) {
      setFeedback({
        kind: 'err',
        text:
          err instanceof Error
            ? err.message
            : `Network error reaching /api/integrations/${source}/sync.`,
      });
    } finally {
      setSyncingSource(null);
    }
  };

  const handleTestWebhook = async (
    source: ConnectorId,
    customPayload?: Record<string, unknown>
  ) => {
    setSyncingSource(`webhook_${source}`);
    setFeedback(null);
    try {
      const headers = await buildHeaders();
      const res = await fetch('/api/webhooks/verify-sample', {
        method: 'POST',
        headers,
        body: JSON.stringify({ source, payload: customPayload }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ kind: 'err', text: data.error || 'Webhook verification failed.' });
        return;
      }
      setFeedback({
        kind: 'ok',
        text: `Processed ${source.toUpperCase()} webhook: ${data.event?.summary || 'Order merged into ledger.'}`,
      });
      await loadStatus();
      await onRefreshFeed();
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to call webhook verification endpoint.',
      });
    } finally {
      setSyncingSource(null);
    }
  };

  const handleReplayEvent = async (eventId: string) => {
    setSyncingSource(`replay_${eventId}`);
    setFeedback(null);
    try {
      const headers = await buildHeaders();
      const res = await fetch(`/api/integrations/events/${encodeURIComponent(eventId)}/replay`, {
        method: 'POST',
        headers,
      });
      const data = (await res.json()) as { error?: string; event?: IntegrationEventItem };
      if (!res.ok) {
        setFeedback({ kind: 'err', text: data.error || 'Event replay failed.' });
        return;
      }
      if (data.event && data.event.orders.length > 0) {
        onOrdersSynced(data.event.orders, `Replayed ${data.event.source.toUpperCase()} Event`);
      }
      setFeedback({ kind: 'ok', text: `Replayed event ${eventId}.` });
      await onRefreshFeed();
      await loadDeadLetterEvents();
    } finally {
      setSyncingSource(null);
    }
  };

  const handleRetryDeadLetterEvent = async (eventId: string) => {
    setSyncingSource(`retry_${eventId}`);
    setFeedback(null);
    try {
      const headers = await buildHeaders();
      const res = await fetch(`/api/integrations/events/${encodeURIComponent(eventId)}/retry`, {
        method: 'POST',
        headers,
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setFeedback({ kind: 'err', text: data.error || 'Failed to re-queue dead-letter webhook.' });
        return;
      }
      setFeedback({ kind: 'ok', text: `Re-queued dead-letter event ${eventId} for worker delivery.` });
      await loadDeadLetterEvents();
      await onRefreshFeed();
    } finally {
      setSyncingSource(null);
    }
  };

  const handleSubmitCustomPayload = async () => {
    if (!customJsonText.trim()) return;
    try {
      const parsed = JSON.parse(customJsonText) as Record<string, unknown>;
      await handleTestWebhook(customSource, parsed);
    } catch {
      setFeedback({ kind: 'err', text: 'Invalid JSON payload. Check syntax and try again.' });
    }
  };

  const handleRunRiskCheck = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!checkoutApiAllowed) {
      onRequireMax?.(
        'Real-time Pre-Dispatch Checkout COD Risk API (/api/risk/check) requires the Business or Enterprise plan.'
      );
      return;
    }
    setIsCheckingRisk(true);
    setFeedback(null);
    try {
      const headers = await buildHeaders();
      const res = await fetch('/api/risk/check', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          customerId: checkCustomerId.trim(),
          phone: checkPhone.trim(),
          address: checkAddress.trim(),
          pincode: checkPincode.trim(),
          paymentMode: checkPayMode,
          orderValue: Number(checkOrderValue || 0),
          highRiskThreshold,
          rtoAlertThreshold,
          highCodVerifyAmount,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ kind: 'err', text: data.error || 'Checkout risk check failed.' });
        return;
      }
      setRiskResult(data as CheckoutCheckResult);
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Unable to reach /api/risk/check.',
      });
    } finally {
      setIsCheckingRisk(false);
    }
  };

  const curlSnippet = `curl -X POST "${origin}/api/risk/check" \\
  -H "Content-Type: application/json" \\
  -H "X-Tenant-Api-Key: YOUR_TENANT_API_KEY" \\
  -d '${JSON.stringify({
    customerId: checkCustomerId,
    phone: checkPhone,
    pincode: checkPincode,
    paymentMode: checkPayMode,
    orderValue: Number(checkOrderValue || 0),
  })}'`;

  const shopifyWebhookPath = status?.connectors.shopify.webhookPath || '/api/webhooks/t/org/shopify/orders';
  const wooWebhookPath = status?.connectors.woocommerce.webhookPath || '/api/webhooks/t/org/woocommerce/orders';
  const shiprocketWebhookPath = status?.connectors.shiprocket.webhookPath || '/api/webhooks/t/org/shiprocket/ndr';
  const delhiveryWebhookPath = status?.connectors.delhivery.webhookPath || '/api/webhooks/t/org/delhivery/ndr';

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-[2px] flex items-center justify-center p-4 sm:p-6 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Live store API sync and courier NDR webhooks"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-4xl bg-white dark:bg-[#111113] border border-neutral-200 dark:border-neutral-800 rounded-xl shadow-2xl overflow-hidden my-auto">
        <div className="px-6 py-4 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-4">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2.5">
              <Webhook className="w-4 h-4 text-black dark:text-white" />
              <h2 className="text-base font-semibold text-black dark:text-white font-display">
                Live Connectors &amp; Checkout Risk API
              </h2>
            </div>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              {sseConnected ? 'Tenant SSE active' : 'Stream standby'}
              {' · '}
              {status?.security?.webhooksFailClosed ? 'Fail-closed HMAC/tokens' : 'Signature verification'}
              {' · '}
              <span className="font-mono tabular-nums">
                {(status?.security?.riskIndexCount ?? 0).toLocaleString()} orders indexed
              </span>
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close live connectors"
            className="p-1.5 rounded-lg text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-6 py-2.5 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#09090B]/60 flex items-center gap-1">
          {(
            [
              { id: 'connectors', label: 'Store & Courier Webhooks' },
              {
                id: 'risk_api',
                label: checkoutApiAllowed ? 'Checkout Risk API & Keys' : 'Checkout Risk API (Business)',
              },
              { id: 'events', label: `Event Log (${events.length})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setModalTab(t.id)}
              className={`px-3 py-1.5 text-xs rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                modalTab === t.id
                  ? 'bg-black text-white dark:bg-white dark:text-black font-semibold'
                  : 'text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="p-6 space-y-6 max-h-[75vh] overflow-y-auto">
          {feedback && (
            <div
              className={`px-4 py-2.5 rounded-lg border text-xs flex items-center justify-between gap-3 ${
                feedback.kind === 'ok'
                  ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30 text-[#16A34A] dark:text-emerald-300'
                  : 'border-red-200 dark:border-red-900 bg-red-50/70 dark:bg-red-950/30 text-[#EF4444] dark:text-red-300'
              }`}
            >
              <span>{feedback.text}</span>
              <button
                type="button"
                onClick={() => setFeedback(null)}
                className="underline font-medium cursor-pointer shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {modalTab === 'connectors' && (
            <>
              {editingProvider && canManageCredentials && (
                <form
                  onSubmit={handleSaveCredentials}
                  className="border border-neutral-300 dark:border-neutral-700 rounded-xl p-4 space-y-3 bg-neutral-50 dark:bg-neutral-900/60 text-xs"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold uppercase font-mono">
                      Configure Encrypted {editingProvider} Credentials (AES-256-GCM)
                    </span>
                    <button
                      type="button"
                      onClick={() => setEditingProvider(null)}
                      className="text-neutral-500 hover:text-black dark:hover:text-white cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                  {(editingProvider === 'shopify' || editingProvider === 'woocommerce') && (
                    <div>
                      <label className="block text-[11px] text-neutral-500 mb-1">
                        Store HTTPS Domain / URL (SSRF-guarded public HTTPS host)
                      </label>
                      <input
                        type="url"
                        value={credHost}
                        onChange={(e) => setCredHost(e.target.value)}
                        placeholder={
                          editingProvider === 'shopify'
                            ? 'https://your-store.myshopify.com'
                            : 'https://yourstore.com'
                        }
                        className="w-full border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] rounded-lg px-2.5 py-1.5 font-mono text-xs"
                      />
                    </div>
                  )}
                  {editingProvider === 'shopify' && (
                    <div>
                      <label className="block text-[11px] text-neutral-500 mb-1">
                        Shopify Admin Access Token (leave blank to keep existing)
                      </label>
                      <input
                        type="password"
                        value={credToken}
                        onChange={(e) => setCredToken(e.target.value)}
                        placeholder="shpat_..."
                        className="w-full border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] rounded-lg px-2.5 py-1.5 font-mono text-xs"
                      />
                    </div>
                  )}
                  {editingProvider === 'woocommerce' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] text-neutral-500 mb-1">
                          Consumer Key (ck_...)
                        </label>
                        <input
                          type="password"
                          value={credConsumerKey}
                          onChange={(e) => setCredConsumerKey(e.target.value)}
                          placeholder="ck_..."
                          className="w-full border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] rounded-lg px-2.5 py-1.5 font-mono text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-neutral-500 mb-1">
                          Consumer Secret (cs_...)
                        </label>
                        <input
                          type="password"
                          value={credConsumerSecret}
                          onChange={(e) => setCredConsumerSecret(e.target.value)}
                          placeholder="cs_..."
                          className="w-full border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] rounded-lg px-2.5 py-1.5 font-mono text-xs"
                        />
                      </div>
                    </div>
                  )}
                  <div>
                    <label className="block text-[11px] text-neutral-500 mb-1">
                      Webhook HMAC Secret / Verification Token
                    </label>
                    <input
                      type="password"
                      value={credWebhookSecret}
                      onChange={(e) => setCredWebhookSecret(e.target.value)}
                      placeholder="Shared webhook signing secret"
                      className="w-full border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] rounded-lg px-2.5 py-1.5 font-mono text-xs"
                    />
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => handleDeleteCredentials(editingProvider)}
                      className="px-3 py-1.5 rounded-lg border border-red-200 text-[#EF4444] cursor-pointer"
                    >
                      Clear Credentials
                    </button>
                    <button
                      type="submit"
                      disabled={syncingSource === `save_${editingProvider}`}
                      className="px-4 py-1.5 rounded-lg bg-black text-white dark:bg-white dark:text-black font-medium cursor-pointer"
                    >
                      Save Encrypted Credentials
                    </button>
                  </div>
                </form>
              )}

              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-black dark:text-white uppercase tracking-wider">
                    Storefront API Sync (Encrypted Per Organization)
                  </h3>
                  <span className="text-[11px] text-neutral-500 dark:text-neutral-400">
                    Credentials encrypted at rest via AES-256-GCM
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Shopify */}
                  <div className="border border-neutral-200 dark:border-neutral-800 rounded-xl p-4 space-y-3 bg-neutral-50/50 dark:bg-[#09090B]/50">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="text-sm font-semibold text-black dark:text-white">
                          Shopify Admin REST Sync
                        </div>
                        <div className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5 font-mono">
                          {status?.connectors.shopify.apiConfigured
                            ? `${status.connectors.shopify.storeHost} (${status.connectors.shopify.credentialsMask || 'saved'})`
                            : 'Not configured'}
                        </div>
                      </div>
                      {canManageCredentials && (
                        <button
                          type="button"
                          onClick={() => openCredentialEditor('shopify')}
                          className="text-[11px] underline text-neutral-600 dark:text-neutral-300 cursor-pointer shrink-0"
                        >
                          Configure
                        </button>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-2 text-[11px] font-mono bg-white dark:bg-[#111113] border border-neutral-200 dark:border-neutral-800 rounded-lg px-2.5 py-1.5">
                      <span className="truncate text-neutral-600 dark:text-neutral-300">
                        POST {shopifyWebhookPath}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          handleCopyText(shopifyWebhookPath, `${origin}${shopifyWebhookPath}`)
                        }
                        className="inline-flex items-center gap-1 text-black dark:text-white hover:underline cursor-pointer shrink-0"
                      >
                        {copiedPath === shopifyWebhookPath ? (
                          <Check className="w-3 h-3 text-[#16A34A]" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>{copiedPath === shopifyWebhookPath ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        disabled={syncingSource === 'shopify'}
                        onClick={() => handleTriggerApiSync('shopify')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-black text-white hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-neutral-200 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${syncingSource === 'shopify' ? 'animate-spin' : ''}`}
                        />
                        <span>Pull Shopify Orders</span>
                      </button>
                      <button
                        type="button"
                        disabled={syncingSource === 'webhook_shopify'}
                        onClick={() => handleTestWebhook('shopify')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] hover:bg-neutral-50 dark:hover:bg-neutral-900 text-black dark:text-white rounded-lg transition-colors cursor-pointer"
                      >
                        <Send className="w-3 h-3" />
                        <span>Test Webhook</span>
                      </button>
                    </div>
                  </div>

                  {/* WooCommerce */}
                  <div className="border border-neutral-200 dark:border-neutral-800 rounded-xl p-4 space-y-3 bg-neutral-50/50 dark:bg-[#09090B]/50">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="text-sm font-semibold text-black dark:text-white">
                          WooCommerce REST v3 Sync
                        </div>
                        <div className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5 font-mono">
                          {status?.connectors.woocommerce.apiConfigured
                            ? `${status.connectors.woocommerce.storeHost} (${status.connectors.woocommerce.credentialsMask || 'saved'})`
                            : 'Not configured'}
                        </div>
                      </div>
                      {canManageCredentials && (
                        <button
                          type="button"
                          onClick={() => openCredentialEditor('woocommerce')}
                          className="text-[11px] underline text-neutral-600 dark:text-neutral-300 cursor-pointer shrink-0"
                        >
                          Configure
                        </button>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-2 text-[11px] font-mono bg-white dark:bg-[#111113] border border-neutral-200 dark:border-neutral-800 rounded-lg px-2.5 py-1.5">
                      <span className="truncate text-neutral-600 dark:text-neutral-300">
                        POST {wooWebhookPath}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopyText(wooWebhookPath, `${origin}${wooWebhookPath}`)}
                        className="inline-flex items-center gap-1 text-black dark:text-white hover:underline cursor-pointer shrink-0"
                      >
                        {copiedPath === wooWebhookPath ? (
                          <Check className="w-3 h-3 text-[#16A34A]" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>{copiedPath === wooWebhookPath ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        disabled={syncingSource === 'woocommerce'}
                        onClick={() => handleTriggerApiSync('woocommerce')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-black text-white hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-neutral-200 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${
                            syncingSource === 'woocommerce' ? 'animate-spin' : ''
                          }`}
                        />
                        <span>Pull WooCommerce Orders</span>
                      </button>
                      <button
                        type="button"
                        disabled={syncingSource === 'webhook_woocommerce'}
                        onClick={() => handleTestWebhook('woocommerce')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] hover:bg-neutral-50 dark:hover:bg-neutral-900 text-black dark:text-white rounded-lg transition-colors cursor-pointer"
                      >
                        <Send className="w-3 h-3" />
                        <span>Test Webhook</span>
                      </button>
                    </div>
                  </div>
                </div>
              </section>

              <section className="space-y-3">
                <div className="flex items-center gap-2">
                  <Truck className="w-3.5 h-3.5 text-black dark:text-white" />
                  <h3 className="text-xs font-semibold text-black dark:text-white uppercase tracking-wider">
                    Courier NDR &amp; RTO Webhooks
                  </h3>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Shiprocket */}
                  <div className="border border-neutral-200 dark:border-neutral-800 rounded-xl p-4 space-y-3 bg-neutral-50/50 dark:bg-[#09090B]/50">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-black dark:text-white">
                          Shiprocket NDR / RTO Webhook
                        </div>
                        <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5 font-mono">
                          {status?.connectors.shiprocket.tokenConfigured
                            ? `Token: ${status.connectors.shiprocket.webhookSecretMask || 'configured'}`
                            : 'Save webhook token to enforce signatures'}
                        </p>
                      </div>
                      {canManageCredentials && (
                        <button
                          type="button"
                          onClick={() => openCredentialEditor('shiprocket')}
                          className="text-[11px] underline text-neutral-600 dark:text-neutral-300 cursor-pointer shrink-0"
                        >
                          Configure
                        </button>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-2 text-[11px] font-mono bg-white dark:bg-[#111113] border border-neutral-200 dark:border-neutral-800 rounded-lg px-2.5 py-1.5">
                      <span className="truncate text-neutral-600 dark:text-neutral-300">
                        POST {shiprocketWebhookPath}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          handleCopyText(shiprocketWebhookPath, `${origin}${shiprocketWebhookPath}`)
                        }
                        className="inline-flex items-center gap-1 text-black dark:text-white hover:underline cursor-pointer shrink-0"
                      >
                        {copiedPath === shiprocketWebhookPath ? (
                          <Check className="w-3 h-3 text-[#16A34A]" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>{copiedPath === shiprocketWebhookPath ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>

                    <button
                      type="button"
                      disabled={syncingSource === 'webhook_shiprocket'}
                      onClick={() => handleTestWebhook('shiprocket')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] hover:bg-neutral-50 dark:hover:bg-neutral-900 text-black dark:text-white rounded-lg transition-colors cursor-pointer"
                    >
                      <Send className="w-3 h-3" />
                      <span>Send Sample Shiprocket NDR</span>
                    </button>
                  </div>

                  {/* Delhivery */}
                  <div className="border border-neutral-200 dark:border-neutral-800 rounded-xl p-4 space-y-3 bg-neutral-50/50 dark:bg-[#09090B]/50">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-black dark:text-white">
                          Delhivery NDR / Scan Webhook
                        </div>
                        <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5 font-mono">
                          {status?.connectors.delhivery.tokenConfigured
                            ? `Token: ${status.connectors.delhivery.webhookSecretMask || 'configured'}`
                            : 'Save webhook token to enforce signatures'}
                        </p>
                      </div>
                      {canManageCredentials && (
                        <button
                          type="button"
                          onClick={() => openCredentialEditor('delhivery')}
                          className="text-[11px] underline text-neutral-600 dark:text-neutral-300 cursor-pointer shrink-0"
                        >
                          Configure
                        </button>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-2 text-[11px] font-mono bg-white dark:bg-[#111113] border border-neutral-200 dark:border-neutral-800 rounded-lg px-2.5 py-1.5">
                      <span className="truncate text-neutral-600 dark:text-neutral-300">
                        POST {delhiveryWebhookPath}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          handleCopyText(delhiveryWebhookPath, `${origin}${delhiveryWebhookPath}`)
                        }
                        className="inline-flex items-center gap-1 text-black dark:text-white hover:underline cursor-pointer shrink-0"
                      >
                        {copiedPath === delhiveryWebhookPath ? (
                          <Check className="w-3 h-3 text-[#16A34A]" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>{copiedPath === delhiveryWebhookPath ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>

                    <button
                      type="button"
                      disabled={syncingSource === 'webhook_delhivery'}
                      onClick={() => handleTestWebhook('delhivery')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] hover:bg-neutral-50 dark:hover:bg-neutral-900 text-black dark:text-white rounded-lg transition-colors cursor-pointer"
                    >
                      <Send className="w-3 h-3" />
                      <span>Send Sample Delhivery NDR</span>
                    </button>
                  </div>
                </div>
              </section>

              <section className="border border-neutral-200 dark:border-neutral-800 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-black dark:text-white">
                    Custom Webhook JSON Tester
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowCustomJson((prev) => !prev)}
                    className="text-xs text-neutral-600 dark:text-neutral-300 underline cursor-pointer"
                  >
                    {showCustomJson ? 'Hide JSON Editor' : 'Paste Custom Payload'}
                  </button>
                </div>
                {showCustomJson && (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                      {(['shiprocket', 'delhivery', 'shopify', 'woocommerce'] as const).map(
                        (src) => (
                          <button
                            key={src}
                            type="button"
                            onClick={() => setCustomSource(src)}
                            className={`px-2.5 py-1 text-xs font-mono rounded-md cursor-pointer ${
                              customSource === src
                                ? 'bg-black text-white dark:bg-white dark:text-black font-semibold'
                                : 'bg-neutral-100 dark:bg-neutral-900 text-neutral-600 dark:text-neutral-400'
                            }`}
                          >
                            {src}
                          </button>
                        )
                      )}
                    </div>
                    <textarea
                      rows={4}
                      value={customJsonText}
                      onChange={(e) => setCustomJsonText(e.target.value)}
                      placeholder='{"order_id":"ORD-8801","current_status":"RTO Initiated","ndr_reason":"Customer refused COD","customer_phone":"9820112233","pincode":"400001","total_amount":1999}'
                      className="w-full font-mono text-xs border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 rounded-lg p-3 text-black dark:text-white"
                    />
                    <button
                      type="button"
                      onClick={handleSubmitCustomPayload}
                      className="px-3.5 py-1.5 text-xs font-medium bg-black text-white dark:bg-white dark:text-black rounded-lg cursor-pointer"
                    >
                      Normalize &amp; Ingest Payload
                    </button>
                  </div>
                )}
              </section>
            </>
          )}

          {modalTab === 'risk_api' && (
            <section className="space-y-4">
              {!checkoutApiAllowed && (
                <div className="p-3.5 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="text-amber-950 dark:text-amber-200">
                    <strong>Business or Enterprise Plan Required:</strong> Live Checkout COD Risk API (
                    <code>POST /api/risk/check</code>) and scoped Tenant API Keys are included on Business and Enterprise plans.
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onRequireMax?.(
                        'Real-time Pre-Dispatch Checkout COD Risk API (/api/risk/check) requires Business or Enterprise.'
                      )
                    }
                    className="px-3 py-1.5 rounded-md bg-black text-white dark:bg-white dark:text-black font-medium cursor-pointer whitespace-nowrap"
                  >
                    Compare Plans
                  </button>
                </div>
              )}

              {/* Scoped Tenant API Key Management */}
              {canManageCredentials && checkoutApiAllowed && (
                <div className="border border-neutral-200 dark:border-neutral-800 rounded-xl p-4 space-y-3 bg-neutral-50/50 dark:bg-[#09090B]/50">
                  <div className="flex items-center gap-2 text-xs font-semibold">
                    <KeyRound className="w-3.5 h-3.5" />
                    <span>Scoped Tenant API Keys (`X-Tenant-Api-Key`)</span>
                  </div>
                  <form onSubmit={handleCreateApiKey} className="flex items-center gap-2">
                    <input
                      type="text"
                      maxLength={80}
                      value={newKeyName}
                      onChange={(e) => setNewKeyName(e.target.value)}
                      placeholder="Key label (e.g. Shopify Checkout Script)"
                      className="flex-1 border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] rounded-lg px-2.5 py-1.5 text-xs"
                    />
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-black text-white dark:bg-white dark:text-black rounded-lg cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Generate Key</span>
                    </button>
                  </form>
                  {newlyIssuedKey && (
                    <div className="p-2.5 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50/60 dark:bg-emerald-950/30 text-xs space-y-1">
                      <div className="font-semibold text-emerald-900 dark:text-emerald-200">
                        Copy API key now (shown once):
                      </div>
                      <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                        <span className="truncate">{newlyIssuedKey}</span>
                        <button
                          type="button"
                          onClick={() => handleCopyText('new_api_key', newlyIssuedKey)}
                          className="underline cursor-pointer shrink-0"
                        >
                          {copiedPath === 'new_api_key' ? 'Copied' : 'Copy'}
                        </button>
                      </div>
                    </div>
                  )}
                  {apiKeys.length > 0 && (
                    <div className="divide-y divide-neutral-200 dark:divide-neutral-800 border border-neutral-200 dark:border-neutral-800 rounded-lg bg-white dark:bg-[#111113] text-xs">
                      {apiKeys.map((k) => (
                        <div key={k.id} className="px-3 py-2 flex items-center justify-between gap-2">
                          <div>
                            <div className="font-medium">{k.name}</div>
                            <div className="text-[11px] font-mono text-neutral-500">
                              {k.keyPrefix}… · {k.scopes.join(', ')}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleRevokeApiKey(k.id)}
                            className="text-[11px] text-neutral-500 hover:text-[#EF4444] cursor-pointer"
                          >
                            Revoke
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-black dark:text-white flex items-center gap-2">
                    <Terminal className="w-4 h-4" />
                    <span>Pre-Dispatch Checkout Risk API (`POST /api/risk/check`)</span>
                  </h3>
                  <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                    Query your isolated organization ledger in real time before confirming COD at checkout.
                  </p>
                </div>
                <div className="flex items-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setCheckCustomerId('NEW-BUYER-88');
                      setCheckPhone('9900112233');
                      setCheckAddress('42 mg road, bengaluru');
                      setCheckPincode('560001');
                      setCheckPayMode('PREPAID');
                      setCheckOrderValue('1499');
                    }}
                    className="px-2.5 py-1 border border-neutral-200 dark:border-neutral-800 rounded-md hover:bg-neutral-50 dark:hover:bg-neutral-900 cursor-pointer"
                  >
                    Clean Prepaid
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCheckCustomerId('ALT-RING-99');
                      setCheckPhone('9820112233');
                      setCheckAddress('12 lake road, indiranagar');
                      setCheckPincode('530003');
                      setCheckPayMode('COD');
                      setCheckOrderValue('3299');
                    }}
                    className="px-2.5 py-1 border border-neutral-200 dark:border-neutral-800 rounded-md hover:bg-neutral-50 dark:hover:bg-neutral-900 cursor-pointer"
                  >
                    High-Risk COD
                  </button>
                </div>
              </div>

              <form
                onSubmit={handleRunRiskCheck}
                className="grid grid-cols-1 sm:grid-cols-3 gap-3 border border-neutral-200 dark:border-neutral-800 rounded-xl p-4 bg-neutral-50/50 dark:bg-[#09090B]/50"
              >
                <div>
                  <label className="block text-[11px] text-neutral-500 dark:text-neutral-400 mb-1">
                    Customer ID
                  </label>
                  <input
                    type="text"
                    value={checkCustomerId}
                    onChange={(e) => setCheckCustomerId(e.target.value)}
                    className="w-full border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] rounded-lg px-2.5 py-1.5 text-xs font-mono text-black dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-neutral-500 dark:text-neutral-400 mb-1">
                    Phone
                  </label>
                  <input
                    type="text"
                    value={checkPhone}
                    onChange={(e) => setCheckPhone(e.target.value)}
                    className="w-full border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] rounded-lg px-2.5 py-1.5 text-xs font-mono text-black dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-neutral-500 dark:text-neutral-400 mb-1">
                    {postalLabel}
                  </label>
                  <input
                    type="text"
                    value={checkPincode}
                    onChange={(e) => setCheckPincode(e.target.value)}
                    className="w-full border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] rounded-lg px-2.5 py-1.5 text-xs font-mono text-black dark:text-white"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] text-neutral-500 dark:text-neutral-400 mb-1">
                    Shipping Address
                  </label>
                  <input
                    type="text"
                    value={checkAddress}
                    onChange={(e) => setCheckAddress(e.target.value)}
                    className="w-full border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] rounded-lg px-2.5 py-1.5 text-xs text-black dark:text-white"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] text-neutral-500 dark:text-neutral-400 mb-1">
                      Mode
                    </label>
                    <select
                      value={checkPayMode}
                      onChange={(e) => setCheckPayMode(e.target.value as 'COD' | 'PREPAID')}
                      className="w-full border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] rounded-lg px-2 py-1.5 text-xs font-mono text-black dark:text-white"
                    >
                      <option value="COD">COD</option>
                      <option value="PREPAID">PREPAID</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-neutral-500 dark:text-neutral-400 mb-1">
                      Order Value
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={checkOrderValue}
                      onChange={(e) => setCheckOrderValue(e.target.value)}
                      className="w-full border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] rounded-lg px-2.5 py-1.5 text-xs font-mono text-black dark:text-white"
                    />
                  </div>
                </div>

                <div className="sm:col-span-3 flex items-center justify-between pt-1">
                  <span className="text-[11px] text-neutral-500 dark:text-neutral-400">
                    Uses {highRiskThreshold}/100 buyer cutoff, {rtoAlertThreshold}% zone limit, and{' '}
                    {highCodVerifyAmount.toLocaleString()} COD threshold.
                  </span>
                  <button
                    type="submit"
                    disabled={isCheckingRisk}
                    className="px-4 py-1.5 text-xs font-medium bg-black text-white hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-neutral-200 rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    {isCheckingRisk ? 'Evaluating...' : 'Evaluate Order Risk'}
                  </button>
                </div>
              </form>

              {riskResult && (
                <div className="border border-neutral-200 dark:border-neutral-800 rounded-xl p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-neutral-200 dark:border-neutral-800">
                    <div className="flex items-center gap-3">
                      <span
                        className={`text-sm font-mono font-semibold ${
                          riskResult.decision === 'REQUIRE_PREPAID'
                            ? 'text-[#EF4444] dark:text-red-400'
                            : riskResult.decision === 'VERIFY_WHATSAPP'
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-[#16A34A] dark:text-emerald-400'
                        }`}
                      >
                        {riskResult.decision}
                      </span>
                      <span className="text-neutral-300 dark:text-neutral-700">·</span>
                      <span className="text-xs font-mono tabular-nums text-black dark:text-white">
                        Heuristic Score: {riskResult.score}/100 ({riskResult.riskBand})
                      </span>
                    </div>
                    <span className="text-[11px] font-mono tabular-nums text-neutral-500 dark:text-neutral-400">
                      Evaluated {riskResult.ledgerOrdersEvaluated.toLocaleString()} ledger orders
                    </span>
                  </div>

                  <ul className="space-y-1 text-xs text-neutral-600 dark:text-neutral-300">
                    {riskResult.reasons.map((r) => (
                      <li key={r}>· {r}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-black dark:text-white">cURL Request</span>
                  <button
                    type="button"
                    onClick={() => handleCopyText('curl_risk', curlSnippet)}
                    className="inline-flex items-center gap-1 text-neutral-600 dark:text-neutral-300 hover:text-black dark:hover:text-white cursor-pointer"
                  >
                    {copiedPath === 'curl_risk' ? (
                      <Check className="w-3 h-3 text-[#16A34A]" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                    <span>{copiedPath === 'curl_risk' ? 'Copied' : 'Copy cURL'}</span>
                  </button>
                </div>
                <pre className="p-3 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#09090B] text-[11px] font-mono text-neutral-700 dark:text-neutral-300 overflow-x-auto">
                  {curlSnippet}
                </pre>
              </div>
            </section>
          )}

          {modalTab === 'events' && (() => {
            const visibleEvents = eventFilter === 'dead_letter' ? deadLetterEvents : events;
            return (
              <section className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-3.5 h-3.5 text-[#16A34A] dark:text-emerald-400" />
                    <h3 className="text-xs font-semibold text-black dark:text-white uppercase tracking-wider">
                      Tenant Webhook &amp; Sync Queue ({events.length})
                    </h3>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="inline-flex rounded-lg border border-neutral-200 dark:border-neutral-800 overflow-hidden text-[11px]">
                      <button
                        type="button"
                        onClick={() => setEventFilter('all')}
                        className={`px-2.5 py-1 cursor-pointer ${
                          eventFilter === 'all'
                            ? 'bg-black text-white dark:bg-white dark:text-black font-medium'
                            : 'text-neutral-600 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-900'
                        }`}
                      >
                        All ({events.length})
                      </button>
                      {canManageCredentials && (
                        <button
                          type="button"
                          onClick={() => {
                            setEventFilter('dead_letter');
                            void loadDeadLetterEvents();
                          }}
                          className={`px-2.5 py-1 cursor-pointer ${
                            eventFilter === 'dead_letter'
                              ? 'bg-[#EF4444] text-white font-medium'
                              : 'text-neutral-600 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-900'
                          }`}
                        >
                          Dead-Letter Queue ({deadLetterEvents.length})
                        </button>
                      )}
                    </div>
                    {events.length > 0 && canManageCredentials && (
                      <button
                        type="button"
                        onClick={onClearFeed}
                        className="inline-flex items-center gap-1 text-xs text-neutral-500 hover:text-[#EF4444] cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Clear Log</span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="border border-neutral-200 dark:border-neutral-800 rounded-xl divide-y divide-neutral-200 dark:divide-neutral-800 max-h-80 overflow-y-auto">
                  {visibleEvents.length === 0 ? (
                    <div className="py-10 text-center text-xs text-neutral-500 dark:text-neutral-400">
                      {eventFilter === 'dead_letter'
                        ? 'No dead-lettered webhook jobs pending retry.'
                        : 'No webhook or API sync events received yet.'}
                    </div>
                  ) : (
                    visibleEvents.map((evt) => (
                      <div
                        key={evt.eventId}
                        className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                      >
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex items-center gap-2 font-mono">
                            <span className="font-semibold text-black dark:text-white uppercase">
                              {evt.source}
                            </span>
                            {evt.status && evt.status !== 'PROCESSED' && (
                              <span
                                className={`text-[10px] font-semibold uppercase ${
                                  evt.status === 'DEAD_LETTER' || evt.status === 'FAILED'
                                    ? 'text-[#EF4444] dark:text-red-400'
                                    : 'text-amber-600 dark:text-amber-400'
                                }`}
                              >
                                {evt.status}
                                {evt.retryCount ? ` (x${evt.retryCount})` : ''}
                              </span>
                            )}
                            <span className="text-neutral-400">·</span>
                            <span className="text-neutral-600 dark:text-neutral-300 truncate">
                              {evt.summary}
                            </span>
                          </div>
                          <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                            {evt.topic} · {evt.signatureNote}
                          </div>
                          {evt.lastError && (
                            <div className="text-[11px] font-mono text-[#EF4444] dark:text-red-400 break-words">
                              Error: {evt.lastError}
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-2.5 shrink-0">
                          <span className="font-mono text-[11px] text-neutral-500 dark:text-neutral-400">
                            {new Date(evt.receivedAt).toLocaleTimeString()}
                          </span>
                          {(evt.status === 'DEAD_LETTER' || evt.status === 'FAILED') &&
                          canManageCredentials ? (
                            <button
                              type="button"
                              disabled={syncingSource === `retry_${evt.eventId}`}
                              onClick={() => handleRetryDeadLetterEvent(evt.eventId)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium border border-[#EF4444]/40 text-[#EF4444] dark:text-red-400 rounded hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                            >
                              <RefreshCw className="w-3 h-3" />
                              <span>Retry Job</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={syncingSource === `replay_${evt.eventId}`}
                              onClick={() => handleReplayEvent(evt.eventId)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] border border-neutral-200 dark:border-neutral-800 rounded hover:bg-neutral-50 dark:hover:bg-neutral-900 cursor-pointer"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>Replay</span>
                            </button>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </section>
            );
          })()}
        </div>
      </div>
    </div>
  );
};
