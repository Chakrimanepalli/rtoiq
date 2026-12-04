import crypto from 'node:crypto';
import { constantTimeEqual, hmacSha256Hex, sha256Hex } from './crypto.ts';
import { dispatchAlertEmail } from './emailService.ts';
import {
  calculateProrationCreditMinor,
  PLAN_RANK,
} from './entitlements.ts';
import { getServerConfig, type ServerConfig } from './env.ts';
import { calculateGstBreakdown, type GstTaxType } from './gst.ts';
import { logStructured } from './logger.ts';
import {
  getAmountMinorForPlan,
  normalizePlanId,
  SAAS_PLAN_CATALOG,
  type BillingCycle,
  type SaasPlanId,
} from './plansCatalog.ts';
import { getDataStore } from './store.ts';
import type { CreateGstInvoiceInput } from './storeMemory.ts';
import type {
  InvoiceLineItem,
  InvoicePartySnapshot,
  InvoiceRecord,
  SubscriptionRecord,
  TenantRecord,
} from './types.ts';

const EPHEMERAL_SANDBOX_SIGNING_SECRET = crypto.randomBytes(32).toString('hex');

export interface RazorpayCheckoutInitResult {
  mode: 'razorpay' | 'sandbox';
  kind: 'subscription' | 'order';
  keyId: string;
  subscriptionId: string;
  orderId: string;
  razorpayPlanId?: string;
  amountMinor: number;
  prorationCreditMinor: number;
  subtotalMinor: number;
  gstRatePercent: number;
  taxType: GstTaxType;
  cgstMinor: number;
  sgstMinor: number;
  igstMinor: number;
  taxAmountMinor: number;
  totalAmountMinor: number;
  netAmountMinor: number;
  currency: 'INR' | 'USD';
  planId: SaasPlanId;
  billingCycle: BillingCycle;
  receipt: string;
  reused?: boolean;
}

function buildSellerSnapshot(cfg: ServerConfig): InvoicePartySnapshot {
  return {
    legalName: cfg.billingTax.sellerLegalName || 'RTOIQ SaaS',
    address: cfg.billingTax.sellerAddress || '',
    stateCode: cfg.billingTax.sellerStateCode || '',
    gstin: cfg.billingTax.sellerGstin || '',
  };
}

function buildBuyerSnapshot(tenant: TenantRecord | null, fallbackEmail = ''): InvoicePartySnapshot {
  return {
    legalName: tenant?.legalName || tenant?.name || 'Customer Organization',
    billingAddress: tenant?.billingAddress || '',
    stateCode: tenant?.billingStateCode || '',
    stateName: tenant?.billingStateName || '',
    gstin: tenant?.gstin || '',
    pan: tenant?.pan || '',
    billingEmail: tenant?.billingEmail || fallbackEmail || '',
  };
}

function buildExactGstInvoicePayload(params: {
  cfg: ServerConfig;
  tenant: TenantRecord | null;
  tenantId: string;
  subscriptionId: string | null;
  planId: SaasPlanId;
  billingCycle: BillingCycle;
  subtotalMinor: number;
  taxRatePercent?: number;
  exactTotalMinor?: number;
  currency: string;
  documentType: 'INVOICE' | 'CREDIT_NOTE';
  relatedInvoiceId?: string | null;
  status: InvoiceRecord['status'];
  providerPaymentId: string;
  razorpaySubscriptionId?: string;
  razorpayOrderId?: string;
  paidAt: string | null;
  fallbackEmail?: string;
}): CreateGstInvoiceInput {
  const rate = params.taxRatePercent ?? params.cfg.billingTax.gstRatePercent;
  const computed = calculateGstBreakdown({
    subtotalMinor: params.subtotalMinor,
    gstRatePercent: rate,
    sellerStateCode: params.cfg.billingTax.sellerStateCode,
    customerStateCode: params.tenant?.billingStateCode,
    customerGstin: params.tenant?.gstin,
  });

  let subtotalMinor = computed.subtotalMinor;
  let taxAmountMinor = computed.taxAmountMinor;
  let cgstMinor = computed.cgstMinor;
  let sgstMinor = computed.sgstMinor;
  let igstMinor = computed.igstMinor;
  let totalAmountMinor = computed.totalAmountMinor;
  const taxType = computed.taxType;

  if (
    typeof params.exactTotalMinor === 'number' &&
    params.exactTotalMinor > 0 &&
    params.exactTotalMinor !== computed.totalAmountMinor
  ) {
    totalAmountMinor = Math.round(params.exactTotalMinor);
    if (rate > 0 && taxType !== 'NONE') {
      subtotalMinor = Math.round((totalAmountMinor * 100) / (100 + rate));
      taxAmountMinor = Math.max(0, totalAmountMinor - subtotalMinor);
      if (taxType === 'CGST_SGST') {
        cgstMinor = Math.floor(taxAmountMinor / 2);
        sgstMinor = taxAmountMinor - cgstMinor;
        igstMinor = 0;
      } else {
        cgstMinor = 0;
        sgstMinor = 0;
        igstMinor = taxAmountMinor;
      }
    } else {
      subtotalMinor = totalAmountMinor;
      taxAmountMinor = 0;
      cgstMinor = 0;
      sgstMinor = 0;
      igstMinor = 0;
    }
  }

  const planName = SAAS_PLAN_CATALOG[params.planId]?.name || params.planId;
  const desc =
    params.documentType === 'CREDIT_NOTE'
      ? `Credit Note — RTOIQ ${planName} Plan (${params.billingCycle})`
      : `RTOIQ ${planName} SaaS Subscription (${params.billingCycle})`;
  const lineItems: InvoiceLineItem[] = [
    {
      description: desc,
      sacCode: params.cfg.billingTax.sacCode,
      quantity: 1,
      unitPriceMinor: subtotalMinor,
      taxableMinor: subtotalMinor,
    },
  ];

  return {
    tenantId: params.tenantId,
    subscriptionId: params.subscriptionId,
    documentType: params.documentType,
    relatedInvoiceId: params.relatedInvoiceId ?? null,
    invoicePrefix: params.cfg.billingTax.invoicePrefix,
    planId: params.planId,
    billingCycle: params.billingCycle,
    subtotalMinor,
    taxRatePercent: rate,
    taxType,
    cgstMinor,
    sgstMinor,
    igstMinor,
    taxAmountMinor,
    amountMinor: totalAmountMinor,
    currency: params.currency,
    sacCode: params.cfg.billingTax.sacCode,
    lineItems,
    sellerSnapshot: buildSellerSnapshot(params.cfg),
    buyerSnapshot: buildBuyerSnapshot(params.tenant, params.fallbackEmail),
    status: params.status,
    providerPaymentId: params.providerPaymentId,
    razorpaySubscriptionId: params.razorpaySubscriptionId || '',
    razorpayOrderId: params.razorpayOrderId || '',
    paidAt: params.paidAt,
    storageDriver: params.cfg.backupStorageDriver,
  };
}

export function isSandboxModeAllowed(cfg: ServerConfig = getServerConfig()): boolean {
  return !cfg.isProd && process.env.NODE_ENV !== 'production';
}

export function isRazorpayLiveConfigured(): boolean {
  const cfg = getServerConfig();
  return Boolean(cfg.razorpayKeyId && cfg.razorpayKeySecret);
}

function getSandboxSigningSecret(): string {
  const cfg = getServerConfig();
  return cfg.encryptionKeyHexOrBase64 || EPHEMERAL_SANDBOX_SIGNING_SECRET;
}

export function signSandboxOrderToken(
  tenantId: string,
  providerId: string,
  planId: SaasPlanId,
  billingCycle: BillingCycle
): string {
  return hmacSha256Hex(
    `${tenantId}|${providerId}|${planId}|${billingCycle}`,
    getSandboxSigningSecret()
  );
}

export function resolveRazorpayPlanId(
  planId: SaasPlanId,
  billingCycle: BillingCycle,
  currency: 'INR' | 'USD',
  cfg: ServerConfig = getServerConfig()
): string {
  if (planId === 'FREE') return '';
  const key = `${planId}_${billingCycle}_${currency}` as keyof ServerConfig['razorpayPlans'];
  return String(cfg.razorpayPlans[key] || '').trim();
}

export function resolvePlanFromRazorpayPlanId(
  razorpayPlanId: string,
  cfg: ServerConfig = getServerConfig()
): { planId: SaasPlanId; billingCycle: BillingCycle } | null {
  const clean = String(razorpayPlanId || '').trim();
  if (!clean) return null;
  for (const [key, val] of Object.entries(cfg.razorpayPlans)) {
    if (val && val === clean) {
      const [planRaw, cycleRaw] = key.split('_');
      return {
        planId: normalizePlanId(planRaw),
        billingCycle: cycleRaw === 'ANNUAL' ? 'ANNUAL' : 'MONTHLY',
      };
    }
  }
  return null;
}

export async function createSubscriptionCheckoutOrder(params: {
  tenantId: string;
  tenantName: string;
  billingEmail: string;
  planId: SaasPlanId;
  billingCycle: BillingCycle;
  currency: 'INR' | 'USD';
  idempotencyKey?: string;
}): Promise<RazorpayCheckoutInitResult> {
  if (params.planId === 'FREE') {
    throw new Error('Free tier does not require checkout. Cancel paid subscription to downgrade.');
  }

  const cfg = getServerConfig();
  const store = getDataStore();
  const { subscription: currentSub } = await store.getSubscriptionAndEntitlements(params.tenantId);
  const tenant = await store.getTenantById(params.tenantId);

  const proration = calculateProrationCreditMinor({
    currentSub,
    targetPlanId: params.planId,
    targetBillingCycle: params.billingCycle,
    currency: params.currency,
  });

  if (proration.grossAmountMinor <= 0) {
    throw new Error('Invalid plan pricing amount.');
  }

  const tax = calculateGstBreakdown({
    subtotalMinor: proration.netAmountMinor,
    gstRatePercent: cfg.billingTax.gstRatePercent,
    sellerStateCode: cfg.billingTax.sellerStateCode,
    customerStateCode: tenant?.billingStateCode,
    customerGstin: tenant?.gstin,
  });

  const pendingReuse = await store.findPendingCheckoutSession(
    params.tenantId,
    params.planId,
    params.billingCycle,
    params.currency,
    params.idempotencyKey
  );
  if (pendingReuse) {
    const reusedSubtotal = Math.max(0, pendingReuse.amountMinor - pendingReuse.prorationCreditMinor);
    const reusedTax = calculateGstBreakdown({
      subtotalMinor: reusedSubtotal,
      gstRatePercent: cfg.billingTax.gstRatePercent,
      sellerStateCode: cfg.billingTax.sellerStateCode,
      customerStateCode: tenant?.billingStateCode,
      customerGstin: tenant?.gstin,
    });
    return {
      mode: pendingReuse.mode,
      kind: pendingReuse.kind,
      keyId: pendingReuse.mode === 'razorpay' ? cfg.razorpayKeyId : 'rzp_test_sandbox',
      subscriptionId: pendingReuse.providerSubscriptionId || pendingReuse.providerOrderId,
      orderId: pendingReuse.providerOrderId || pendingReuse.providerSubscriptionId,
      amountMinor: pendingReuse.amountMinor,
      prorationCreditMinor: pendingReuse.prorationCreditMinor,
      subtotalMinor: reusedTax.subtotalMinor,
      gstRatePercent: reusedTax.taxRatePercent,
      taxType: reusedTax.taxType,
      cgstMinor: reusedTax.cgstMinor,
      sgstMinor: reusedTax.sgstMinor,
      igstMinor: reusedTax.igstMinor,
      taxAmountMinor: reusedTax.taxAmountMinor,
      totalAmountMinor: reusedTax.totalAmountMinor,
      netAmountMinor: reusedTax.totalAmountMinor,
      currency: pendingReuse.currency,
      planId: pendingReuse.planId,
      billingCycle: pendingReuse.billingCycle,
      receipt: `rcpt_${params.tenantId.slice(0, 8)}_${pendingReuse.id.slice(0, 6)}`,
      reused: true,
    };
  }

  const receipt = `rcpt_${params.tenantId.slice(0, 8)}_${Date.now().toString(36)}`;

  if (cfg.razorpayKeyId && cfg.razorpayKeySecret) {
    const razorpayPlanId = resolveRazorpayPlanId(
      params.planId,
      params.billingCycle,
      params.currency,
      cfg
    );
    if (!razorpayPlanId) {
      const envName = `RAZORPAY_PLAN_${params.planId}_${params.billingCycle}${
        params.currency === 'USD' ? '_USD' : ''
      }`;
      throw new Error(`Razorpay plan ID is not configured (${envName}).`);
    }

    const basic = Buffer.from(`${cfg.razorpayKeyId}:${cfg.razorpayKeySecret}`).toString('base64');
    const resp = await fetch('https://api.razorpay.com/v1/subscriptions', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basic}`,
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(10_000),
      body: JSON.stringify({
        plan_id: razorpayPlanId,
        total_count: params.billingCycle === 'ANNUAL' ? 10 : 120,
        customer_notify: 1,
        notes: {
          tenantId: params.tenantId,
          planId: params.planId,
          billingCycle: params.billingCycle,
          currency: params.currency,
          billingEmail: params.billingEmail,
          prorationCreditMinor: String(proration.prorationCreditMinor),
          subtotalMinor: String(tax.subtotalMinor),
          taxAmountMinor: String(tax.taxAmountMinor),
          taxType: tax.taxType,
        },
      }),
    });

    const data = (await resp.json().catch(() => ({}))) as {
      id?: string;
      error?: { description?: string };
    };
    if (!resp.ok || !data.id) {
      throw new Error(
        data.error?.description ||
          `Razorpay subscription creation failed with HTTP ${resp.status}.`
      );
    }

    await store.createOrReuseCheckoutSession({
      tenantId: params.tenantId,
      planId: params.planId,
      billingCycle: params.billingCycle,
      currency: params.currency,
      mode: 'razorpay',
      kind: 'subscription',
      providerSubscriptionId: data.id,
      providerOrderId: '',
      amountMinor: proration.grossAmountMinor,
      prorationCreditMinor: proration.prorationCreditMinor,
      netAmountMinor: tax.totalAmountMinor,
      idempotencyKey: params.idempotencyKey,
    });

    return {
      mode: 'razorpay',
      kind: 'subscription',
      keyId: cfg.razorpayKeyId,
      subscriptionId: data.id,
      orderId: data.id,
      razorpayPlanId,
      amountMinor: proration.grossAmountMinor,
      prorationCreditMinor: proration.prorationCreditMinor,
      subtotalMinor: tax.subtotalMinor,
      gstRatePercent: tax.taxRatePercent,
      taxType: tax.taxType,
      cgstMinor: tax.cgstMinor,
      sgstMinor: tax.sgstMinor,
      igstMinor: tax.igstMinor,
      taxAmountMinor: tax.taxAmountMinor,
      totalAmountMinor: tax.totalAmountMinor,
      netAmountMinor: tax.totalAmountMinor,
      currency: params.currency,
      planId: params.planId,
      billingCycle: params.billingCycle,
      receipt,
      reused: false,
    };
  }

  if (!isSandboxModeAllowed(cfg)) {
    throw new Error(
      'Payment gateway (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET) is not configured in production.'
    );
  }

  const sandboxSubId = `sub_sbx_${crypto.randomBytes(8).toString('hex')}`;
  await store.createOrReuseCheckoutSession({
    tenantId: params.tenantId,
    planId: params.planId,
    billingCycle: params.billingCycle,
    currency: params.currency,
    mode: 'sandbox',
    kind: 'subscription',
    providerSubscriptionId: sandboxSubId,
    providerOrderId: sandboxSubId,
    amountMinor: proration.grossAmountMinor,
    prorationCreditMinor: proration.prorationCreditMinor,
    netAmountMinor: tax.totalAmountMinor,
    idempotencyKey: params.idempotencyKey,
  });

  return {
    mode: 'sandbox',
    kind: 'subscription',
    keyId: 'rzp_test_sandbox',
    subscriptionId: sandboxSubId,
    orderId: sandboxSubId,
    amountMinor: proration.grossAmountMinor,
    prorationCreditMinor: proration.prorationCreditMinor,
    subtotalMinor: tax.subtotalMinor,
    gstRatePercent: tax.taxRatePercent,
    taxType: tax.taxType,
    cgstMinor: tax.cgstMinor,
    sgstMinor: tax.sgstMinor,
    igstMinor: tax.igstMinor,
    taxAmountMinor: tax.taxAmountMinor,
    totalAmountMinor: tax.totalAmountMinor,
    netAmountMinor: tax.totalAmountMinor,
    currency: params.currency,
    planId: params.planId,
    billingCycle: params.billingCycle,
    receipt,
    reused: false,
  };
}

export const createRazorpaySubscriptionCheckout = createSubscriptionCheckoutOrder;

export async function verifyAndActivateCheckout(params: {
  tenantId: string;
  actorUserId: string;
  actorLabel: string;
  requestId?: string;
  planId: SaasPlanId;
  billingCycle: BillingCycle;
  currency: 'INR' | 'USD';
  razorpayOrderId?: string;
  razorpaySubscriptionId?: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
}): Promise<{ subscription: SubscriptionRecord; invoice: InvoiceRecord }> {
  const cfg = getServerConfig();
  const store = getDataStore();

  const subId = String(params.razorpaySubscriptionId || '').trim();
  const orderId = String(params.razorpayOrderId || '').trim();
  const providerRef = subId || orderId;
  if (!providerRef) {
    throw new Error('Either razorpaySubscriptionId or razorpayOrderId is required.');
  }

  const existingSession = await store.getCheckoutSessionByProviderId(providerRef);
  if (existingSession && existingSession.tenantId !== params.tenantId) {
    throw new Error(
      'Cross-tenant checkout activation rejected: payment session belongs to a different organization.'
    );
  }

  const isSandboxRef =
    providerRef.startsWith('order_sbx_') || providerRef.startsWith('sub_sbx_');

  if (isSandboxRef) {
    if (!isSandboxModeAllowed(cfg)) {
      throw new Error('Sandbox checkout signatures are rejected in production.');
    }
    const expectedSandbox = signSandboxOrderToken(
      params.tenantId,
      providerRef,
      params.planId,
      params.billingCycle
    );
    if (!constantTimeEqual(params.razorpaySignature, expectedSandbox)) {
      throw new Error('Invalid sandbox payment signature.');
    }
  } else {
    if (!cfg.razorpayKeySecret) {
      throw new Error('RAZORPAY_KEY_SECRET is not configured on the server.');
    }
    const signaturePayload = subId
      ? `${params.razorpayPaymentId}|${subId}`
      : `${orderId}|${params.razorpayPaymentId}`;
    const expected = hmacSha256Hex(signaturePayload, cfg.razorpayKeySecret);
    if (!constantTimeEqual(params.razorpaySignature, expected)) {
      throw new Error('Invalid Razorpay payment signature.');
    }
  }

  const resolvedPlanId = existingSession?.planId || params.planId;
  const resolvedCycle = existingSession?.billingCycle || params.billingCycle;
  const resolvedCurrency = existingSession?.currency || params.currency;
  const subtotalMinor = existingSession
    ? Math.max(0, existingSession.amountMinor - existingSession.prorationCreditMinor)
    : getAmountMinorForPlan(resolvedPlanId, resolvedCycle, resolvedCurrency);

  const tenant = await store.getTenantById(params.tenantId);
  const gst = calculateGstBreakdown({
    subtotalMinor,
    gstRatePercent: cfg.billingTax.gstRatePercent,
    sellerStateCode: cfg.billingTax.sellerStateCode,
    customerStateCode: tenant?.billingStateCode,
    customerGstin: tenant?.gstin,
  });

  const providerEventId = `verify_${params.razorpayPaymentId || providerRef}`;
  const evt = await store.recordPaymentEventIdempotent({
    tenantId: params.tenantId,
    provider: 'razorpay',
    providerEventId,
    eventType: 'checkout.verified',
    providerPaymentId: params.razorpayPaymentId,
    providerOrderId: orderId,
    providerSubscriptionId: subId,
    amountMinor: gst.totalAmountMinor,
    currency: resolvedCurrency,
    signatureVerified: true,
    status: 'PROCESSED',
  });

  if (!evt.inserted) {
    const existing = await store.getSubscriptionAndEntitlements(params.tenantId);
    const existingByPayment = params.razorpayPaymentId
      ? await store.findInvoiceByPaymentId(params.tenantId, params.razorpayPaymentId)
      : null;
    const invoices = await store.listInvoices(params.tenantId);
    const matched = existingByPayment || invoices[0];
    if (!matched) {
      throw new Error('Verified payment record missing existing invoice.');
    }
    return {
      subscription: existing.subscription,
      invoice: matched,
    };
  }

  if (existingSession) {
    await store.completeCheckoutSession(existingSession.id);
  }

  const subscription = await store.activateSubscriptionPlan({
    tenantId: params.tenantId,
    planId: resolvedPlanId,
    billingCycle: resolvedCycle,
    status: 'ACTIVE',
    providerOrderId: orderId,
    providerSubscriptionId: subId,
    graceEndsIso: null,
    cancelAtPeriodEnd: false,
    canceledAtIso: null,
    scheduledPlanId: null,
    scheduledBillingCycle: null,
    lastBillingEventAtIso: new Date().toISOString(),
    lastBillingEventType: 'checkout.verified',
  });

  const paidAtIso = new Date().toISOString();
  const invoiceInput = buildExactGstInvoicePayload({
    cfg,
    tenant,
    tenantId: params.tenantId,
    subscriptionId: subscription.id,
    planId: resolvedPlanId,
    billingCycle: resolvedCycle,
    subtotalMinor: gst.subtotalMinor,
    currency: resolvedCurrency,
    documentType: 'INVOICE',
    status: 'PAID',
    providerPaymentId: params.razorpayPaymentId,
    razorpaySubscriptionId: subId,
    razorpayOrderId: orderId,
    paidAt: paidAtIso,
    fallbackEmail: params.actorLabel,
  });

  const invoice = await store.createInvoice(invoiceInput);

  await store.recordAuditLog({
    tenantId: params.tenantId,
    workspaceId: null,
    actorUserId: params.actorUserId,
    actorLabel: params.actorLabel,
    actorRole: 'OWNER',
    action: 'billing.subscription.activated',
    resourceType: 'subscription',
    resourceId: subscription.id,
    detail: `Activated ${SAAS_PLAN_CATALOG[resolvedPlanId].name} (${resolvedCycle}) via ${
      isSandboxRef ? 'sandbox' : 'razorpay'
    } · Invoice ${invoice.invoiceNumber}`,
    ipHash: '',
    requestId: params.requestId || '',
  });

  return { subscription, invoice };
}

function unixSecondsToIso(val: unknown): string | undefined {
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0) return undefined;
  return new Date(num * 1000).toISOString();
}

export async function processRazorpayWebhook(params: {
  rawBody: Buffer | undefined;
  signatureHeader: string | undefined;
  payload: Record<string, unknown>;
  eventIdHeader?: string;
}): Promise<{
  status: number;
  body: Record<string, unknown>;
}> {
  const cfg = getServerConfig();
  const secret = cfg.razorpayWebhookSecret;

  if (!secret) {
    if (cfg.webhooksFailClosed || cfg.isProd) {
      return {
        status: 503,
        body: { error: 'RAZORPAY_WEBHOOK_SECRET must be configured in this environment.' },
      };
    }
  } else {
    if (!params.rawBody || !params.signatureHeader) {
      return { status: 401, body: { error: 'Missing X-Razorpay-Signature header or raw body.' } };
    }
    const expected = hmacSha256Hex(params.rawBody, secret);
    if (!constantTimeEqual(params.signatureHeader.trim(), expected)) {
      logStructured('warn', 'billing.webhook.invalid_signature', {});
      return { status: 401, body: { error: 'Invalid Razorpay webhook signature.' } };
    }
  }

  const eventType = String(params.payload.event || '').trim();
  const payloadObj = (params.payload.payload as Record<string, unknown> | undefined) || {};
  const paymentEntity =
    ((payloadObj.payment as Record<string, unknown> | undefined)?.entity as
      | Record<string, unknown>
      | undefined) || {};
  const orderEntity =
    ((payloadObj.order as Record<string, unknown> | undefined)?.entity as
      | Record<string, unknown>
      | undefined) || {};
  const subEntity =
    ((payloadObj.subscription as Record<string, unknown> | undefined)?.entity as
      | Record<string, unknown>
      | undefined) || {};
  const refundEntity =
    ((payloadObj.refund as Record<string, unknown> | undefined)?.entity as
      | Record<string, unknown>
      | undefined) || {};

  const notes = (subEntity.notes ||
    paymentEntity.notes ||
    orderEntity.notes ||
    refundEntity.notes ||
    {}) as Record<string, unknown>;

  const paymentId = String(paymentEntity.id || refundEntity.payment_id || '');
  const orderId = String(paymentEntity.order_id || orderEntity.id || '');
  const subscriptionId = String(
    subEntity.id || paymentEntity.subscription_id || ''
  ).trim();
  const customerId = String(subEntity.customer_id || paymentEntity.customer_id || '').trim();
  const amountMinor = Number(
    paymentEntity.amount || orderEntity.amount || refundEntity.amount || 0
  );
  const currency = String(
    paymentEntity.currency || orderEntity.currency || refundEntity.currency || 'INR'
  ).toUpperCase();

  const store = getDataStore();
  const notesTenantId = String(notes.tenantId || '').trim() || null;
  const subMatch = await store.findSubscriptionByProviderId(subscriptionId, orderId);
  const sessionMatch = !subMatch
    ? await store.getCheckoutSessionByProviderId(subscriptionId || orderId)
    : null;

  const matchedTenantId = subMatch?.tenantId || sessionMatch?.tenantId || null;
  if (notesTenantId && matchedTenantId && notesTenantId !== matchedTenantId) {
    logStructured('warn', 'billing.webhook.cross_tenant_mismatch', {
      eventType,
      notesTenantId,
      matchedTenantId,
    });
    return {
      status: 403,
      body: { error: 'Webhook tenant note does not match provider subscription owner.' },
    };
  }
  const tenantId = matchedTenantId || notesTenantId;

  const providerEventId =
    String(params.eventIdHeader || params.payload.id || '').trim() ||
    `rzp_${eventType || 'evt'}_${sha256Hex(
      params.rawBody ? params.rawBody : JSON.stringify(params.payload)
    ).slice(0, 24)}`;

  const dedupe = await store.recordPaymentEventIdempotent({
    tenantId,
    provider: 'razorpay',
    providerEventId,
    eventType: eventType || 'unknown',
    providerPaymentId: paymentId,
    providerOrderId: orderId,
    providerSubscriptionId: subscriptionId,
    amountMinor,
    currency,
    signatureVerified: Boolean(secret),
    status: 'PROCESSED',
  });

  if (!dedupe.inserted) {
    return { status: 200, body: { ok: true, duplicate: true, eventId: providerEventId } };
  }

  if (tenantId) {
    const existingState = await store.getSubscriptionAndEntitlements(tenantId);
    const existingSub = existingState.subscription;

    const eventCreatedAtIso =
      unixSecondsToIso(params.payload.created_at) || new Date().toISOString();
    const eventCreatedAtMs = Date.parse(eventCreatedAtIso);
    const lastAppliedMs = existingSub.lastBillingEventAt
      ? Date.parse(existingSub.lastBillingEventAt)
      : NaN;

    if (Number.isFinite(lastAppliedMs) && eventCreatedAtMs < lastAppliedMs) {
      await store.recordAuditLog({
        tenantId,
        workspaceId: null,
        actorUserId: null,
        actorLabel: 'razorpay_webhook',
        actorRole: 'SYSTEM',
        action: 'billing.webhook.stale_ignored',
        resourceType: 'payment_event',
        resourceId: dedupe.event.id,
        detail: `Ignored out-of-order ${eventType} (${eventCreatedAtIso} < ${existingSub.lastBillingEventAt})`,
        ipHash: '',
        requestId: providerEventId,
      });
      return {
        status: 200,
        body: { ok: true, staleIgnored: true, eventId: providerEventId },
      };
    }

    const planByRzpId = resolvePlanFromRazorpayPlanId(String(subEntity.plan_id || ''), cfg);
    const notesPlanId = notes.planId ? normalizePlanId(notes.planId) : 'FREE';
    const resolvedPlanId: SaasPlanId =
      notesPlanId !== 'FREE'
        ? notesPlanId
        : planByRzpId?.planId && planByRzpId.planId !== 'FREE'
        ? planByRzpId.planId
        : existingSub.planId;
    const resolvedCycle: BillingCycle =
      String(notes.billingCycle || '').toUpperCase() === 'ANNUAL'
        ? 'ANNUAL'
        : String(notes.billingCycle || '').toUpperCase() === 'MONTHLY'
        ? 'MONTHLY'
        : planByRzpId?.billingCycle || existingSub.billingCycle;

    const periodStartIso =
      unixSecondsToIso(subEntity.current_start) || existingSub.currentPeriodStart;
    const defaultPeriodMs = (resolvedCycle === 'ANNUAL' ? 365 : 30) * 24 * 60 * 60 * 1000;
    const periodEndIso =
      unixSecondsToIso(subEntity.current_end) ||
      new Date(Date.now() + defaultPeriodMs).toISOString();

    // A free trial is never cut short, or stretched with a payment grace window, by an unpaid or
    // abandoned upgrade attempt. Only a successful payment (authenticated / charged / paid) replaces it.
    const trialPreservedEvents = [
      'payment.failed',
      'subscription.pending',
      'subscription.halted',
      'subscription.cancelled',
      'subscription.canceled',
      'subscription.completed',
    ];
    if (existingSub.status === 'TRIALING' && trialPreservedEvents.includes(eventType)) {
      await store.activateSubscriptionPlan({
        tenantId,
        planId: existingSub.planId,
        billingCycle: existingSub.billingCycle,
        status: 'TRIALING',
        providerCustomerId: customerId || existingSub.providerCustomerId,
        providerSubscriptionId: subscriptionId || existingSub.providerSubscriptionId,
        providerOrderId: orderId || existingSub.providerOrderId,
        periodStartIso: existingSub.currentPeriodStart,
        periodEndIso: existingSub.currentPeriodEnd,
        graceEndsIso: null,
        cancelAtPeriodEnd: false,
        canceledAtIso: null,
        scheduledPlanId: null,
        scheduledBillingCycle: null,
        lastBillingEventAtIso: eventCreatedAtIso,
        lastBillingEventType: eventType,
      });
    } else if (eventType === 'subscription.authenticated') {
      const keepActive =
        existingSub.status === 'ACTIVE' &&
        existingSub.planId !== 'FREE' &&
        (!subscriptionId ||
          !existingSub.providerSubscriptionId ||
          existingSub.providerSubscriptionId === subscriptionId);
      await store.activateSubscriptionPlan({
        tenantId,
        planId: resolvedPlanId,
        billingCycle: resolvedCycle,
        status: keepActive ? 'ACTIVE' : 'AUTHENTICATED',
        providerCustomerId: customerId || existingSub.providerCustomerId,
        providerSubscriptionId: subscriptionId || existingSub.providerSubscriptionId,
        providerOrderId: orderId || existingSub.providerOrderId,
        periodStartIso: keepActive ? existingSub.currentPeriodStart : periodStartIso,
        periodEndIso: keepActive ? existingSub.currentPeriodEnd : periodEndIso,
        graceEndsIso: existingSub.gracePeriodEndsAt,
        cancelAtPeriodEnd: keepActive ? existingSub.cancelAtPeriodEnd : false,
        lastBillingEventAtIso: eventCreatedAtIso,
        lastBillingEventType: eventType,
      });
    } else if (
      eventType === 'subscription.activated' ||
      eventType === 'subscription.charged' ||
      eventType === 'payment.captured' ||
      eventType === 'order.paid'
    ) {
      if (resolvedPlanId !== 'FREE') {
        const sub = await store.activateSubscriptionPlan({
          tenantId,
          planId: resolvedPlanId,
          billingCycle: resolvedCycle,
          status: 'ACTIVE',
          providerCustomerId: customerId || existingSub.providerCustomerId,
          providerSubscriptionId: subscriptionId || existingSub.providerSubscriptionId,
          providerOrderId: orderId || existingSub.providerOrderId,
          periodStartIso:
            unixSecondsToIso(subEntity.current_start) || new Date().toISOString(),
          periodEndIso,
          graceEndsIso: null,
          cancelAtPeriodEnd: false,
          canceledAtIso: null,
          scheduledPlanId: null,
          scheduledBillingCycle: null,
          lastBillingEventAtIso: eventCreatedAtIso,
          lastBillingEventType: eventType,
        });

        const shouldCreateInvoice =
          eventType === 'subscription.charged' ||
          eventType === 'payment.captured' ||
          eventType === 'order.paid' ||
          Boolean(paymentId);

        if (shouldCreateInvoice) {
          const tenant = await store.getTenantById(tenantId);
          const resolvedCurrency = currency === 'USD' ? 'USD' : 'INR';
          const planBase = getAmountMinorForPlan(resolvedPlanId, resolvedCycle, resolvedCurrency);
          const notesSubtotal = Number(notes.subtotalMinor);
          const rate = cfg.billingTax.gstRatePercent;
          const expectedInclusiveForPlan = planBase + Math.round((planBase * rate) / 100);

          let invoiceSubtotal = planBase;
          let exactTotalMinor: number | undefined;
          if (Number.isFinite(notesSubtotal) && notesSubtotal > 0) {
            invoiceSubtotal = Math.round(notesSubtotal);
          } else if (amountMinor > 0) {
            if (amountMinor === expectedInclusiveForPlan) {
              invoiceSubtotal = planBase;
            } else {
              exactTotalMinor = amountMinor;
            }
          }

          const invoiceInput = buildExactGstInvoicePayload({
            cfg,
            tenant,
            tenantId,
            subscriptionId: sub.id,
            planId: resolvedPlanId,
            billingCycle: resolvedCycle,
            subtotalMinor: invoiceSubtotal,
            exactTotalMinor,
            currency: resolvedCurrency,
            documentType: 'INVOICE',
            status: 'PAID',
            providerPaymentId: paymentId,
            razorpaySubscriptionId: subscriptionId,
            razorpayOrderId: orderId,
            paidAt: new Date().toISOString(),
          });

          const createdInvoice = await store.createInvoice(invoiceInput);

          if (eventType === 'subscription.charged' && tenant?.billingEmail) {
            const pdfData = await store.getInvoicePdfBuffer(tenantId, createdInvoice.id);
            const safeFilename = `${createdInvoice.invoiceNumber.replace(/[^A-Za-z0-9_-]/g, '_')}.pdf`;
            const totalText = `${createdInvoice.currency} ${(createdInvoice.amountMinor / 100).toFixed(2)}`;
            const deliveryDraft = await dispatchAlertEmail({
              tenantId,
              recipients: [tenant.billingEmail],
              subject: `RTOIQ Tax Invoice ${createdInvoice.invoiceNumber}`,
              title: `GST Tax Invoice ${createdInvoice.invoiceNumber}`,
              message: `Thank you for your RTOIQ ${SAAS_PLAN_CATALOG[resolvedPlanId].name} (${resolvedCycle}) renewal payment of ${totalText} (incl. GST). Your PDF tax invoice is attached.`,
              severity: 'info',
              category: 'billing_invoice',
              storeName: tenant.legalName || tenant.name,
              triggeredBy: 'Razorpay Subscription Billing',
              attachments: pdfData
                ? [
                    {
                      filename: safeFilename,
                      content: pdfData.pdfBuffer,
                      contentType: 'application/pdf',
                    },
                  ]
                : undefined,
            });
            await store.recordEmailDelivery(deliveryDraft);
            await store.markInvoiceEmailed(tenantId, createdInvoice.id);
          }
        }
      }
    } else if (eventType === 'payment.failed' || eventType === 'subscription.pending') {
      const graceEndsIso =
        existingSub.gracePeriodEndsAt ||
        new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      await store.activateSubscriptionPlan({
        tenantId,
        planId: existingSub.planId !== 'FREE' ? existingSub.planId : resolvedPlanId,
        billingCycle: existingSub.billingCycle || resolvedCycle,
        status: eventType === 'subscription.pending' ? 'PENDING' : 'GRACE_PERIOD',
        providerCustomerId: customerId || existingSub.providerCustomerId,
        providerSubscriptionId: subscriptionId || existingSub.providerSubscriptionId,
        providerOrderId: orderId || existingSub.providerOrderId,
        periodStartIso: existingSub.currentPeriodStart,
        periodEndIso: existingSub.currentPeriodEnd,
        graceEndsIso,
        cancelAtPeriodEnd: existingSub.cancelAtPeriodEnd,
        canceledAtIso: existingSub.canceledAt,
        lastBillingEventAtIso: eventCreatedAtIso,
        lastBillingEventType: eventType,
      });
    } else if (eventType === 'subscription.halted') {
      await store.activateSubscriptionPlan({
        tenantId,
        planId: 'FREE',
        billingCycle: existingSub.billingCycle || resolvedCycle,
        status: 'HALTED',
        providerCustomerId: customerId || existingSub.providerCustomerId,
        providerSubscriptionId: subscriptionId || existingSub.providerSubscriptionId,
        providerOrderId: orderId || existingSub.providerOrderId,
        periodStartIso: existingSub.currentPeriodStart,
        periodEndIso: existingSub.currentPeriodEnd,
        graceEndsIso: null,
        cancelAtPeriodEnd: false,
        lastBillingEventAtIso: eventCreatedAtIso,
        lastBillingEventType: eventType,
      });
    } else if (
      eventType === 'subscription.cancelled' ||
      eventType === 'subscription.canceled'
    ) {
      const atCycleEnd =
        subEntity.cancel_at_cycle_end === true ||
        subEntity.cancel_at_cycle_end === 1 ||
        String(notes.cancelAtPeriodEnd || '') === 'true';
      if (atCycleEnd && existingSub.planId !== 'FREE') {
        await store.activateSubscriptionPlan({
          tenantId,
          planId: existingSub.planId,
          billingCycle: existingSub.billingCycle,
          status: 'ACTIVE',
          providerCustomerId: customerId || existingSub.providerCustomerId,
          providerSubscriptionId: subscriptionId || existingSub.providerSubscriptionId,
          providerOrderId: orderId || existingSub.providerOrderId,
          periodStartIso: existingSub.currentPeriodStart,
          periodEndIso: existingSub.currentPeriodEnd,
          graceEndsIso: null,
          cancelAtPeriodEnd: true,
          canceledAtIso: new Date().toISOString(),
          scheduledPlanId: 'FREE',
          lastBillingEventAtIso: eventCreatedAtIso,
          lastBillingEventType: eventType,
        });
      } else {
        await store.activateSubscriptionPlan({
          tenantId,
          planId: 'FREE',
          billingCycle: existingSub.billingCycle,
          status: 'CANCELED',
          providerCustomerId: customerId || existingSub.providerCustomerId,
          providerSubscriptionId: subscriptionId || existingSub.providerSubscriptionId,
          providerOrderId: orderId || existingSub.providerOrderId,
          periodStartIso: existingSub.currentPeriodStart,
          periodEndIso: existingSub.currentPeriodEnd,
          graceEndsIso: null,
          cancelAtPeriodEnd: false,
          canceledAtIso: new Date().toISOString(),
          lastBillingEventAtIso: eventCreatedAtIso,
          lastBillingEventType: eventType,
        });
      }
    } else if (eventType === 'subscription.completed') {
      await store.activateSubscriptionPlan({
        tenantId,
        planId: 'FREE',
        billingCycle: existingSub.billingCycle,
        status: 'COMPLETED',
        providerCustomerId: customerId || existingSub.providerCustomerId,
        providerSubscriptionId: subscriptionId || existingSub.providerSubscriptionId,
        providerOrderId: orderId || existingSub.providerOrderId,
        periodStartIso: existingSub.currentPeriodStart,
        periodEndIso: existingSub.currentPeriodEnd,
        graceEndsIso: null,
        cancelAtPeriodEnd: false,
        lastBillingEventAtIso: eventCreatedAtIso,
        lastBillingEventType: eventType,
      });
    } else if (eventType === 'refund.processed' || eventType === 'refund.created') {
      const tenant = await store.getTenantById(tenantId);
      const origInv = paymentId
        ? await store.findInvoiceByPaymentId(tenantId, paymentId)
        : null;
      if (paymentId) {
        await store.markInvoiceRefundedByPaymentId(tenantId, paymentId);
      }

      const cnPlanId = origInv?.planId || (existingSub.planId !== 'FREE' ? existingSub.planId : resolvedPlanId);
      const cnCycle = origInv?.billingCycle || existingSub.billingCycle || resolvedCycle;
      const cnCurrency = origInv?.currency || (currency === 'USD' ? 'USD' : 'INR');
      const cnTotal =
        amountMinor > 0
          ? origInv
            ? Math.min(amountMinor, origInv.amountMinor)
            : amountMinor
          : origInv?.amountMinor || getAmountMinorForPlan(cnPlanId, cnCycle, cnCurrency === 'USD' ? 'USD' : 'INR');

      const creditNoteInput = buildExactGstInvoicePayload({
        cfg,
        tenant,
        tenantId,
        subscriptionId: origInv?.subscriptionId ?? existingSub.id,
        planId: cnPlanId,
        billingCycle: cnCycle,
        subtotalMinor: origInv?.subtotalMinor ?? cnTotal,
        taxRatePercent: origInv?.taxRatePercent ?? cfg.billingTax.gstRatePercent,
        exactTotalMinor: cnTotal,
        currency: cnCurrency,
        documentType: 'CREDIT_NOTE',
        relatedInvoiceId: origInv?.id ?? null,
        status: 'PAID',
        providerPaymentId: String(refundEntity.id || '') || (paymentId ? `refund_${paymentId}` : ''),
        razorpaySubscriptionId: origInv?.razorpaySubscriptionId || subscriptionId,
        razorpayOrderId: origInv?.razorpayOrderId || orderId,
        paidAt: new Date().toISOString(),
      });
      await store.createInvoice(creditNoteInput);
      await store.cancelSubscription(tenantId, true);
    }

    await store.recordAuditLog({
      tenantId,
      workspaceId: null,
      actorUserId: null,
      actorLabel: 'razorpay_webhook',
      actorRole: 'SYSTEM',
      action: `billing.webhook.${eventType || 'event'}`,
      resourceType: 'payment_event',
      resourceId: dedupe.event.id,
      detail: `Processed ${eventType} (${currency} ${(amountMinor / 100).toFixed(2)})`,
      ipHash: '',
      requestId: providerEventId,
    });
  }

  return { status: 200, body: { ok: true, eventId: providerEventId } };
}

export async function cancelTenantSubscription(params: {
  tenantId: string;
  immediate: boolean;
  actorUserId: string;
  actorLabel: string;
  requestId?: string;
}): Promise<SubscriptionRecord> {
  const cfg = getServerConfig();
  const store = getDataStore();
  const { subscription: current } = await store.getSubscriptionAndEntitlements(params.tenantId);

  if (
    cfg.razorpayKeyId &&
    cfg.razorpayKeySecret &&
    current.providerSubscriptionId &&
    !current.providerSubscriptionId.startsWith('sub_sbx_')
  ) {
    const basic = Buffer.from(`${cfg.razorpayKeyId}:${cfg.razorpayKeySecret}`).toString('base64');
    await fetch(
      `https://api.razorpay.com/v1/subscriptions/${encodeURIComponent(
        current.providerSubscriptionId
      )}/cancel`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${basic}`,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(10_000),
        body: JSON.stringify({ cancel_at_cycle_end: params.immediate ? 0 : 1 }),
      }
    ).catch(() => null);
  }

  const updated = await store.cancelSubscription(params.tenantId, params.immediate);
  await store.recordAuditLog({
    tenantId: params.tenantId,
    workspaceId: null,
    actorUserId: params.actorUserId,
    actorLabel: params.actorLabel,
    actorRole: 'OWNER',
    action: 'billing.subscription.canceled',
    resourceType: 'subscription',
    resourceId: updated.id,
    detail: params.immediate
      ? 'Canceled immediately to FREE'
      : 'Scheduled cancel at current period end',
    ipHash: '',
    requestId: params.requestId || '',
  });
  return updated;
}

export async function resumeTenantSubscription(params: {
  tenantId: string;
  actorUserId: string;
  actorLabel: string;
  requestId?: string;
}): Promise<SubscriptionRecord> {
  const store = getDataStore();
  const updated = await store.resumeSubscription(params.tenantId);
  await store.recordAuditLog({
    tenantId: params.tenantId,
    workspaceId: null,
    actorUserId: params.actorUserId,
    actorLabel: params.actorLabel,
    actorRole: 'OWNER',
    action: 'billing.subscription.resumed',
    resourceType: 'subscription',
    resourceId: updated.id,
    detail: `Resumed ${SAAS_PLAN_CATALOG[updated.planId].name} subscription renewal`,
    ipHash: '',
    requestId: params.requestId || '',
  });
  return updated;
}

export async function changeTenantSubscriptionPlan(params: {
  tenantId: string;
  tenantName: string;
  billingEmail: string;
  targetPlanId: SaasPlanId;
  billingCycle: BillingCycle;
  currency: 'INR' | 'USD';
  actorUserId: string;
  actorLabel: string;
  requestId?: string;
  idempotencyKey?: string;
}): Promise<
  | {
      action: 'scheduled_downgrade';
      subscription: SubscriptionRecord;
      effectiveAt: string;
      prorationPolicy: string;
    }
  | {
      action: 'checkout_required';
      checkout: RazorpayCheckoutInitResult;
      sandboxSignature?: string;
      prorationPolicy: string;
    }
> {
  const store = getDataStore();
  const cfg = getServerConfig();
  const { subscription: currentSub, entitlements } = await store.getSubscriptionAndEntitlements(
    params.tenantId
  );

  if (params.targetPlanId === 'FREE') {
    const updated = await cancelTenantSubscription({
      tenantId: params.tenantId,
      immediate: false,
      actorUserId: params.actorUserId,
      actorLabel: params.actorLabel,
      requestId: params.requestId,
    });
    return {
      action: 'scheduled_downgrade',
      subscription: updated,
      effectiveAt: updated.currentPeriodEnd,
      prorationPolicy:
        'Downgrades take effect at the end of your current billing period with full access retained until then.',
    };
  }

  if (
    entitlements.planId !== 'FREE' &&
    PLAN_RANK[params.targetPlanId] < PLAN_RANK[entitlements.planId]
  ) {
    const updated = await store.schedulePlanChange(
      params.tenantId,
      params.targetPlanId,
      params.billingCycle
    );
    await store.recordAuditLog({
      tenantId: params.tenantId,
      workspaceId: null,
      actorUserId: params.actorUserId,
      actorLabel: params.actorLabel,
      actorRole: 'OWNER',
      action: 'billing.subscription.downgrade_scheduled',
      resourceType: 'subscription',
      resourceId: currentSub.id,
      detail: `Scheduled downgrade to ${params.targetPlanId} (${params.billingCycle}) on ${updated.currentPeriodEnd}`,
      ipHash: '',
      requestId: params.requestId || '',
    });
    return {
      action: 'scheduled_downgrade',
      subscription: updated,
      effectiveAt: updated.currentPeriodEnd,
      prorationPolicy:
        'Downgrades take effect at the end of your current billing period; no mid-cycle partial refunds are issued.',
    };
  }

  const checkout = await createSubscriptionCheckoutOrder({
    tenantId: params.tenantId,
    tenantName: params.tenantName,
    billingEmail: params.billingEmail,
    planId: params.targetPlanId,
    billingCycle: params.billingCycle,
    currency: params.currency,
    idempotencyKey: params.idempotencyKey,
  });

  const sandboxSignature =
    checkout.mode === 'sandbox' && isSandboxModeAllowed(cfg)
      ? signSandboxOrderToken(
          params.tenantId,
          checkout.subscriptionId,
          checkout.planId,
          checkout.billingCycle
        )
      : undefined;

  return {
    action: 'checkout_required',
    checkout,
    ...(sandboxSignature ? { sandboxSignature } : {}),
    prorationPolicy:
      'Upgrades take effect immediately with pro-rata credit applied for unused days in your active billing cycle.',
  };
}
