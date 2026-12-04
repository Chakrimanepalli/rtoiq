import crypto from 'node:crypto';
import type { Pool } from 'pg';
import type { CanonicalOrderPayload, ConnectorSource } from './connectors.ts';
import { decryptSecret, encryptSecret, sha256Hex } from './crypto.ts';
import { SAAS_PLAN_CATALOG, type BillingCycle, type SaasPlanId } from './plansCatalog.ts';
import { CURRENT_TERMS_VERSION } from '../src/legal/constants.ts';
import { computeEntitlementsSnapshot } from './entitlements.ts';
import {
  TRIAL_STARTED_NOTICE_KEY,
  TrialStartRejected,
  type TrialStartInput,
  type TrialStartOutcome,
} from './trial.ts';
import { formatGstDocumentNumber, getIndianFinancialYear } from './gst.ts';
import { decryptInvoicePdfBuffer, encryptInvoicePdf, renderGstInvoicePdfBuffer } from './invoicePdf.ts';
import type {
  AccountExportBundle,
  AuditLogRecord,
  BackupDetailRecord,
  BackupSummaryRecord,
  BackupType,
  BillingCheckoutSessionRecord,
  CustomerReviewStored,
  EmailDeliveryLogRecord,
  EntitlementSnapshot,
  IntegrationConfigRecord,
  InvoiceLineItem,
  InvoicePartySnapshot,
  InvoiceRecord,
  MembershipStatus,
  PaymentEventRecord,
  RetentionPurgeSummary,
  StoredWebhookEvent,
  SubscriptionRecord,
  SubscriptionStatus,
  TenantApiKeyRecord,
  TenantInvitationRecord,
  TenantMemberRecord,
  TenantRecord,
  TenantRole,
  UsageRecord,
  UserRecord,
  WorkspaceBackupPayload,
  WorkspaceRecord,
} from './types.ts';

function uuid(): string {
  return crypto.randomUUID();
}

function nowIso(): string {
  return new Date().toISOString();
}

function currentMonthKey(): string {
  return new Date().toISOString().slice(0, 7);
}

function slugify(raw: string): string {
  const base = String(raw || 'org')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return base.length >= 2 ? base : 'store';
}

export interface SaasDataStore {
  readonly driver: 'postgres' | 'memory';
  getPgPool(): Pool | null;
  ping(): Promise<{ ok: boolean; driver: 'postgres' | 'memory'; latencyMs: number }>;
  getUserByFirebaseUid(firebaseUid: string): Promise<UserRecord | null>;
  isFirebaseUidSoftDeleted(firebaseUid: string): Promise<boolean>;
  getUserById(userId: string): Promise<UserRecord | null>;
  upsertUserFromAuth(input: {
    firebaseUid: string;
    email: string;
    emailVerified: boolean;
    displayName: string;
    mfaEnrolled: boolean;
  }): Promise<{
    user: UserRecord;
    tenant: TenantRecord;
    workspace: WorkspaceRecord;
    isNewUser: boolean;
  }>;
  revokeUserSessions(userId: string): Promise<void>;
  recordDpdpConsent(userId: string, version?: string): Promise<{ consentedAt: string; version: string }>;
  setUserDisabled(userId: string, disabled: boolean): Promise<void>;
  deleteUserAccount(userId: string): Promise<{
    deleted: boolean;
    blockedReason?: string;
    deletionScheduledFor?: string;
    purgedSoloTenantIds?: string[];
    revokedApiKeysCount?: number;
    purgedBackupsCount?: number;
  }>;
  exportUserAccountData(userId: string): Promise<AccountExportBundle | null>;
  purgeRetentionAndSoftDeleted(nowInput?: Date): Promise<RetentionPurgeSummary>;
  /** Opt-in purge of orphaned trial claims and old trial events (see server/trialRetention.ts). */
  purgeTrialRecords(
    input: { claimRetentionDays: number | null; eventRetentionDays: number | null; dryRun?: boolean },
    nowInput?: Date
  ): Promise<{ claimsPurged: number; eventsPurged: number; dryRun?: boolean }>;

  listUserTenants(
    userId: string
  ): Promise<Array<{ tenant: TenantRecord; role: TenantRole; status: MembershipStatus }>>;
  getTenantMembership(
    tenantId: string,
    userId: string
  ): Promise<{ tenant: TenantRecord; member: TenantMemberRecord } | null>;
  getTenantById(tenantId: string): Promise<TenantRecord | null>;
  getTenantBySlug(slug: string): Promise<TenantRecord | null>;
  createTenant(
    userId: string,
    input: { name: string; currency?: string }
  ): Promise<{ tenant: TenantRecord; workspace: WorkspaceRecord }>;
  updateTenant(
    tenantId: string,
    patch: Partial<
      Pick<
        TenantRecord,
        | 'name'
        | 'requireMfa'
        | 'defaultCurrency'
        | 'retentionDaysOrders'
        | 'retentionDaysAudit'
        | 'retentionDaysWebhooks'
        | 'retentionDaysBackups'
        | 'billingEmail'
        | 'legalName'
        | 'billingAddress'
        | 'billingStateCode'
        | 'billingStateName'
        | 'gstin'
        | 'pan'
      >
    >
  ): Promise<TenantRecord | null>;

  listWorkspaces(tenantId: string): Promise<WorkspaceRecord[]>;
  getWorkspace(tenantId: string, workspaceId: string): Promise<WorkspaceRecord | null>;
  createWorkspace(
    tenantId: string,
    input: { name: string; currencyCode?: string }
  ): Promise<WorkspaceRecord>;
  updateWorkspace(
    tenantId: string,
    workspaceId: string,
    patch: Partial<
      Pick<
        WorkspaceRecord,
        | 'name'
        | 'currencyCode'
        | 'highRiskThreshold'
        | 'rtoAlertThreshold'
        | 'highCodVerifyAmount'
        | 'playbookConfig'
        | 'alertMailConfig'
      >
    >
  ): Promise<WorkspaceRecord | null>;
  deleteWorkspace(tenantId: string, workspaceId: string): Promise<boolean>;

  listTenantMembers(tenantId: string): Promise<TenantMemberRecord[]>;
  getTenantMemberById(tenantId: string, memberId: string): Promise<TenantMemberRecord | null>;
  updateTenantMember(
    tenantId: string,
    memberId: string,
    patch: { role?: TenantRole; status?: MembershipStatus; emailAlertsOptIn?: boolean }
  ): Promise<TenantMemberRecord | null>;
  removeTenantMember(tenantId: string, memberId: string): Promise<boolean>;

  listTenantInvitations(tenantId: string): Promise<TenantInvitationRecord[]>;
  createTenantInvitation(input: {
    tenantId: string;
    email: string;
    displayName: string;
    role: Exclude<TenantRole, 'OWNER'>;
    tokenHash: string;
    invitedBy: string;
    expiresAt: string;
  }): Promise<TenantInvitationRecord>;
  revokeTenantInvitation(tenantId: string, invitationId: string): Promise<boolean>;
  acceptTenantInvitation(
    tokenHash: string,
    user: UserRecord
  ): Promise<{ tenant: TenantRecord; member: TenantMemberRecord }>;

  listTenantApiKeys(tenantId: string): Promise<TenantApiKeyRecord[]>;
  createTenantApiKey(input: {
    tenantId: string;
    workspaceId: string;
    name: string;
    keyPrefix: string;
    keyHash: string;
    scopes: string[];
    createdBy: string;
  }): Promise<TenantApiKeyRecord>;
  revokeTenantApiKey(tenantId: string, keyId: string): Promise<boolean>;
  findActiveApiKeyByHash(
    keyHash: string
  ): Promise<{ apiKey: TenantApiKeyRecord; tenant: TenantRecord; workspace: WorkspaceRecord } | null>;

  listIntegrations(tenantId: string, workspaceId: string): Promise<IntegrationConfigRecord[]>;
  /**
   * Atomically reserves trial-abuse keys for this tenant. Returns conflict when any key is
   * already held by a different tenant. Idempotent for the same tenant.
   */
  /** Atomic: identity claims, one-trial marker and TRIALING subscription are committed together or not at all. */
  startTrial(input: TrialStartInput): Promise<TrialStartOutcome<SubscriptionRecord>>;
  /** Removes a lifecycle notice marker so a failed email can be retried on the next run. */
  clearSubscriptionNotice(tenantId: string, noticeKey: string): Promise<void>;
  getIntegration(
    tenantId: string,
    workspaceId: string,
    provider: ConnectorSource
  ): Promise<IntegrationConfigRecord | null>;
  upsertIntegration(
    input: Omit<IntegrationConfigRecord, 'id' | 'updatedAt'>
  ): Promise<IntegrationConfigRecord>;
  deleteIntegration(
    tenantId: string,
    workspaceId: string,
    provider: ConnectorSource
  ): Promise<boolean>;

  recordWebhookEventIdempotent(
    input: Omit<StoredWebhookEvent, 'id'>
  ): Promise<{ inserted: boolean; event: StoredWebhookEvent }>;
  listWebhookEvents(tenantId: string, limit?: number): Promise<StoredWebhookEvent[]>;
  listDeadLetterWebhookEvents(tenantId: string, limit?: number): Promise<StoredWebhookEvent[]>;
  getWebhookEvent(tenantId: string, eventId: string): Promise<StoredWebhookEvent | null>;
  claimWebhookJobsBatch(
    workerId: string,
    limit?: number,
    nowIsoInput?: string
  ): Promise<StoredWebhookEvent[]>;
  requeueWebhookEvent(tenantId: string, eventId: string): Promise<StoredWebhookEvent | null>;
  updateWebhookEventStatus(
    tenantId: string,
    eventId: string,
    patch: Partial<
      Pick<
        StoredWebhookEvent,
        | 'status'
        | 'retryCount'
        | 'lastError'
        | 'processedAt'
        | 'ordersProcessed'
        | 'summary'
        | 'orders'
        | 'nextRetryAt'
        | 'deadLetteredAt'
      >
    >
  ): Promise<StoredWebhookEvent | null>;
  clearWebhookEvents(tenantId: string): Promise<void>;
  createStreamTicketRecord(input: {
    ticketHash: string;
    userId: string;
    tenantId: string;
    workspaceId: string;
    expiresAt: string;
  }): Promise<void>;
  consumeStreamTicketRecord(ticketHash: string): Promise<{
    userId: string;
    tenantId: string;
    workspaceId: string;
  } | null>;

  replaceRiskIndexOrders(
    tenantId: string,
    workspaceId: string,
    orders: CanonicalOrderPayload[]
  ): Promise<number>;
  getRiskIndexOrders(tenantId: string, workspaceId: string): Promise<CanonicalOrderPayload[]>;
  appendRiskIndexOrders(
    tenantId: string,
    workspaceId: string,
    orders: CanonicalOrderPayload[]
  ): Promise<number>;
  listWorkspaceReviews(tenantId: string, workspaceId: string): Promise<CustomerReviewStored[]>;
  upsertWorkspaceReview(
    tenantId: string,
    workspaceId: string,
    review: CustomerReviewStored
  ): Promise<CustomerReviewStored>;

  createBackup(input: {
    tenantId: string;
    workspaceId: string | null;
    createdBy: string | null;
    backupType: BackupType;
    ownerId: string;
    storeName: string;
    payload: WorkspaceBackupPayload;
  }): Promise<BackupDetailRecord>;
  listBackups(tenantId: string): Promise<BackupSummaryRecord[]>;
  getBackupDetail(tenantId: string, backupId: string): Promise<BackupDetailRecord | null>;
  deleteBackup(tenantId: string, backupId: string): Promise<boolean>;

  recordAuditLog(input: Omit<AuditLogRecord, 'id' | 'createdAt'>): Promise<AuditLogRecord>;
  listAuditLogs(tenantId: string, limit?: number): Promise<AuditLogRecord[]>;

  recordEmailDelivery(
    input: Omit<EmailDeliveryLogRecord, 'deliveryId' | 'sentAt'>
  ): Promise<EmailDeliveryLogRecord>;
  listEmailDeliveries(tenantId: string, limit?: number): Promise<EmailDeliveryLogRecord[]>;
  clearEmailDeliveries(tenantId: string): Promise<void>;

  getSubscriptionAndEntitlements(
    tenantId: string
  ): Promise<{ subscription: SubscriptionRecord; entitlements: EntitlementSnapshot }>;
  findSubscriptionByProviderId(
    providerSubscriptionId?: string,
    providerOrderId?: string
  ): Promise<SubscriptionRecord | null>;
  listAllSubscriptions(): Promise<
    Array<{ subscription: SubscriptionRecord; tenant: TenantRecord }>
  >;
  activateSubscriptionPlan(input: {
    tenantId: string;
    planId: SaasPlanId;
    billingCycle: BillingCycle;
    status: SubscriptionStatus;
    providerCustomerId?: string;
    providerSubscriptionId?: string;
    providerOrderId?: string;
    periodStartIso?: string;
    periodEndIso?: string;
    graceEndsIso?: string | null;
    cancelAtPeriodEnd?: boolean;
    canceledAtIso?: string | null;
    scheduledPlanId?: SaasPlanId | null;
    scheduledBillingCycle?: BillingCycle | null;
    lastBillingEventAtIso?: string | null;
    lastBillingEventType?: string;
  }): Promise<SubscriptionRecord>;
  cancelSubscription(tenantId: string, immediate: boolean): Promise<SubscriptionRecord>;
  resumeSubscription(tenantId: string): Promise<SubscriptionRecord>;
  schedulePlanChange(
    tenantId: string,
    scheduledPlanId: SaasPlanId | null,
    scheduledBillingCycle: BillingCycle | null
  ): Promise<SubscriptionRecord>;
  markSubscriptionNoticeSent(
    tenantId: string,
    noticeKey: string,
    sentIso?: string
  ): Promise<SubscriptionRecord | null>;
  createOrReuseCheckoutSession(input: {
    tenantId: string;
    planId: SaasPlanId;
    billingCycle: BillingCycle;
    currency: 'INR' | 'USD';
    mode: 'razorpay' | 'sandbox';
    kind: 'subscription' | 'order';
    providerSubscriptionId: string;
    providerOrderId: string;
    amountMinor: number;
    prorationCreditMinor: number;
    netAmountMinor: number;
    idempotencyKey?: string;
  }): Promise<{ reused: boolean; session: BillingCheckoutSessionRecord }>;
  findPendingCheckoutSession(
    tenantId: string,
    planId: SaasPlanId,
    billingCycle: BillingCycle,
    currency: 'INR' | 'USD',
    idempotencyKey?: string
  ): Promise<BillingCheckoutSessionRecord | null>;
  getCheckoutSessionByProviderId(
    providerId: string
  ): Promise<BillingCheckoutSessionRecord | null>;
  completeCheckoutSession(sessionId: string): Promise<void>;
  recordPaymentEventIdempotent(
    input: Omit<PaymentEventRecord, 'id' | 'processedAt'>
  ): Promise<{ inserted: boolean; event: PaymentEventRecord }>;
  createInvoice(input: CreateGstInvoiceInput): Promise<InvoiceRecord>;
  getInvoiceById(tenantId: string, invoiceId: string): Promise<InvoiceRecord | null>;
  getInvoicePdfBuffer(
    tenantId: string,
    invoiceId: string
  ): Promise<{ invoice: InvoiceRecord; pdfBuffer: Buffer } | null>;
  findInvoiceByPaymentId(
    tenantId: string,
    providerPaymentId: string
  ): Promise<InvoiceRecord | null>;
  markInvoiceEmailed(tenantId: string, invoiceId: string, sentIso?: string): Promise<void>;
  markInvoiceRefundedByPaymentId(tenantId: string, providerPaymentId: string): Promise<boolean>;
  listInvoices(tenantId: string): Promise<InvoiceRecord[]>;
  getMonthlyUsage(tenantId: string, periodMonth?: string): Promise<UsageRecord>;
  consumeQuotaAtomic(
    tenantId: string,
    metric:
      | 'ordersIngested'
      | 'riskChecksExecuted'
      | 'webhooksProcessed'
      | 'emailsSent'
      | 'backupsCreated',
    delta: number,
    limit: number | null,
    periodMonth?: string
  ): Promise<{ allowed: boolean; currentUsage: number; limitValue: number | null }>;
}

export interface CreateGstInvoiceInput {
  tenantId: string;
  subscriptionId: string | null;
  documentType: 'INVOICE' | 'CREDIT_NOTE';
  relatedInvoiceId?: string | null;
  invoicePrefix: string;
  issuedAt?: string;
  planId: SaasPlanId;
  billingCycle: BillingCycle;
  subtotalMinor: number;
  taxRatePercent: number;
  taxType: 'CGST_SGST' | 'IGST' | 'NONE';
  cgstMinor: number;
  sgstMinor: number;
  igstMinor: number;
  taxAmountMinor: number;
  amountMinor: number;
  currency: string;
  sacCode: string;
  lineItems: InvoiceLineItem[];
  sellerSnapshot: InvoicePartySnapshot;
  buyerSnapshot: InvoicePartySnapshot;
  status: InvoiceRecord['status'];
  providerPaymentId: string;
  razorpaySubscriptionId?: string;
  razorpayOrderId?: string;
  storageDriver: 'postgres_encrypted' | 's3_presigned';
  paidAt: string | null;
}

export class MemorySaasDataStore implements SaasDataStore {
  readonly driver = 'memory' as const;

  private users = new Map<string, UserRecord>();
  private tenants = new Map<string, TenantRecord>();
  private members = new Map<string, TenantMemberRecord>();
  private invitations = new Map<string, TenantInvitationRecord>();
  private workspaces = new Map<string, WorkspaceRecord>();
  private apiKeys = new Map<string, TenantApiKeyRecord>();
  private integrations = new Map<string, IntegrationConfigRecord>();
  private webhookEvents = new Map<string, StoredWebhookEvent>();
  private riskIndex = new Map<string, CanonicalOrderPayload[]>();
  private reviews = new Map<string, CustomerReviewStored[]>();
  private backups = new Map<string, { summary: BackupSummaryRecord; payloadEncrypted: string }>();
  private auditLogs: AuditLogRecord[] = [];
  private emailDeliveries: EmailDeliveryLogRecord[] = [];
  private subscriptions = new Map<string, SubscriptionRecord>();
  private trialClaims = new Map<string, string>();
  private checkoutSessions = new Map<string, BillingCheckoutSessionRecord>();
  private paymentEvents = new Map<string, PaymentEventRecord>();
  private invoices = new Map<string, { record: InvoiceRecord; pdfEncrypted: string }>();
  private invoiceSequences = new Map<string, number>();
  private usage = new Map<string, UsageRecord>();
  private streamTickets = new Map<
    string,
    { userId: string; tenantId: string; workspaceId: string; expiresAt: string }
  >();

  getPgPool(): Pool | null {
    return null;
  }

  reset(): void {
    this.trialClaims = new Map();
    this.trialStartFailureHook = undefined;
    this.users.clear();
    this.tenants.clear();
    this.members.clear();
    this.invitations.clear();
    this.workspaces.clear();
    this.apiKeys.clear();
    this.integrations.clear();
    this.webhookEvents.clear();
    this.riskIndex.clear();
    this.reviews.clear();
    this.backups.clear();
    this.auditLogs = [];
    this.emailDeliveries = [];
    this.subscriptions.clear();
    this.checkoutSessions.clear();
    this.paymentEvents.clear();
    this.invoices.clear();
    this.invoiceSequences.clear();
    this.usage.clear();
    this.streamTickets.clear();
  }

  async ping() {
    return { ok: true, driver: 'memory' as const, latencyMs: 0 };
  }

  async getUserByFirebaseUid(firebaseUid: string): Promise<UserRecord | null> {
    for (const u of this.users.values()) {
      if (u.firebaseUid === firebaseUid && !u.deletedAt) return u;
    }
    return null;
  }

  async isFirebaseUidSoftDeleted(firebaseUid: string): Promise<boolean> {
    for (const u of this.users.values()) {
      if (u.firebaseUid === firebaseUid && Boolean(u.deletedAt)) return true;
    }
    return false;
  }

  async getUserById(userId: string): Promise<UserRecord | null> {
    const u = this.users.get(userId);
    return u && !u.deletedAt ? u : null;
  }

  async upsertUserFromAuth(input: {
    firebaseUid: string;
    email: string;
    emailVerified: boolean;
    displayName: string;
    mfaEnrolled: boolean;
  }) {
    const existing = await this.getUserByFirebaseUid(input.firebaseUid);
    const ts = nowIso();
    if (existing) {
      const updated: UserRecord = {
        ...existing,
        email: input.email.toLowerCase(),
        emailVerified: input.emailVerified,
        displayName: input.displayName || existing.displayName,
        mfaEnrolled: input.mfaEnrolled || existing.mfaEnrolled,
        updatedAt: ts,
      };
      this.users.set(updated.id, updated);
      const userTenants = await this.listUserTenants(updated.id);
      if (userTenants.length > 0) {
        const tenant =
          userTenants.find((t) => t.tenant.id === updated.activeTenantId)?.tenant ||
          userTenants[0].tenant;
        const wsList = await this.listWorkspaces(tenant.id);
        const workspace = wsList[0] || (await this.createWorkspace(tenant.id, { name: tenant.name }));
        return { user: updated, tenant, workspace, isNewUser: false };
      }
      const createdOrg = await this.createTenant(updated.id, {
        name: `${updated.displayName}'s Store`,
      });
      updated.activeTenantId = createdOrg.tenant.id;
      this.users.set(updated.id, updated);
      return { user: updated, ...createdOrg, isNewUser: false };
    }

    const user: UserRecord = {
      id: uuid(),
      firebaseUid: input.firebaseUid,
      email: input.email.toLowerCase(),
      emailVerified: input.emailVerified,
      displayName: input.displayName || input.email.split('@')[0] || 'Store Owner',
      mfaEnrolled: input.mfaEnrolled,
      disabledAt: null,
      revokedBefore: null,
      activeTenantId: null,
      dpdpConsentAt: ts,
      dpdpConsentVersion: CURRENT_TERMS_VERSION,
      deletedAt: null,
      deletionScheduledFor: null,
      createdAt: ts,
      updatedAt: ts,
    };
    this.users.set(user.id, user);
    const createdOrg = await this.createTenant(user.id, {
      name: `${user.displayName}'s Store`,
    });
    user.activeTenantId = createdOrg.tenant.id;
    this.users.set(user.id, user);
    return { user, ...createdOrg, isNewUser: true };
  }

  async revokeUserSessions(userId: string): Promise<void> {
    const u = this.users.get(userId);
    if (u) {
      u.revokedBefore = nowIso();
      u.updatedAt = nowIso();
      this.users.set(u.id, u);
    }
  }

  async recordDpdpConsent(
    userId: string,
    version: string = CURRENT_TERMS_VERSION
  ): Promise<{ consentedAt: string; version: string }> {
    const consentedAt = nowIso();
    const cleanVersion = String(version || CURRENT_TERMS_VERSION).trim().slice(0, 32) || CURRENT_TERMS_VERSION;
    const u = this.users.get(userId);
    if (u) {
      u.dpdpConsentAt = consentedAt;
      u.dpdpConsentVersion = cleanVersion;
      u.updatedAt = consentedAt;
      this.users.set(u.id, u);
    }
    return { consentedAt, version: cleanVersion };
  }

  async setUserDisabled(userId: string, disabled: boolean): Promise<void> {
    const u = this.users.get(userId);
    if (u) {
      u.disabledAt = disabled ? nowIso() : null;
      u.updatedAt = nowIso();
      this.users.set(u.id, u);
    }
  }

  async deleteUserAccount(userId: string): Promise<{
    deleted: boolean;
    blockedReason?: string;
    deletionScheduledFor?: string;
    purgedSoloTenantIds?: string[];
    revokedApiKeysCount?: number;
    purgedBackupsCount?: number;
  }> {
    const user = await this.getUserById(userId);
    if (!user) return { deleted: false, blockedReason: 'User not found.' };

    const memberships = await this.listUserTenants(userId);
    const soloTenantsToSoftDelete: TenantRecord[] = [];
    for (const m of memberships) {
      if (m.role === 'OWNER') {
        const orgMembers = await this.listTenantMembers(m.tenant.id);
        const otherActive = orgMembers.filter((om) => om.userId !== userId && om.status === 'ACTIVE');
        const otherOwners = otherActive.filter((om) => om.role === 'OWNER');
        if (otherActive.length > 0 && otherOwners.length === 0) {
          return {
            deleted: false,
            blockedReason: `Transfer ownership of "${m.tenant.name}" to another team member before deleting your account.`,
          };
        }
        if (otherActive.length === 0) {
          soloTenantsToSoftDelete.push(m.tenant);
        }
      }
    }

    const ts = nowIso();
    const scheduledFor = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    const purgedSoloTenantIds: string[] = [];
    let revokedApiKeysCount = 0;
    let purgedBackupsCount = 0;

    for (const t of soloTenantsToSoftDelete) {
      const tenant = this.tenants.get(t.id);
      if (tenant) {
        tenant.deletedAt = ts;
        tenant.deletionScheduledFor = scheduledFor;
        tenant.updatedAt = ts;
        this.tenants.set(tenant.id, tenant);
        purgedSoloTenantIds.push(tenant.id);
      }

      // Immediately revoke tenant API keys, wipe integration secrets, delete backups, and cancel subscription
      for (const [kId, k] of this.apiKeys.entries()) {
        if (k.tenantId === t.id && !k.revokedAt) {
          this.apiKeys.set(kId, { ...k, revokedAt: ts });
          revokedApiKeysCount += 1;
        }
      }
      for (const [iKey, cfg] of this.integrations.entries()) {
        if (cfg.tenantId === t.id) {
          this.integrations.set(iKey, {
            ...cfg,
            status: 'INACTIVE',
            credentialsEncrypted: '',
            webhookSecretEncrypted: '',
            credentialsMask: '',
            webhookSecretMask: '',
            updatedAt: ts,
          });
        }
      }
      for (const [bId, b] of this.backups.entries()) {
        if (b.summary.tenant_id === t.id) {
          this.backups.delete(bId);
          purgedBackupsCount += 1;
        }
      }
      const sub = this.subscriptions.get(t.id);
      if (sub && sub.planId !== 'FREE') {
        await this.cancelSubscription(t.id, true);
      }
    }

    for (const [id, mem] of this.members.entries()) {
      if (mem.userId === userId) {
        this.members.set(id, { ...mem, status: 'REVOKED', deletedAt: ts });
      }
    }

    this.users.set(userId, {
      ...user,
      email: `deleted+${userId.slice(0, 8)}@redacted.invalid`,
      displayName: 'Deleted User',
      disabledAt: ts,
      revokedBefore: ts,
      deletedAt: ts,
      deletionScheduledFor: scheduledFor,
      updatedAt: ts,
    });
    return {
      deleted: true,
      deletionScheduledFor: scheduledFor,
      purgedSoloTenantIds,
      revokedApiKeysCount,
      purgedBackupsCount,
    };
  }

  async exportUserAccountData(userId: string): Promise<AccountExportBundle | null> {
    const user = await this.getUserById(userId);
    if (!user) return null;

    const memberships = await this.listUserTenants(userId);
    const organizations: AccountExportBundle['organizations'] = [];

    for (const m of memberships) {
      const tenantId = m.tenant.id;
      const workspaces = await this.listWorkspaces(tenantId);
      const orders: Array<CanonicalOrderPayload & { workspaceId: string }> = [];
      const reviews: Array<CustomerReviewStored & { workspaceId: string }> = [];

      for (const ws of workspaces) {
        const wsOrders = await this.getRiskIndexOrders(tenantId, ws.id);
        for (const o of wsOrders) {
          orders.push({ ...o, workspaceId: ws.id });
        }
        const wsReviews = await this.listWorkspaceReviews(tenantId, ws.id);
        for (const r of wsReviews) {
          reviews.push({ ...r, workspaceId: ws.id });
        }
      }

      const invoices = await this.listInvoices(tenantId);
      const auditLogs = await this.listAuditLogs(tenantId, 500);
      const backupsSummary = await this.listBackups(tenantId);

      organizations.push({
        tenant: m.tenant,
        workspaces,
        orders,
        reviews,
        invoices,
        auditLogs,
        backupsSummary,
      });
    }

    const { revokedBefore: _r, disabledAt: _d, ...safeUser } = user;
    return {
      exportedAt: nowIso(),
      termsVersion: user.dpdpConsentVersion || CURRENT_TERMS_VERSION,
      user: safeUser,
      memberships: memberships.map((m) => ({
        tenantId: m.tenant.id,
        tenantName: m.tenant.name,
        tenantSlug: m.tenant.slug,
        role: m.role,
        status: m.status,
      })),
      organizations,
    };
  }

  async purgeTrialRecords(): Promise<{ claimsPurged: number; eventsPurged: number }> {
    // The in-memory store keeps no claim timestamps or trial events; nothing to purge (tests/dev only).
    return { claimsPurged: 0, eventsPurged: 0 };
  }

  async purgeRetentionAndSoftDeleted(nowInput: Date = new Date()): Promise<RetentionPurgeSummary> {
    const DAY_MS = 24 * 60 * 60 * 1000;
    const nowMs = nowInput.getTime();
    const ranAt = nowInput.toISOString();

    let expiredBackupsPurged = 0;
    let expiredWebhooksPurged = 0;
    let expiredOrdersPurged = 0;
    let expiredAuditLogsPurged = 0;
    let hardDeletedUsers = 0;
    let hardDeletedTenants = 0;
    const purgedFirebaseUids: string[] = [];

    // 1. Apply per-plan & per-tenant retention caps to active tenants
    const tenantLimitsMap = new Map<
      string,
      { ordersDays: number; auditDays: number; webhooksDays: number; backupsDays: number }
    >();
    for (const t of this.tenants.values()) {
      const sub = this.subscriptions.get(t.id);
      const planLimits = SAAS_PLAN_CATALOG[sub?.planId || 'FREE'].limits;
      tenantLimitsMap.set(t.id, {
        ordersDays: Math.min(t.retentionDaysOrders || 365, planLimits.maxRetentionDaysOrders),
        auditDays: Math.min(t.retentionDaysAudit || 365, planLimits.maxRetentionDaysAudit),
        webhooksDays: Math.min(t.retentionDaysWebhooks || 90, planLimits.maxRetentionDaysWebhooks),
        backupsDays: Math.min(t.retentionDaysBackups || 90, planLimits.maxRetentionDaysBackups),
      });
    }

    for (const [bId, b] of this.backups.entries()) {
      const limits = tenantLimitsMap.get(b.summary.tenant_id);
      const maxCreatedCutoff = limits ? nowMs - limits.backupsDays * DAY_MS : nowMs;
      const expMs = Date.parse(b.summary.expires_at);
      const createdMs = Date.parse(b.summary.created_at);
      if ((Number.isFinite(expMs) && expMs < nowMs) || (Number.isFinite(createdMs) && createdMs < maxCreatedCutoff)) {
        this.backups.delete(bId);
        expiredBackupsPurged += 1;
      }
    }

    for (const [wKey, evt] of this.webhookEvents.entries()) {
      const limits = tenantLimitsMap.get(evt.tenantId);
      const maxCutoff = nowMs - (limits?.webhooksDays ?? 90) * DAY_MS;
      const recMs = Date.parse(evt.receivedAt);
      if (Number.isFinite(recMs) && recMs < maxCutoff) {
        this.webhookEvents.delete(wKey);
        expiredWebhooksPurged += 1;
      }
    }

    this.auditLogs = this.auditLogs.filter((log) => {
      const limits = tenantLimitsMap.get(log.tenantId);
      const maxCutoff = nowMs - (limits?.auditDays ?? 365) * DAY_MS;
      const createdMs = Date.parse(log.createdAt);
      if (Number.isFinite(createdMs) && createdMs < maxCutoff) {
        expiredAuditLogsPurged += 1;
        return false;
      }
      return true;
    });

    for (const [rkKey, orderList] of this.riskIndex.entries()) {
      const [tenantId] = rkKey.split(':');
      const limits = tenantLimitsMap.get(tenantId);
      const maxCutoff = nowMs - (limits?.ordersDays ?? 365) * DAY_MS;
      const kept = orderList.filter((o) => {
        const orderMs = Date.parse(o.orderDate);
        if (Number.isFinite(orderMs) && orderMs < maxCutoff) {
          expiredOrdersPurged += 1;
          return false;
        }
        return true;
      });
      this.riskIndex.set(rkKey, kept);
    }

    // 2. Hard-purge soft-deleted solo tenants whose 30-day window has elapsed
    for (const [tId, tenant] of this.tenants.entries()) {
      if (tenant.deletedAt && tenant.deletionScheduledFor && Date.parse(tenant.deletionScheduledFor) <= nowMs) {
        for (const wsKey of this.riskIndex.keys()) {
          if (wsKey.startsWith(`${tId}:`)) this.riskIndex.delete(wsKey);
        }
        for (const revKey of this.reviews.keys()) {
          if (revKey.startsWith(`${tId}:`)) this.reviews.delete(revKey);
        }
        for (const [iKey, cfg] of this.integrations.entries()) {
          if (cfg.tenantId === tId) this.integrations.delete(iKey);
        }
        for (const [wKey, evt] of this.webhookEvents.entries()) {
          if (evt.tenantId === tId) this.webhookEvents.delete(wKey);
        }
        for (const [bId, b] of this.backups.entries()) {
          if (b.summary.tenant_id === tId) this.backups.delete(bId);
        }
        for (const [kId, k] of this.apiKeys.entries()) {
          if (k.tenantId === tId) this.apiKeys.delete(kId);
        }
        for (const [wsId, ws] of this.workspaces.entries()) {
          if (ws.tenantId === tId) this.workspaces.delete(wsId);
        }
        for (const [invId, inv] of this.invitations.entries()) {
          if (inv.tenantId === tId) this.invitations.delete(invId);
        }
        for (const [memId, mem] of this.members.entries()) {
          if (mem.tenantId === tId) this.members.delete(memId);
        }
        this.subscriptions.delete(tId);
        this.auditLogs = this.auditLogs.filter((l) => l.tenantId !== tId);
        this.emailDeliveries = this.emailDeliveries.filter((d) => d.tenantId !== tId);
        // Strip personal email on retained statutory GST invoices (retained 8 years under CGST Act)
        for (const [invId, item] of this.invoices.entries()) {
          if (item.record.tenantId === tId) {
            this.invoices.set(invId, {
              ...item,
              record: {
                ...item.record,
                buyerSnapshot: { ...item.record.buyerSnapshot, billingEmail: '' },
              },
            });
          }
        }
        this.tenants.delete(tId);
        hardDeletedTenants += 1;
      }
    }

    // 3. Hard-purge soft-deleted users past 30-day window
    for (const [uId, user] of this.users.entries()) {
      if (user.deletedAt && user.deletionScheduledFor && Date.parse(user.deletionScheduledFor) <= nowMs) {
        if (user.firebaseUid) {
          purgedFirebaseUids.push(user.firebaseUid);
        }
        for (const [memId, mem] of this.members.entries()) {
          if (mem.userId === uId) this.members.delete(memId);
        }
        this.users.delete(uId);
        hardDeletedUsers += 1;
      }
    }

    return {
      ranAt,
      expiredBackupsPurged,
      expiredWebhooksPurged,
      expiredOrdersPurged,
      expiredAuditLogsPurged,
      hardDeletedUsers,
      hardDeletedTenants,
      purgedFirebaseUids,
    };
  }

  async listUserTenants(userId: string) {
    const res: Array<{ tenant: TenantRecord; role: TenantRole; status: MembershipStatus }> = [];
    for (const mem of this.members.values()) {
      if (mem.userId === userId && !mem.deletedAt && mem.status === 'ACTIVE') {
        const tenant = this.tenants.get(mem.tenantId);
        if (tenant && !tenant.deletedAt) {
          res.push({ tenant, role: mem.role, status: mem.status });
        }
      }
    }
    return res;
  }

  async getTenantMembership(tenantId: string, userId: string) {
    const tenant = this.tenants.get(tenantId);
    if (!tenant || tenant.deletedAt) return null;
    for (const mem of this.members.values()) {
      if (
        mem.tenantId === tenantId &&
        mem.userId === userId &&
        !mem.deletedAt &&
        mem.status === 'ACTIVE'
      ) {
        return { tenant, member: mem };
      }
    }
    return null;
  }

  async getTenantById(tenantId: string): Promise<TenantRecord | null> {
    const t = this.tenants.get(tenantId);
    return t && !t.deletedAt ? t : null;
  }

  async getTenantBySlug(slug: string): Promise<TenantRecord | null> {
    const clean = slug.trim().toLowerCase();
    for (const t of this.tenants.values()) {
      if (t.slug === clean && !t.deletedAt) return t;
    }
    return null;
  }

  async createTenant(userId: string, input: { name: string; currency?: string }) {
    const user = this.users.get(userId);
    if (!user) throw new Error('User not found.');
    const ts = nowIso();
    const tenantId = uuid();
    const slugBase = slugify(input.name);
    let slug = slugBase;
    while (await this.getTenantBySlug(slug)) {
      slug = `${slugBase.slice(0, 40)}-${crypto.randomBytes(2).toString('hex')}`;
    }

    const tenant: TenantRecord = {
      id: tenantId,
      slug,
      name: input.name.trim().slice(0, 100) || 'My Store',
      ownerUserId: userId,
      billingEmail: user.email,
      legalName: '',
      billingAddress: '',
      billingStateCode: '',
      billingStateName: '',
      gstin: '',
      pan: '',
      defaultCurrency: input.currency || 'INR',
      requireMfa: false,
      retentionDaysOrders: 365,
      retentionDaysAudit: 365,
      retentionDaysWebhooks: 90,
      retentionDaysBackups: 90,
      deletedAt: null,
      deletionScheduledFor: null,
      createdAt: ts,
      updatedAt: ts,
    };
    this.tenants.set(tenant.id, tenant);

    const member: TenantMemberRecord = {
      id: uuid(),
      tenantId: tenant.id,
      userId,
      email: user.email,
      displayName: user.displayName,
      role: 'OWNER',
      status: 'ACTIVE',
      emailAlertsOptIn: true,
      invitedBy: null,
      joinedAt: ts,
      deletedAt: null,
    };
    this.members.set(member.id, member);

    const periodEnd = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    this.subscriptions.set(tenant.id, {
      id: uuid(),
      tenantId: tenant.id,
      planId: 'FREE',
      billingCycle: 'MONTHLY',
      status: 'ACTIVE',
      provider: 'razorpay',
      providerCustomerId: '',
      providerSubscriptionId: '',
      providerOrderId: '',
      currentPeriodStart: ts,
      currentPeriodEnd: periodEnd,
      gracePeriodEndsAt: null,
      cancelAtPeriodEnd: false,
      canceledAt: null,
      scheduledPlanId: null,
      scheduledBillingCycle: null,
      lastBillingEventAt: null,
      lastBillingEventType: '',
      noticesSent: {},
      updatedAt: ts,
    });

    const workspace = await this.createWorkspace(tenant.id, {
      name: tenant.name,
      currencyCode: tenant.defaultCurrency,
    });
    return { tenant, workspace };
  }

  async updateTenant(
    tenantId: string,
    patch: Partial<
      Pick<
        TenantRecord,
        | 'name'
        | 'requireMfa'
        | 'defaultCurrency'
        | 'retentionDaysOrders'
        | 'retentionDaysAudit'
        | 'retentionDaysWebhooks'
        | 'retentionDaysBackups'
        | 'billingEmail'
        | 'legalName'
        | 'billingAddress'
        | 'billingStateCode'
        | 'billingStateName'
        | 'gstin'
        | 'pan'
      >
    >
  ) {
    const existing = this.tenants.get(tenantId);
    if (!existing || existing.deletedAt) return null;
    const next: TenantRecord = {
      ...existing,
      ...patch,
      updatedAt: nowIso(),
    };
    this.tenants.set(tenantId, next);
    return next;
  }

  async listWorkspaces(tenantId: string): Promise<WorkspaceRecord[]> {
    const list: WorkspaceRecord[] = [];
    for (const ws of this.workspaces.values()) {
      if (ws.tenantId === tenantId && !ws.deletedAt) list.push(ws);
    }
    return list.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async getWorkspace(tenantId: string, workspaceId: string): Promise<WorkspaceRecord | null> {
    const ws = this.workspaces.get(workspaceId);
    if (!ws || ws.tenantId !== tenantId || ws.deletedAt) return null;
    return ws;
  }

  async createWorkspace(tenantId: string, input: { name: string; currencyCode?: string }) {
    const ts = nowIso();
    const existing = await this.listWorkspaces(tenantId);
    let slug = slugify(input.name);
    if (existing.some((w) => w.slug === slug)) {
      slug = `${slug.slice(0, 40)}-${crypto.randomBytes(2).toString('hex')}`;
    }
    const ws: WorkspaceRecord = {
      id: uuid(),
      tenantId,
      name: input.name.trim().slice(0, 100) || 'Storefront',
      slug,
      currencyCode: input.currencyCode || 'INR',
      highRiskThreshold: 50,
      rtoAlertThreshold: 20,
      highCodVerifyAmount: 2500,
      playbookConfig: {
        autoVerifyHighCod: true,
        highCodVerifyAmount: 2500,
        autoHoldIdentityRings: true,
        autoBlockHighRtoZones: true,
        autoEmailOnRtoSurge: true,
      },
      alertMailConfig: {
        emailAlertsEnabled: true,
        minSeverity: 'high',
        recipients: [],
      },
      deletedAt: null,
      createdAt: ts,
      updatedAt: ts,
    };
    this.workspaces.set(ws.id, ws);
    return ws;
  }

  async updateWorkspace(
    tenantId: string,
    workspaceId: string,
    patch: Partial<
      Pick<
        WorkspaceRecord,
        | 'name'
        | 'currencyCode'
        | 'highRiskThreshold'
        | 'rtoAlertThreshold'
        | 'highCodVerifyAmount'
        | 'playbookConfig'
        | 'alertMailConfig'
      >
    >
  ) {
    const ws = await this.getWorkspace(tenantId, workspaceId);
    if (!ws) return null;
    const next: WorkspaceRecord = {
      ...ws,
      ...patch,
      updatedAt: nowIso(),
    };
    this.workspaces.set(ws.id, next);
    return next;
  }

  async deleteWorkspace(tenantId: string, workspaceId: string): Promise<boolean> {
    const ws = await this.getWorkspace(tenantId, workspaceId);
    if (!ws) return false;
    const active = await this.listWorkspaces(tenantId);
    if (active.length <= 1) {
      throw new Error('Cannot delete the only workspace in an organization.');
    }
    ws.deletedAt = nowIso();
    this.workspaces.set(ws.id, ws);
    return true;
  }

  async listTenantMembers(tenantId: string): Promise<TenantMemberRecord[]> {
    const res: TenantMemberRecord[] = [];
    for (const mem of this.members.values()) {
      if (mem.tenantId === tenantId && !mem.deletedAt) {
        const u = this.users.get(mem.userId);
        res.push({
          ...mem,
          email: u?.email || mem.email,
          displayName: u?.displayName || mem.displayName,
        });
      }
    }
    return res.sort((a, b) => a.joinedAt.localeCompare(b.joinedAt));
  }

  async getTenantMemberById(tenantId: string, memberId: string): Promise<TenantMemberRecord | null> {
    const mem = this.members.get(memberId);
    if (!mem || mem.tenantId !== tenantId || mem.deletedAt) return null;
    return mem;
  }

  async updateTenantMember(
    tenantId: string,
    memberId: string,
    patch: { role?: TenantRole; status?: MembershipStatus; emailAlertsOptIn?: boolean }
  ) {
    const mem = await this.getTenantMemberById(tenantId, memberId);
    if (!mem) return null;
    const next: TenantMemberRecord = { ...mem, ...patch };
    this.members.set(mem.id, next);
    return next;
  }

  async removeTenantMember(tenantId: string, memberId: string): Promise<boolean> {
    const mem = await this.getTenantMemberById(tenantId, memberId);
    if (!mem) return false;
    this.members.set(mem.id, { ...mem, status: 'REVOKED', deletedAt: nowIso() });
    return true;
  }

  async listTenantInvitations(tenantId: string): Promise<TenantInvitationRecord[]> {
    const now = Date.now();
    const list: TenantInvitationRecord[] = [];
    for (const inv of this.invitations.values()) {
      if (inv.tenantId === tenantId) {
        if (inv.status === 'PENDING' && Date.parse(inv.expiresAt) < now) {
          inv.status = 'EXPIRED';
          this.invitations.set(inv.id, inv);
        }
        list.push(inv);
      }
    }
    return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async createTenantInvitation(input: {
    tenantId: string;
    email: string;
    displayName: string;
    role: Exclude<TenantRole, 'OWNER'>;
    tokenHash: string;
    invitedBy: string;
    expiresAt: string;
  }) {
    const inv: TenantInvitationRecord = {
      id: uuid(),
      tenantId: input.tenantId,
      email: input.email.toLowerCase(),
      displayName: input.displayName,
      role: input.role,
      tokenHash: input.tokenHash,
      status: 'PENDING',
      invitedBy: input.invitedBy,
      expiresAt: input.expiresAt,
      acceptedAt: null,
      revokedAt: null,
      createdAt: nowIso(),
    };
    this.invitations.set(inv.id, inv);
    return inv;
  }

  async revokeTenantInvitation(tenantId: string, invitationId: string): Promise<boolean> {
    const inv = this.invitations.get(invitationId);
    if (!inv || inv.tenantId !== tenantId || inv.status !== 'PENDING') return false;
    inv.status = 'REVOKED';
    inv.revokedAt = nowIso();
    this.invitations.set(inv.id, inv);
    return true;
  }

  async acceptTenantInvitation(tokenHash: string, user: UserRecord) {
    let target: TenantInvitationRecord | null = null;
    for (const inv of this.invitations.values()) {
      if (inv.tokenHash === tokenHash) {
        target = inv;
        break;
      }
    }
    if (!target) throw new Error('Invitation token is invalid.');
    if (target.status !== 'PENDING') {
      throw new Error(`Invitation is ${target.status.toLowerCase()}.`);
    }
    if (Date.parse(target.expiresAt) < Date.now()) {
      target.status = 'EXPIRED';
      this.invitations.set(target.id, target);
      throw new Error('Invitation has expired.');
    }
    if (target.email.toLowerCase() !== user.email.toLowerCase()) {
      throw new Error('Signed-in email does not match this invitation.');
    }
    const tenant = this.tenants.get(target.tenantId);
    if (!tenant || tenant.deletedAt) throw new Error('Organization no longer exists.');

    const ts = nowIso();
    target.status = 'ACCEPTED';
    target.acceptedAt = ts;
    this.invitations.set(target.id, target);

    for (const existing of this.members.values()) {
      if (existing.tenantId === tenant.id && existing.userId === user.id) {
        const reactivated: TenantMemberRecord = {
          ...existing,
          role: target.role,
          status: 'ACTIVE',
          deletedAt: null,
        };
        this.members.set(existing.id, reactivated);
        return { tenant, member: reactivated };
      }
    }

    const member: TenantMemberRecord = {
      id: uuid(),
      tenantId: tenant.id,
      userId: user.id,
      email: user.email,
      displayName: user.displayName || target.displayName || user.email.split('@')[0],
      role: target.role,
      status: 'ACTIVE',
      emailAlertsOptIn: true,
      invitedBy: target.invitedBy,
      joinedAt: ts,
      deletedAt: null,
    };
    this.members.set(member.id, member);
    return { tenant, member };
  }

  async listTenantApiKeys(tenantId: string): Promise<TenantApiKeyRecord[]> {
    const out: TenantApiKeyRecord[] = [];
    for (const k of this.apiKeys.values()) {
      if (k.tenantId === tenantId && !k.revokedAt) out.push(k);
    }
    return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async createTenantApiKey(input: {
    tenantId: string;
    workspaceId: string;
    name: string;
    keyPrefix: string;
    keyHash: string;
    scopes: string[];
    createdBy: string;
  }) {
    const rec: TenantApiKeyRecord = {
      id: uuid(),
      tenantId: input.tenantId,
      workspaceId: input.workspaceId,
      name: input.name,
      keyPrefix: input.keyPrefix,
      keyHash: input.keyHash,
      scopes: input.scopes,
      lastUsedAt: null,
      revokedAt: null,
      createdAt: nowIso(),
    };
    this.apiKeys.set(rec.id, rec);
    return rec;
  }

  async revokeTenantApiKey(tenantId: string, keyId: string): Promise<boolean> {
    const rec = this.apiKeys.get(keyId);
    if (!rec || rec.tenantId !== tenantId || rec.revokedAt) return false;
    rec.revokedAt = nowIso();
    this.apiKeys.set(keyId, rec);
    return true;
  }

  async findActiveApiKeyByHash(keyHash: string) {
    for (const rec of this.apiKeys.values()) {
      if (rec.keyHash === keyHash && !rec.revokedAt) {
        const tenant = this.tenants.get(rec.tenantId);
        const workspace = this.workspaces.get(rec.workspaceId);
        if (tenant && !tenant.deletedAt && workspace && !workspace.deletedAt) {
          rec.lastUsedAt = nowIso();
          this.apiKeys.set(rec.id, rec);
          return { apiKey: rec, tenant, workspace };
        }
      }
    }
    return null;
  }

  async listIntegrations(tenantId: string, workspaceId: string): Promise<IntegrationConfigRecord[]> {
    const list: IntegrationConfigRecord[] = [];
    for (const cfg of this.integrations.values()) {
      if (cfg.tenantId === tenantId && cfg.workspaceId === workspaceId) list.push(cfg);
    }
    return list;
  }

  async getIntegration(
    tenantId: string,
    workspaceId: string,
    provider: ConnectorSource
  ): Promise<IntegrationConfigRecord | null> {
    const key = `${tenantId}:${workspaceId}:${provider}`;
    return this.integrations.get(key) ?? null;
  }

  async upsertIntegration(input: Omit<IntegrationConfigRecord, 'id' | 'updatedAt'>) {
    const key = `${input.tenantId}:${input.workspaceId}:${input.provider}`;
    const existing = this.integrations.get(key);
    const rec: IntegrationConfigRecord = {
      ...input,
      id: existing?.id || uuid(),
      updatedAt: nowIso(),
    };
    this.integrations.set(key, rec);
    return rec;
  }

  async deleteIntegration(
    tenantId: string,
    workspaceId: string,
    provider: ConnectorSource
  ): Promise<boolean> {
    return this.integrations.delete(`${tenantId}:${workspaceId}:${provider}`);
  }

  async recordWebhookEventIdempotent(input: Omit<StoredWebhookEvent, 'id'>) {
    const dedupeKey = `${input.tenantId}:${input.source}:${input.externalEventId}`;
    const existing = this.webhookEvents.get(dedupeKey);
    if (existing) {
      return { inserted: false, event: existing };
    }
    const created: StoredWebhookEvent = {
      ...input,
      id: `evt_${input.source}_${crypto.randomBytes(6).toString('hex')}`,
    };
    this.webhookEvents.set(dedupeKey, created);
    return { inserted: true, event: created };
  }

  async listWebhookEvents(tenantId: string, limit = 100): Promise<StoredWebhookEvent[]> {
    const list: StoredWebhookEvent[] = [];
    for (const evt of this.webhookEvents.values()) {
      if (evt.tenantId === tenantId) list.push(evt);
    }
    return list.sort((a, b) => b.receivedAt.localeCompare(a.receivedAt)).slice(0, limit);
  }

  async listDeadLetterWebhookEvents(
    tenantId: string,
    limit = 100
  ): Promise<StoredWebhookEvent[]> {
    const list: StoredWebhookEvent[] = [];
    for (const evt of this.webhookEvents.values()) {
      if (evt.tenantId === tenantId && evt.status === 'DEAD_LETTER') list.push(evt);
    }
    return list
      .sort((a, b) => (b.deadLetteredAt || b.receivedAt).localeCompare(a.deadLetteredAt || a.receivedAt))
      .slice(0, limit);
  }

  async getWebhookEvent(tenantId: string, eventId: string): Promise<StoredWebhookEvent | null> {
    for (const evt of this.webhookEvents.values()) {
      if (evt.tenantId === tenantId && evt.id === eventId) return evt;
    }
    return null;
  }

  async claimWebhookJobsBatch(
    _workerId: string,
    limit = 20,
    nowIsoInput = nowIso()
  ): Promise<StoredWebhookEvent[]> {
    const nowMs = Date.parse(nowIsoInput);
    const due: Array<[string, StoredWebhookEvent]> = [];
    for (const [k, evt] of this.webhookEvents.entries()) {
      if (evt.status !== 'RECEIVED' && evt.status !== 'RETRYING') continue;
      const dueMs = Date.parse(evt.nextRetryAt || evt.receivedAt);
      if (Number.isFinite(dueMs) && dueMs <= nowMs) {
        due.push([k, evt]);
      }
    }
    due.sort((a, b) => a[1].receivedAt.localeCompare(b[1].receivedAt));
    const claimed: StoredWebhookEvent[] = [];
    for (const [k, evt] of due.slice(0, limit)) {
      const updated: StoredWebhookEvent = {
        ...evt,
        // Prevent double-claim within the same synchronous batch tick
        nextRetryAt: new Date(nowMs + 60_000).toISOString(),
      };
      this.webhookEvents.set(k, updated);
      claimed.push(updated);
    }
    return claimed;
  }

  async requeueWebhookEvent(
    tenantId: string,
    eventId: string
  ): Promise<StoredWebhookEvent | null> {
    for (const [k, evt] of this.webhookEvents.entries()) {
      if (evt.tenantId === tenantId && evt.id === eventId) {
        const next: StoredWebhookEvent = {
          ...evt,
          status: 'RECEIVED',
          retryCount: 0,
          lastError: '',
          deadLetteredAt: null,
          nextRetryAt: nowIso(),
          processedAt: null,
        };
        this.webhookEvents.set(k, next);
        return next;
      }
    }
    return null;
  }

  async updateWebhookEventStatus(
    tenantId: string,
    eventId: string,
    patch: Partial<
      Pick<
        StoredWebhookEvent,
        | 'status'
        | 'retryCount'
        | 'lastError'
        | 'processedAt'
        | 'ordersProcessed'
        | 'summary'
        | 'orders'
        | 'nextRetryAt'
        | 'deadLetteredAt'
      >
    >
  ) {
    for (const [k, evt] of this.webhookEvents.entries()) {
      if (evt.tenantId === tenantId && evt.id === eventId) {
        const next: StoredWebhookEvent = { ...evt, ...patch };
        this.webhookEvents.set(k, next);
        return next;
      }
    }
    return null;
  }

  async clearWebhookEvents(tenantId: string): Promise<void> {
    for (const [k, evt] of this.webhookEvents.entries()) {
      if (evt.tenantId === tenantId) this.webhookEvents.delete(k);
    }
  }

  async createStreamTicketRecord(input: {
    ticketHash: string;
    userId: string;
    tenantId: string;
    workspaceId: string;
    expiresAt: string;
  }): Promise<void> {
    const now = Date.now();
    for (const [k, v] of this.streamTickets.entries()) {
      if (Date.parse(v.expiresAt) <= now) this.streamTickets.delete(k);
    }
    this.streamTickets.set(input.ticketHash, {
      userId: input.userId,
      tenantId: input.tenantId,
      workspaceId: input.workspaceId,
      expiresAt: input.expiresAt,
    });
  }

  async consumeStreamTicketRecord(ticketHash: string): Promise<{
    userId: string;
    tenantId: string;
    workspaceId: string;
  } | null> {
    const entry = this.streamTickets.get(ticketHash);
    if (!entry) return null;
    this.streamTickets.delete(ticketHash);
    if (Date.parse(entry.expiresAt) <= Date.now()) return null;
    return {
      userId: entry.userId,
      tenantId: entry.tenantId,
      workspaceId: entry.workspaceId,
    };
  }

  async replaceRiskIndexOrders(
    tenantId: string,
    workspaceId: string,
    orders: CanonicalOrderPayload[]
  ): Promise<number> {
    const capped = orders.slice(0, 25000);
    this.riskIndex.set(`${tenantId}:${workspaceId}`, capped);
    return capped.length;
  }

  async getRiskIndexOrders(
    tenantId: string,
    workspaceId: string
  ): Promise<CanonicalOrderPayload[]> {
    return this.riskIndex.get(`${tenantId}:${workspaceId}`) ?? [];
  }

  async appendRiskIndexOrders(
    tenantId: string,
    workspaceId: string,
    orders: CanonicalOrderPayload[]
  ): Promise<number> {
    const key = `${tenantId}:${workspaceId}`;
    const existing = this.riskIndex.get(key) ?? [];
    const byId = new Map<string, CanonicalOrderPayload>();
    for (const o of existing) byId.set(o.orderId, o);
    for (const o of orders) byId.set(o.orderId, o);
    const merged = Array.from(byId.values()).slice(0, 25000);
    this.riskIndex.set(key, merged);
    return merged.length;
  }

  async listWorkspaceReviews(
    tenantId: string,
    workspaceId: string
  ): Promise<CustomerReviewStored[]> {
    return this.reviews.get(`${tenantId}:${workspaceId}`) ?? [];
  }

  async upsertWorkspaceReview(
    tenantId: string,
    workspaceId: string,
    review: CustomerReviewStored
  ): Promise<CustomerReviewStored> {
    const key = `${tenantId}:${workspaceId}`;
    const list = this.reviews.get(key) ?? [];
    const filtered = list.filter((r) => r.customerId !== review.customerId);
    filtered.unshift(review);
    this.reviews.set(key, filtered);
    return review;
  }

  async createBackup(input: {
    tenantId: string;
    workspaceId: string | null;
    createdBy: string | null;
    backupType: BackupType;
    ownerId: string;
    storeName: string;
    payload: WorkspaceBackupPayload;
  }): Promise<BackupDetailRecord> {
    const serialized = JSON.stringify(input.payload);
    const sizeBytes = Buffer.byteLength(serialized, 'utf8');
    const checksum = sha256Hex(serialized);
    const payloadEncrypted = encryptSecret(serialized);
    const createdAt = nowIso();
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    const summary: BackupSummaryRecord = {
      id: `bkp_${crypto.randomBytes(8).toString('hex')}`,
      tenant_id: input.tenantId,
      workspace_id: input.workspaceId,
      backup_type: input.backupType,
      owner_id: input.ownerId,
      store_name: input.storeName,
      record_counts: {
        orders: Array.isArray(input.payload.orders) ? input.payload.orders.length : 0,
        reviews: input.payload.reviews ? Object.keys(input.payload.reviews).length : 0,
        notifications: Array.isArray(input.payload.notifications)
          ? input.payload.notifications.length
          : 0,
        team: Array.isArray(input.payload.teamMembers) ? input.payload.teamMembers.length : 0,
      },
      size_bytes: sizeBytes,
      checksum_sha256: checksum,
      expires_at: expiresAt,
      created_at: createdAt,
    };
    this.backups.set(summary.id, { summary, payloadEncrypted });
    return { ...summary, payload: input.payload };
  }

  async listBackups(tenantId: string): Promise<BackupSummaryRecord[]> {
    const now = Date.now();
    const res: BackupSummaryRecord[] = [];
    for (const item of this.backups.values()) {
      if (item.summary.tenant_id === tenantId && Date.parse(item.summary.expires_at) >= now) {
        res.push(item.summary);
      }
    }
    return res.sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  async getBackupDetail(tenantId: string, backupId: string): Promise<BackupDetailRecord | null> {
    const item = this.backups.get(backupId);
    if (!item || item.summary.tenant_id !== tenantId) return null;
    const raw = decryptSecret(item.payloadEncrypted);
    if (sha256Hex(raw) !== item.summary.checksum_sha256) {
      throw new Error('Backup integrity checksum verification failed.');
    }
    return {
      ...item.summary,
      payload: JSON.parse(raw) as WorkspaceBackupPayload,
    };
  }

  async deleteBackup(tenantId: string, backupId: string): Promise<boolean> {
    const item = this.backups.get(backupId);
    if (!item || item.summary.tenant_id !== tenantId) return false;
    return this.backups.delete(backupId);
  }

  async recordAuditLog(input: Omit<AuditLogRecord, 'id' | 'createdAt'>): Promise<AuditLogRecord> {
    const rec: AuditLogRecord = {
      ...input,
      id: `aud_${crypto.randomBytes(6).toString('hex')}`,
      createdAt: nowIso(),
    };
    this.auditLogs.unshift(rec);
    if (this.auditLogs.length > 5000) this.auditLogs.length = 5000;
    return rec;
  }

  async listAuditLogs(tenantId: string, limit = 200): Promise<AuditLogRecord[]> {
    return this.auditLogs.filter((l) => l.tenantId === tenantId).slice(0, limit);
  }

  async recordEmailDelivery(
    input: Omit<EmailDeliveryLogRecord, 'deliveryId' | 'sentAt'>
  ): Promise<EmailDeliveryLogRecord> {
    const rec: EmailDeliveryLogRecord = {
      ...input,
      deliveryId: `mail_${crypto.randomBytes(6).toString('hex')}`,
      sentAt: nowIso(),
    };
    this.emailDeliveries.unshift(rec);
    if (this.emailDeliveries.length > 1000) this.emailDeliveries.length = 1000;
    return rec;
  }

  async listEmailDeliveries(tenantId: string, limit = 50): Promise<EmailDeliveryLogRecord[]> {
    return this.emailDeliveries.filter((d) => d.tenantId === tenantId).slice(0, limit);
  }

  async clearEmailDeliveries(tenantId: string): Promise<void> {
    this.emailDeliveries = this.emailDeliveries.filter((d) => d.tenantId !== tenantId);
  }

  async getSubscriptionAndEntitlements(tenantId: string) {
    let sub = this.subscriptions.get(tenantId);
    const ts = nowIso();
    if (!sub) {
      sub = {
        id: uuid(),
        tenantId,
        planId: 'FREE',
        billingCycle: 'MONTHLY',
        status: 'ACTIVE',
        provider: 'razorpay',
        providerCustomerId: '',
        providerSubscriptionId: '',
        providerOrderId: '',
        currentPeriodStart: ts,
        currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
        gracePeriodEndsAt: null,
        cancelAtPeriodEnd: false,
        canceledAt: null,
        scheduledPlanId: null,
        scheduledBillingCycle: null,
        lastBillingEventAt: null,
        lastBillingEventType: '',
        noticesSent: {},
        updatedAt: ts,
      };
      this.subscriptions.set(tenantId, sub);
    }

    const now = Date.now();
    const { effectivePlanId } = computeEntitlementsSnapshot(sub, now);
    if (
      sub.planId !== 'FREE' &&
      effectivePlanId === 'FREE' &&
      sub.status !== 'CANCELED' &&
      sub.status !== 'EXPIRED' &&
      sub.status !== 'HALTED' &&
      sub.status !== 'COMPLETED' &&
      sub.status !== 'AUTHENTICATED'
    ) {
      const nextStatus: SubscriptionStatus = sub.cancelAtPeriodEnd ? 'CANCELED' : 'EXPIRED';
      sub = {
        ...sub,
        status: nextStatus,
        planId: 'FREE',
        gracePeriodEndsAt: null,
        canceledAt: nextStatus === 'CANCELED' ? sub.canceledAt || ts : sub.canceledAt,
        updatedAt: ts,
      };
      this.subscriptions.set(tenantId, sub);
    }

    const computed = computeEntitlementsSnapshot(sub, now);
    return {
      subscription: sub,
      entitlements: computed.entitlements,
    };
  }

  async findSubscriptionByProviderId(
    providerSubscriptionId?: string,
    providerOrderId?: string
  ): Promise<SubscriptionRecord | null> {
    const subId = String(providerSubscriptionId || '').trim();
    const ordId = String(providerOrderId || '').trim();
    if (!subId && !ordId) return null;
    for (const sub of this.subscriptions.values()) {
      if (subId && sub.providerSubscriptionId === subId) return sub;
      if (ordId && sub.providerOrderId === ordId) return sub;
    }
    return null;
  }

  async listAllSubscriptions(): Promise<
    Array<{ subscription: SubscriptionRecord; tenant: TenantRecord }>
  > {
    const out: Array<{ subscription: SubscriptionRecord; tenant: TenantRecord }> = [];
    for (const sub of this.subscriptions.values()) {
      const tenant = this.tenants.get(sub.tenantId);
      if (tenant && !tenant.deletedAt) {
        out.push({ subscription: sub, tenant });
      }
    }
    return out;
  }

  async activateSubscriptionPlan(input: {
    tenantId: string;
    planId: SaasPlanId;
    billingCycle: BillingCycle;
    status: SubscriptionStatus;
    providerCustomerId?: string;
    providerSubscriptionId?: string;
    providerOrderId?: string;
    periodStartIso?: string;
    periodEndIso?: string;
    graceEndsIso?: string | null;
    cancelAtPeriodEnd?: boolean;
    canceledAtIso?: string | null;
    scheduledPlanId?: SaasPlanId | null;
    scheduledBillingCycle?: BillingCycle | null;
    lastBillingEventAtIso?: string | null;
    lastBillingEventType?: string;
  }) {
    const existing = (await this.getSubscriptionAndEntitlements(input.tenantId)).subscription;
    const ts = nowIso();
    const defaultDays = input.billingCycle === 'ANNUAL' ? 365 : 30;
    const next: SubscriptionRecord = {
      ...existing,
      planId: input.planId,
      billingCycle: input.billingCycle,
      status: input.status,
      providerCustomerId: input.providerCustomerId ?? existing.providerCustomerId,
      providerSubscriptionId: input.providerSubscriptionId ?? existing.providerSubscriptionId,
      providerOrderId: input.providerOrderId ?? existing.providerOrderId,
      currentPeriodStart: input.periodStartIso || ts,
      currentPeriodEnd:
        input.periodEndIso || new Date(Date.now() + defaultDays * 24 * 60 * 60 * 1000).toISOString(),
      gracePeriodEndsAt: input.graceEndsIso !== undefined ? input.graceEndsIso : null,
      cancelAtPeriodEnd: input.cancelAtPeriodEnd ?? false,
      canceledAt: input.canceledAtIso !== undefined ? input.canceledAtIso : null,
      scheduledPlanId:
        input.scheduledPlanId !== undefined ? input.scheduledPlanId : null,
      scheduledBillingCycle:
        input.scheduledBillingCycle !== undefined ? input.scheduledBillingCycle : null,
      lastBillingEventAt:
        input.lastBillingEventAtIso !== undefined
          ? input.lastBillingEventAtIso
          : existing.lastBillingEventAt,
      lastBillingEventType:
        input.lastBillingEventType !== undefined
          ? input.lastBillingEventType
          : existing.lastBillingEventType,
      updatedAt: ts,
    };
    this.subscriptions.set(input.tenantId, next);
    return next;
  }

  async cancelSubscription(tenantId: string, immediate: boolean) {
    const existing = (await this.getSubscriptionAndEntitlements(tenantId)).subscription;
    const ts = nowIso();
    const next: SubscriptionRecord = immediate
      ? {
          ...existing,
          planId: 'FREE',
          status: 'CANCELED',
          gracePeriodEndsAt: null,
          cancelAtPeriodEnd: false,
          canceledAt: ts,
          scheduledPlanId: null,
          scheduledBillingCycle: null,
          updatedAt: ts,
        }
      : {
          ...existing,
          cancelAtPeriodEnd: true,
          canceledAt: ts,
          scheduledPlanId: 'FREE',
          scheduledBillingCycle: null,
          updatedAt: ts,
        };
    this.subscriptions.set(tenantId, next);
    return next;
  }

  async resumeSubscription(tenantId: string) {
    const existing = (await this.getSubscriptionAndEntitlements(tenantId)).subscription;
    if (existing.planId === 'FREE' || existing.status === 'CANCELED' || existing.status === 'EXPIRED') {
      throw new Error('No active paid subscription available to resume.');
    }
    const ts = nowIso();
    const next: SubscriptionRecord = {
      ...existing,
      cancelAtPeriodEnd: false,
      canceledAt: null,
      scheduledPlanId: null,
      scheduledBillingCycle: null,
      updatedAt: ts,
    };
    this.subscriptions.set(tenantId, next);
    return next;
  }

  async schedulePlanChange(
    tenantId: string,
    scheduledPlanId: SaasPlanId | null,
    scheduledBillingCycle: BillingCycle | null
  ) {
    const existing = (await this.getSubscriptionAndEntitlements(tenantId)).subscription;
    const ts = nowIso();
    const next: SubscriptionRecord = {
      ...existing,
      scheduledPlanId,
      scheduledBillingCycle,
      cancelAtPeriodEnd: scheduledPlanId === 'FREE',
      canceledAt: scheduledPlanId === 'FREE' ? ts : null,
      updatedAt: ts,
    };
    this.subscriptions.set(tenantId, next);
    return next;
  }

  /** Test-only seam: lets failure-injection tests throw mid-way through startTrial. */
  trialStartFailureHook?: (stage: 'after_claims' | 'after_activation') => void;

  async startTrial(input: TrialStartInput): Promise<TrialStartOutcome<SubscriptionRecord>> {
    // Creates the default FREE row if needed. Everything after this point is synchronous (no awaits),
    // so concurrent callers cannot interleave; a thrown error restores the snapshot below.
    await this.getSubscriptionAndEntitlements(input.tenantId);
    const subBefore = this.subscriptions.get(input.tenantId);
    if (!subBefore) throw new Error('Subscription row missing.');
    const claimsBefore = new Map(this.trialClaims);
    try {
      const endMs = Date.parse(subBefore.currentPeriodEnd);
      if (subBefore.status === 'TRIALING' && Number.isFinite(endMs) && endMs > Date.now()) {
        throw new TrialStartRejected('ALREADY_ACTIVE');
      }
      if (subBefore.noticesSent[TRIAL_STARTED_NOTICE_KEY]) throw new TrialStartRejected('ALREADY_USED');
      if (subBefore.planId !== 'FREE') throw new TrialStartRejected('NOT_ELIGIBLE');

      for (const group of input.claimGroups) {
        for (const key of group) {
          const holder = this.trialClaims.get(key);
          if (holder && holder !== input.tenantId) throw new TrialStartRejected('CLAIM_CONFLICT');
        }
      }
      for (const group of input.claimGroups) {
        if (group[0]) this.trialClaims.set(group[0], input.tenantId);
      }
      for (const group of input.softClaimGroups || []) {
        if (group[0] && !this.trialClaims.has(group[0])) this.trialClaims.set(group[0], input.tenantId);
      }
      this.trialStartFailureHook?.('after_claims');

      const next: SubscriptionRecord = {
        ...subBefore,
        planId: input.planId,
        billingCycle: 'MONTHLY',
        status: 'TRIALING',
        currentPeriodStart: input.startIso,
        currentPeriodEnd: input.endIso,
        gracePeriodEndsAt: null,
        cancelAtPeriodEnd: false,
        canceledAt: null,
        scheduledPlanId: null,
        scheduledBillingCycle: null,
        lastBillingEventAt: input.startIso,
        lastBillingEventType: 'trial.started',
        noticesSent: { ...subBefore.noticesSent, [TRIAL_STARTED_NOTICE_KEY]: input.startIso },
        updatedAt: nowIso(),
      };
      this.subscriptions.set(input.tenantId, next);
      this.trialStartFailureHook?.('after_activation');
      return { status: 'STARTED', subscription: next };
    } catch (err) {
      this.subscriptions.set(input.tenantId, subBefore);
      this.trialClaims = claimsBefore;
      if (err instanceof TrialStartRejected) return { status: err.reason };
      throw err;
    }
  }

  async clearSubscriptionNotice(tenantId: string, noticeKey: string): Promise<void> {
    const existing = this.subscriptions.get(tenantId);
    if (!existing || !(noticeKey in existing.noticesSent)) return;
    const rest = { ...existing.noticesSent };
    delete rest[noticeKey];
    this.subscriptions.set(tenantId, { ...existing, noticesSent: rest });
  }

  async markSubscriptionNoticeSent(
    tenantId: string,
    noticeKey: string,
    sentIso = nowIso()
  ): Promise<SubscriptionRecord | null> {
    const existing = this.subscriptions.get(tenantId);
    if (!existing) return null;
    if (existing.noticesSent[noticeKey]) return null;
    const next: SubscriptionRecord = {
      ...existing,
      noticesSent: { ...existing.noticesSent, [noticeKey]: sentIso },
      updatedAt: nowIso(),
    };
    this.subscriptions.set(tenantId, next);
    return next;
  }

  async findPendingCheckoutSession(
    tenantId: string,
    planId: SaasPlanId,
    billingCycle: BillingCycle,
    currency: 'INR' | 'USD',
    idempotencyKey?: string
  ): Promise<BillingCheckoutSessionRecord | null> {
    const now = Date.now();
    const key = String(idempotencyKey || '').trim();
    for (const s of this.checkoutSessions.values()) {
      if (s.tenantId !== tenantId || s.status !== 'PENDING') continue;
      if (key && s.idempotencyKey === key) return s;
      if (
        !key &&
        s.planId === planId &&
        s.billingCycle === billingCycle &&
        s.currency === currency &&
        now - Date.parse(s.createdAt) < 60_000
      ) {
        return s;
      }
    }
    return null;
  }

  async createOrReuseCheckoutSession(input: {
    tenantId: string;
    planId: SaasPlanId;
    billingCycle: BillingCycle;
    currency: 'INR' | 'USD';
    mode: 'razorpay' | 'sandbox';
    kind: 'subscription' | 'order';
    providerSubscriptionId: string;
    providerOrderId: string;
    amountMinor: number;
    prorationCreditMinor: number;
    netAmountMinor: number;
    idempotencyKey?: string;
  }): Promise<{ reused: boolean; session: BillingCheckoutSessionRecord }> {
    const existing = await this.findPendingCheckoutSession(
      input.tenantId,
      input.planId,
      input.billingCycle,
      input.currency,
      input.idempotencyKey
    );
    if (existing) {
      return { reused: true, session: existing };
    }
    const ts = nowIso();
    const session: BillingCheckoutSessionRecord = {
      id: uuid(),
      tenantId: input.tenantId,
      planId: input.planId,
      billingCycle: input.billingCycle,
      currency: input.currency,
      mode: input.mode,
      kind: input.kind,
      providerSubscriptionId: input.providerSubscriptionId,
      providerOrderId: input.providerOrderId,
      amountMinor: input.amountMinor,
      prorationCreditMinor: input.prorationCreditMinor,
      netAmountMinor: input.netAmountMinor,
      idempotencyKey: String(input.idempotencyKey || '').trim(),
      status: 'PENDING',
      createdAt: ts,
      updatedAt: ts,
    };
    this.checkoutSessions.set(session.id, session);
    return { reused: false, session };
  }

  async getCheckoutSessionByProviderId(
    providerId: string
  ): Promise<BillingCheckoutSessionRecord | null> {
    const clean = String(providerId || '').trim();
    if (!clean) return null;
    for (const s of this.checkoutSessions.values()) {
      if (s.providerSubscriptionId === clean || s.providerOrderId === clean) return s;
    }
    return null;
  }

  async completeCheckoutSession(sessionId: string): Promise<void> {
    const s = this.checkoutSessions.get(sessionId);
    if (s) {
      this.checkoutSessions.set(sessionId, { ...s, status: 'COMPLETED', updatedAt: nowIso() });
    }
  }

  async recordPaymentEventIdempotent(input: Omit<PaymentEventRecord, 'id' | 'processedAt'>) {
    const existing = this.paymentEvents.get(input.providerEventId);
    if (existing) return { inserted: false, event: existing };
    const created: PaymentEventRecord = {
      ...input,
      id: uuid(),
      processedAt: nowIso(),
    };
    this.paymentEvents.set(input.providerEventId, created);
    return { inserted: true, event: created };
  }

  async createInvoice(input: CreateGstInvoiceInput): Promise<InvoiceRecord> {
    const issuedAt = input.issuedAt || nowIso();
    const financialYear = getIndianFinancialYear(issuedAt);
    const seqKey = `${financialYear}:${input.documentType}`;
    const sequenceNumber = (this.invoiceSequences.get(seqKey) ?? 0) + 1;
    this.invoiceSequences.set(seqKey, sequenceNumber);

    const invoiceNumber = formatGstDocumentNumber(
      input.invoicePrefix,
      financialYear,
      sequenceNumber,
      input.documentType
    );

    const draft: InvoiceRecord = {
      id: uuid(),
      tenantId: input.tenantId,
      subscriptionId: input.subscriptionId,
      documentType: input.documentType,
      relatedInvoiceId: input.relatedInvoiceId ?? null,
      invoiceNumber,
      financialYear,
      sequenceNumber,
      planId: input.planId,
      billingCycle: input.billingCycle,
      subtotalMinor: input.subtotalMinor,
      taxRatePercent: input.taxRatePercent,
      taxType: input.taxType,
      cgstMinor: input.cgstMinor,
      sgstMinor: input.sgstMinor,
      igstMinor: input.igstMinor,
      taxAmountMinor: input.taxAmountMinor,
      amountMinor: input.amountMinor,
      currency: input.currency,
      sacCode: input.sacCode,
      lineItems: input.lineItems,
      sellerSnapshot: input.sellerSnapshot,
      buyerSnapshot: input.buyerSnapshot,
      status: input.status,
      providerPaymentId: input.providerPaymentId,
      razorpaySubscriptionId: input.razorpaySubscriptionId || '',
      razorpayOrderId: input.razorpayOrderId || '',
      pdfStorageBackend: input.storageDriver,
      pdfStorageKey: '',
      pdfChecksumSha256: '',
      emailedAt: null,
      issuedAt,
      paidAt: input.paidAt,
    };

    const encrypted = encryptInvoicePdf(draft, input.storageDriver);
    const record: InvoiceRecord = {
      ...draft,
      pdfStorageBackend: encrypted.pdfStorageBackend,
      pdfStorageKey: encrypted.pdfStorageKey,
      pdfChecksumSha256: encrypted.pdfChecksumSha256,
    };
    this.invoices.set(record.id, { record, pdfEncrypted: encrypted.pdfEncrypted });
    return record;
  }

  async getInvoiceById(tenantId: string, invoiceId: string): Promise<InvoiceRecord | null> {
    const item = this.invoices.get(invoiceId);
    if (!item || item.record.tenantId !== tenantId) return null;
    return item.record;
  }

  async getInvoicePdfBuffer(
    tenantId: string,
    invoiceId: string
  ): Promise<{ invoice: InvoiceRecord; pdfBuffer: Buffer } | null> {
    const item = this.invoices.get(invoiceId);
    if (!item || item.record.tenantId !== tenantId) return null;
    const pdfBuffer = item.pdfEncrypted
      ? decryptInvoicePdfBuffer(item.pdfEncrypted, item.record.pdfChecksumSha256)
      : renderGstInvoicePdfBuffer(item.record);
    return { invoice: item.record, pdfBuffer };
  }

  async findInvoiceByPaymentId(
    tenantId: string,
    providerPaymentId: string
  ): Promise<InvoiceRecord | null> {
    const clean = String(providerPaymentId || '').trim();
    if (!clean) return null;
    for (const item of this.invoices.values()) {
      if (
        item.record.tenantId === tenantId &&
        item.record.providerPaymentId === clean &&
        item.record.documentType === 'INVOICE'
      ) {
        return item.record;
      }
    }
    return null;
  }

  async markInvoiceEmailed(
    tenantId: string,
    invoiceId: string,
    sentIso = nowIso()
  ): Promise<void> {
    const item = this.invoices.get(invoiceId);
    if (item && item.record.tenantId === tenantId) {
      this.invoices.set(invoiceId, {
        ...item,
        record: { ...item.record, emailedAt: sentIso },
      });
    }
  }

  async markInvoiceRefundedByPaymentId(
    tenantId: string,
    providerPaymentId: string
  ): Promise<boolean> {
    if (!providerPaymentId) return false;
    let updated = false;
    for (const [id, item] of this.invoices.entries()) {
      if (
        item.record.tenantId === tenantId &&
        item.record.providerPaymentId === providerPaymentId &&
        item.record.documentType === 'INVOICE'
      ) {
        this.invoices.set(id, {
          ...item,
          record: { ...item.record, status: 'REFUNDED' },
        });
        updated = true;
      }
    }
    return updated;
  }

  async listInvoices(tenantId: string): Promise<InvoiceRecord[]> {
    const list: InvoiceRecord[] = [];
    for (const item of this.invoices.values()) {
      if (item.record.tenantId === tenantId) list.push(item.record);
    }
    return list.sort((a, b) => {
      const timeDiff = b.issuedAt.localeCompare(a.issuedAt);
      if (timeDiff !== 0) return timeDiff;
      return b.sequenceNumber - a.sequenceNumber;
    });
  }

  async getMonthlyUsage(tenantId: string, periodMonth = currentMonthKey()): Promise<UsageRecord> {
    const key = `${tenantId}:${periodMonth}`;
    let rec = this.usage.get(key);
    if (!rec) {
      rec = {
        tenantId,
        periodMonth,
        ordersIngested: 0,
        riskChecksExecuted: 0,
        webhooksProcessed: 0,
        emailsSent: 0,
        backupsCreated: 0,
      };
      this.usage.set(key, rec);
    }
    return { ...rec };
  }

  async consumeQuotaAtomic(
    tenantId: string,
    metric:
      | 'ordersIngested'
      | 'riskChecksExecuted'
      | 'webhooksProcessed'
      | 'emailsSent'
      | 'backupsCreated',
    delta: number,
    limit: number | null,
    periodMonth = currentMonthKey()
  ) {
    if (delta < 0) throw new Error('Quota delta must be non-negative.');
    const key = `${tenantId}:${periodMonth}`;
    const rec = await this.getMonthlyUsage(tenantId, periodMonth);
    const current = rec[metric];
    if (limit !== null && current + delta > limit) {
      return { allowed: false, currentUsage: current, limitValue: limit };
    }
    rec[metric] = current + delta;
    this.usage.set(key, rec);
    return { allowed: true, currentUsage: rec[metric], limitValue: limit };
  }
}
