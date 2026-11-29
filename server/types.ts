import type { CanonicalOrderPayload, ConnectorSource } from './connectors.ts';
import type { BillingCycle, SaasPlanId, SaasPlanLimits } from './plansCatalog.ts';

export type TenantRole = 'OWNER' | 'ADMIN' | 'ANALYST' | 'VIEWER';
export type MembershipStatus = 'ACTIVE' | 'SUSPENDED' | 'REVOKED';
export type InvitationStatus = 'PENDING' | 'ACCEPTED' | 'REVOKED' | 'EXPIRED';
export type SubscriptionStatus =
  | 'ACTIVE'
  | 'AUTHENTICATED'
  | 'TRIALING'
  | 'PENDING'
  | 'PAST_DUE'
  | 'GRACE_PERIOD'
  | 'HALTED'
  | 'CANCELED'
  | 'COMPLETED'
  | 'EXPIRED';

export interface UserRecord {
  id: string;
  firebaseUid: string;
  email: string;
  emailVerified: boolean;
  displayName: string;
  mfaEnrolled: boolean;
  disabledAt: string | null;
  revokedBefore: string | null;
  activeTenantId: string | null;
  dpdpConsentAt: string | null;
  dpdpConsentVersion: string;
  deletedAt: string | null;
  deletionScheduledFor: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TenantRecord {
  id: string;
  slug: string;
  name: string;
  ownerUserId: string;
  billingEmail: string;
  legalName: string;
  billingAddress: string;
  billingStateCode: string;
  billingStateName: string;
  gstin: string;
  pan: string;
  defaultCurrency: string;
  requireMfa: boolean;
  retentionDaysOrders: number;
  retentionDaysAudit: number;
  retentionDaysWebhooks: number;
  retentionDaysBackups: number;
  deletedAt: string | null;
  deletionScheduledFor: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TenantMemberRecord {
  id: string;
  tenantId: string;
  userId: string;
  email: string;
  displayName: string;
  role: TenantRole;
  status: MembershipStatus;
  emailAlertsOptIn: boolean;
  invitedBy: string | null;
  joinedAt: string;
  deletedAt: string | null;
}

export interface TenantInvitationRecord {
  id: string;
  tenantId: string;
  email: string;
  displayName: string;
  role: Exclude<TenantRole, 'OWNER'>;
  tokenHash: string;
  status: InvitationStatus;
  invitedBy: string;
  expiresAt: string;
  acceptedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface WorkspaceRecord {
  id: string;
  tenantId: string;
  name: string;
  slug: string;
  currencyCode: string;
  highRiskThreshold: number;
  rtoAlertThreshold: number;
  highCodVerifyAmount: number;
  playbookConfig: Record<string, unknown>;
  alertMailConfig: {
    emailAlertsEnabled: boolean;
    minSeverity: 'high' | 'medium' | 'all';
    recipients: string[];
  };
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface IntegrationConfigRecord {
  id: string;
  tenantId: string;
  workspaceId: string;
  provider: ConnectorSource;
  status: 'ACTIVE' | 'INACTIVE' | 'ERROR';
  storeHost: string;
  credentialsEncrypted: string;
  webhookSecretEncrypted: string;
  credentialsMask: string;
  webhookSecretMask: string;
  lastSyncedAt: string | null;
  lastError: string;
  updatedAt: string;
}

export interface StoredWebhookEvent {
  id: string;
  tenantId: string;
  workspaceId: string | null;
  source: ConnectorSource;
  topic: string;
  externalEventId: string;
  payloadSha256: string;
  verified: boolean;
  signatureNote: string;
  status: 'RECEIVED' | 'PROCESSED' | 'FAILED' | 'RETRYING' | 'DEAD_LETTER';
  retryCount: number;
  maxRetries?: number;
  lastError: string;
  ordersProcessed: number;
  summary: string;
  orders: CanonicalOrderPayload[];
  rawPayload?: unknown;
  nextRetryAt?: string;
  deadLetteredAt?: string | null;
  receivedAt: string;
  processedAt: string | null;
}

export interface SubscriptionRecord {
  id: string;
  tenantId: string;
  planId: SaasPlanId;
  billingCycle: BillingCycle;
  status: SubscriptionStatus;
  provider: 'razorpay';
  providerCustomerId: string;
  providerSubscriptionId: string;
  providerOrderId: string;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  gracePeriodEndsAt: string | null;
  cancelAtPeriodEnd: boolean;
  canceledAt: string | null;
  scheduledPlanId: SaasPlanId | null;
  scheduledBillingCycle: BillingCycle | null;
  lastBillingEventAt: string | null;
  lastBillingEventType: string;
  noticesSent: Record<string, string>;
  updatedAt: string;
}

export interface EntitlementSnapshot {
  tenantId: string;
  planId: SaasPlanId;
  status: SubscriptionStatus;
  daysLeft: number;
  isGracePeriod: boolean;
  cancelAtPeriodEnd: boolean;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  gracePeriodEndsAt: string | null;
  scheduledPlanId: SaasPlanId | null;
  limits: SaasPlanLimits;
}

export interface BillingCheckoutSessionRecord {
  id: string;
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
  idempotencyKey: string;
  status: 'PENDING' | 'COMPLETED' | 'EXPIRED';
  createdAt: string;
  updatedAt: string;
}

export interface PaymentEventRecord {
  id: string;
  tenantId: string | null;
  provider: 'razorpay';
  providerEventId: string;
  eventType: string;
  providerPaymentId: string;
  providerOrderId: string;
  providerSubscriptionId: string;
  amountMinor: number;
  currency: string;
  signatureVerified: boolean;
  status: string;
  processedAt: string;
}

export interface InvoiceLineItem {
  description: string;
  sacCode: string;
  quantity: number;
  unitPriceMinor: number;
  taxableMinor: number;
}

export interface InvoicePartySnapshot {
  legalName: string;
  address?: string;
  billingAddress?: string;
  stateCode: string;
  stateName?: string;
  gstin: string;
  pan?: string;
  billingEmail?: string;
}

export interface InvoiceRecord {
  id: string;
  tenantId: string;
  subscriptionId: string | null;
  documentType: 'INVOICE' | 'CREDIT_NOTE';
  relatedInvoiceId: string | null;
  invoiceNumber: string;
  financialYear: string;
  sequenceNumber: number;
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
  status: 'DRAFT' | 'OPEN' | 'PAID' | 'REFUNDED' | 'VOID';
  providerPaymentId: string;
  razorpaySubscriptionId: string;
  razorpayOrderId: string;
  pdfStorageBackend: string;
  pdfStorageKey: string;
  pdfChecksumSha256: string;
  emailedAt: string | null;
  issuedAt: string;
  paidAt: string | null;
}

export interface UsageRecord {
  tenantId: string;
  periodMonth: string;
  ordersIngested: number;
  riskChecksExecuted: number;
  webhooksProcessed: number;
  emailsSent: number;
  backupsCreated: number;
}

export type BackupType = 'manual' | 'pre_import' | 'pre_restore' | 'scheduled';

export interface WorkspaceBackupPayload {
  ownerId: string;
  storeName: string;
  orders: unknown[];
  reviews: Record<string, unknown>;
  notifications: unknown[];
  importHistory?: unknown[];
  teamMembers?: unknown[];
  alertMailConfig?: unknown;
  playbookConfig?: unknown;
  profile?: unknown;
}

export interface BackupSummaryRecord {
  id: string;
  tenant_id: string;
  workspace_id: string | null;
  backup_type: BackupType;
  owner_id: string;
  store_name: string;
  record_counts: {
    orders: number;
    reviews: number;
    notifications: number;
    team: number;
  };
  size_bytes: number;
  checksum_sha256: string;
  expires_at: string;
  created_at: string;
}

export interface BackupDetailRecord extends BackupSummaryRecord {
  payload: WorkspaceBackupPayload;
}

export interface AuditLogRecord {
  id: string;
  tenantId: string;
  workspaceId: string | null;
  actorUserId: string | null;
  actorLabel: string;
  actorRole: string;
  action: string;
  resourceType: string;
  resourceId: string;
  detail: string;
  ipHash: string;
  requestId: string;
  createdAt: string;
}

export interface EmailDeliveryLogRecord {
  deliveryId: string;
  tenantId: string;
  sentAt: string;
  recipients: string[]; // Masked email addresses in stored logs
  subject: string;
  severity: 'high' | 'medium' | 'low' | 'info';
  provider: 'smtp' | 'resend' | 'none';
  delivered: boolean;
  statusNote: string;
  messageId?: string;
}

export interface TenantApiKeyRecord {
  id: string;
  tenantId: string;
  workspaceId: string;
  name: string;
  keyPrefix: string;
  keyHash: string;
  scopes: string[];
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface CustomerReviewStored {
  customerId: string;
  decision: 'approved' | 'watchlist' | 'cod_restricted' | 'manual_verification';
  notes: string;
  riskScoreAtReview: number;
  updatedAt: string;
}

export interface AccountExportBundle {
  exportedAt: string;
  termsVersion: string;
  user: Omit<UserRecord, 'revokedBefore' | 'disabledAt'>;
  memberships: Array<{
    tenantId: string;
    tenantName: string;
    tenantSlug: string;
    role: TenantRole;
    status: MembershipStatus;
  }>;
  organizations: Array<{
    tenant: TenantRecord;
    workspaces: WorkspaceRecord[];
    orders: Array<CanonicalOrderPayload & { workspaceId: string }>;
    reviews: Array<CustomerReviewStored & { workspaceId: string }>;
    invoices: InvoiceRecord[];
    auditLogs: AuditLogRecord[];
    backupsSummary: BackupSummaryRecord[];
  }>;
}

export interface RetentionPurgeSummary {
  ranAt: string;
  expiredBackupsPurged: number;
  expiredWebhooksPurged: number;
  expiredOrdersPurged: number;
  expiredAuditLogsPurged: number;
  hardDeletedUsers: number;
  hardDeletedTenants: number;
  purgedFirebaseUids: string[];
}
