import { NormalizedOrder, isHighValueOrder, orderGmvValue } from './riskEngine';
import { QuarantinedRow } from './importPipeline';
import { BLUEPRINT_CONSTRAINTS, clampString, sanitizeId } from '../firebase';

export interface ImportHistoryEntry {
  importId: string;
  datasetFingerprint?: string;
  qualityScore?: number;
  version: number;
  fileName: string;
  importedAt: string;
  ownerId: string;
  storeName: string;
  rowsRead: number;
  rowsAccepted: number;
  rowsQuarantined: number;
  duplicatesRemoved: number;
  conflictingDuplicates: number;
  repairedValueCount: number;
  quarantinedSample: QuarantinedRow[];
}

export interface PersistedWorkspaceSnapshot {
  version: number;
  datasetFingerprint?: string;
  isDemoOnly?: boolean;
  ownerId: string;
  storeName: string;
  updatedAt: string;
  orders: NormalizedOrder[];
  persistedLocally: boolean;
  persistenceWarning?: string;
}

/** Firestore writeBatch accepts at most 500 operations. */
export const FIRESTORE_WRITE_BATCH_LIMIT = 500;

/**
 * Hard ceiling on orders one account may store in Firestore (matches the open-access
 * plan's monthly order limit on the server). Stops runaway writes / storage cost.
 */
export const MAX_CLOUD_ORDERS_PER_ACCOUNT = 25_000;

export interface CloudOrderPayload {
  ownerId: string;
  orderId: string;
  orderDate: string;
  customerId: string;
  phone: string;
  address: string;
  pincode: string;
  paymentMode: string;
  orderValue: number;
  orderStatus: string;
  returnFlag: boolean;
  refundFlag: boolean;
  returnReason: string;
}

export interface CloudSyncBatch {
  payloads: CloudOrderPayload[];
  batches: CloudOrderPayload[][];
  skipped: { orderId: string; reason: string }[];
  highValueFlagged: number;
}

/**
 * Builds Firestore order writes for every order. Does not drop rows after 150,
 * does not cap order values, and does not invent customer ids, phones, addresses,
 * pincodes, dates, or statuses.
 */
export function prepareCloudOrderSync(
  ownerId: string,
  orders: NormalizedOrder[],
  options: { enforceLimit?: boolean } = {}
): CloudSyncBatch {
  const enforceLimit = options.enforceLimit !== false;
  const payloads: CloudOrderPayload[] = [];
  const skipped: { orderId: string; reason: string }[] = [];
  let highValueFlagged = 0;

  for (const ord of orders) {
    const orderId = sanitizeId(ord.orderId, BLUEPRINT_CONSTRAINTS.MAX_ORDER_ID_LENGTH);
    const orderDate = clampString(ord.orderDate, 32);
    const paymentMode = clampString(ord.paymentMode, BLUEPRINT_CONSTRAINTS.MAX_PAYMENT_MODE_LENGTH);
    const orderStatus = clampString(ord.orderStatus, BLUEPRINT_CONSTRAINTS.MAX_ORDER_STATUS_LENGTH);
    const orderValue = orderGmvValue(ord);
    if (!orderId || !orderDate || !paymentMode || !orderStatus || orderValue < 0) {
      skipped.push({
        orderId: orderId || String(ord.orderId || ''),
        reason: 'Missing order id, date, payment mode, or status, or a non-finite value. Nothing was invented.',
      });
      continue;
    }
    if (enforceLimit && payloads.length >= MAX_CLOUD_ORDERS_PER_ACCOUNT) {
      skipped.push({
        orderId,
        reason: `Cloud limit of ${MAX_CLOUD_ORDERS_PER_ACCOUNT.toLocaleString('en-US')} orders per account reached.`,
      });
      continue;
    }
    if (isHighValueOrder(ord)) highValueFlagged += 1;
    payloads.push({
      ownerId,
      orderId,
      orderDate,
      customerId: clampString(ord.customerId, BLUEPRINT_CONSTRAINTS.MAX_CUSTOMER_ID_LENGTH),
      phone: clampString(ord.phone, BLUEPRINT_CONSTRAINTS.MAX_PHONE_LENGTH),
      address: clampString(ord.address, BLUEPRINT_CONSTRAINTS.MAX_ADDRESS_LENGTH),
      pincode: clampString(ord.pincode, BLUEPRINT_CONSTRAINTS.MAX_PINCODE_LENGTH),
      paymentMode,
      orderStatus,
      orderValue,
      returnFlag: Boolean(ord.returnFlag),
      refundFlag: Boolean(ord.refundFlag),
      returnReason: clampString(ord.returnReason, BLUEPRINT_CONSTRAINTS.MAX_RETURN_REASON_LENGTH),
    });
  }

  const batches: CloudOrderPayload[][] = [];
  for (let i = 0; i < payloads.length; i += FIRESTORE_WRITE_BATCH_LIMIT) {
    batches.push(payloads.slice(i, i + FIRESTORE_WRITE_BATCH_LIMIT));
  }
  return { payloads, batches, skipped, highValueFlagged };
}

export interface CloudOrderDeltaResult {
  toCreate: CloudOrderPayload[];
  toUpdateMutable: CloudOrderPayload[];
  toRecreate: CloudOrderPayload[];
  toDeleteOrderIds: string[];
  unchangedCount: number;
  skipped: { orderId: string; reason: string }[];
  highValueFlagged: number;
  totalOps: number;
}

export function computeCloudOrderDelta(
  ownerId: string,
  nextOrders: NormalizedOrder[],
  existingOrders: NormalizedOrder[]
): CloudOrderDeltaResult {
  const prep = prepareCloudOrderSync(ownerId, nextOrders);
  const existingPrep = prepareCloudOrderSync(ownerId, existingOrders, { enforceLimit: false });

  const existingById = new Map<string, CloudOrderPayload>();
  for (const ex of existingPrep.payloads) {
    existingById.set(ex.orderId, ex);
  }

  const nextById = new Map<string, CloudOrderPayload>();
  for (const nx of prep.payloads) {
    nextById.set(nx.orderId, nx);
  }

  const toCreate: CloudOrderPayload[] = [];
  const toUpdateMutable: CloudOrderPayload[] = [];
  const toRecreate: CloudOrderPayload[] = [];
  const toDeleteOrderIds: string[] = [];
  let unchangedCount = 0;

  for (const nx of prep.payloads) {
    const ex = existingById.get(nx.orderId);
    if (!ex) {
      toCreate.push(nx);
      continue;
    }

    const immutableChanged =
      ex.orderDate !== nx.orderDate ||
      ex.customerId !== nx.customerId ||
      ex.phone !== nx.phone ||
      ex.address !== nx.address ||
      ex.pincode !== nx.pincode ||
      ex.paymentMode !== nx.paymentMode ||
      ex.orderValue !== nx.orderValue;

    if (immutableChanged) {
      toRecreate.push(nx);
      continue;
    }

    const mutableChanged =
      ex.orderStatus !== nx.orderStatus ||
      ex.returnFlag !== nx.returnFlag ||
      ex.refundFlag !== nx.refundFlag ||
      ex.returnReason !== nx.returnReason;

    if (mutableChanged) {
      toUpdateMutable.push(nx);
    } else {
      unchangedCount += 1;
    }
  }

  for (const ex of existingPrep.payloads) {
    if (!nextById.has(ex.orderId)) {
      toDeleteOrderIds.push(ex.orderId);
    }
  }

  const totalOps =
    toDeleteOrderIds.length +
    toRecreate.length * 2 +
    toCreate.length +
    toUpdateMutable.length;

  return {
    toCreate,
    toUpdateMutable,
    toRecreate,
    toDeleteOrderIds,
    unchangedCount,
    skipped: prep.skipped,
    highValueFlagged: prep.highValueFlagged,
    totalOps,
  };
}

/**
 * Purges any legacy PII, backup, team, or plan keys left in browser localStorage
 * from pre-hardening versions so buyer PII never remains unencrypted in browser storage.
 */
export function purgeLegacySensitiveLocalStorage(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const keysToDelete: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (!k) continue;
      if (
        k.startsWith('rs_ws_') ||
        k.startsWith('rs_local_accounts') ||
        k.startsWith('rs_plan_') ||
        k.startsWith('rs_stores_') ||
        k === 'rs_active_operator'
      ) {
        keysToDelete.push(k);
      }
    }
    for (const k of keysToDelete) {
      localStorage.removeItem(k);
    }
  } catch {
    // Ignore storage cleanup errors in restricted sandboxes
  }
}

function getWorkspacePrefix(ownerId: string, storeName = 'default_store'): string {
  const cleanOwner = String(ownerId || 'demo').replace(/[^a-zA-Z0-9_-]/g, '_');
  const cleanStore = String(storeName || 'default_store')
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_');
  return `rs_ws_${cleanOwner}_${cleanStore}`;
}

// Strict volatile runtime memory ONLY — buyer PII, orders, reviews, and history are NEVER written to localStorage
const memorySnapshots = new Map<string, PersistedWorkspaceSnapshot>();
const memoryImportHistory = new Map<string, ImportHistoryEntry[]>();

export function isLegacyCachedDemoSnapshot(snapshot: PersistedWorkspaceSnapshot | null): boolean {
  if (!snapshot || !Array.isArray(snapshot.orders) || snapshot.orders.length === 0) {
    return false;
  }
  if (snapshot.isDemoOnly) {
    return true;
  }
  const orders = snapshot.orders;
  if (orders.length === 70) {
    const first = orders[0]?.orderId;
    const last = orders[orders.length - 1]?.orderId;
    if (
      (first === 'ORD0001' && last === 'ORD0070') ||
      orders.every((o) => /^ORD00(?:[0-6]\d|70)$/.test(o.orderId))
    ) {
      return true;
    }
  }
  if (orders.length === 73) {
    const ids = new Set(orders.map((o) => o.orderId));
    if (ids.has('ORD0001') && ids.has('ORD0070') && ids.has('ORD0071') && ids.has('ORD0073')) {
      return true;
    }
  }
  if (orders.length === 10000) {
    if (orders[0]?.orderId === 'ORD00001' && orders[9999]?.orderId === 'ORD10000') {
      return true;
    }
  }
  if (orders.length === 11 && orders.some((o) => o.orderId === 'MSY-1001')) {
    return true;
  }
  return false;
}

export function saveWorkspaceDataset(
  ownerId: string,
  storeName: string,
  orders: NormalizedOrder[],
  datasetFingerprint?: string,
  options?: { isDemoOnly?: boolean }
): PersistedWorkspaceSnapshot {
  const key = `${getWorkspacePrefix(ownerId, storeName)}_dataset`;
  const existing = loadWorkspaceDataset(ownerId, storeName);
  const isSameFingerprint =
    Boolean(datasetFingerprint) &&
    existing?.datasetFingerprint === datasetFingerprint &&
    existing?.orders.length === orders.length;

  const nextVersion = isSameFingerprint
    ? existing!.version
    : (existing?.version ?? 0) + 1;

  const snapshot: PersistedWorkspaceSnapshot = {
    version: nextVersion,
    datasetFingerprint,
    isDemoOnly: options?.isDemoOnly ?? false,
    ownerId: ownerId || 'demo',
    storeName: storeName || 'UrbanLoom D2C',
    updatedAt: new Date().toISOString(),
    orders,
    persistedLocally: false,
  };

  memorySnapshots.set(key, snapshot);
  return snapshot;
}

export function loadWorkspaceDataset(
  ownerId: string,
  storeName: string,
  options?: { skipDemo?: boolean }
): PersistedWorkspaceSnapshot | null {
  const key = `${getWorkspacePrefix(ownerId, storeName)}_dataset`;
  if (memorySnapshots.has(key)) {
    const cached = memorySnapshots.get(key)!;
    if (options?.skipDemo && isLegacyCachedDemoSnapshot(cached)) {
      memorySnapshots.delete(key);
      return null;
    }
    return cached;
  }
  return null;
}

export function recordImportHistoryEntry(
  ownerId: string,
  storeName: string,
  entry: Omit<ImportHistoryEntry, 'importId' | 'version' | 'importedAt' | 'ownerId' | 'storeName'>
): ImportHistoryEntry {
  const key = `${getWorkspacePrefix(ownerId, storeName)}_imports`;
  const current = loadImportHistory(ownerId, storeName);

  if (entry.datasetFingerprint) {
    const existingMatch = current.find(
      (item) => item.datasetFingerprint === entry.datasetFingerprint
    );
    if (existingMatch) {
      return existingMatch;
    }
  }

  const nextVersion = current.length + 1;

  const fullEntry: ImportHistoryEntry = {
    ...entry,
    importId: entry.datasetFingerprint
      ? `IMP-${entry.datasetFingerprint.slice(3, 11)}`
      : `IMP-${String(nextVersion).padStart(4, '0')}`,
    version: nextVersion,
    importedAt: new Date().toISOString(),
    ownerId: ownerId || 'demo',
    storeName: storeName || 'UrbanLoom D2C',
    quarantinedSample: entry.quarantinedSample.slice(0, 50),
  };

  const updated = [fullEntry, ...current].slice(0, 25);
  memoryImportHistory.set(key, updated);
  return fullEntry;
}

export function loadImportHistory(ownerId: string, storeName: string): ImportHistoryEntry[] {
  const key = `${getWorkspacePrefix(ownerId, storeName)}_imports`;
  return memoryImportHistory.get(key) ?? [];
}

export interface PersistedReviewItem {
  reviewId: string;
  ownerId: string;
  customerId: string;
  decision: 'approved' | 'watchlist' | 'cod_restricted' | 'manual_verification';
  notes: string;
  riskScoreAtReview: number;
  updatedAt?: unknown;
}

export interface PersistedProfileSettings {
  displayName: string;
  storeName: string;
  pushEnabled: boolean;
  highRiskThreshold: number;
  rtoAlertThreshold: number;
}

const memoryReviews = new Map<string, Record<string, PersistedReviewItem>>();
const memoryProfiles = new Map<string, PersistedProfileSettings>();

export function saveWorkspaceReviews(
  ownerId: string,
  storeName: string,
  reviews: Record<string, PersistedReviewItem>
): void {
  const key = `${getWorkspacePrefix(ownerId, storeName)}_reviews`;
  memoryReviews.set(key, reviews);
}

export function loadWorkspaceReviews(
  ownerId: string,
  storeName: string
): Record<string, PersistedReviewItem> {
  const key = `${getWorkspacePrefix(ownerId, storeName)}_reviews`;
  return memoryReviews.get(key) ?? {};
}

export function saveWorkspaceProfile(
  ownerId: string,
  profile: PersistedProfileSettings
): void {
  const cleanOwner = String(ownerId || 'demo').replace(/[^a-zA-Z0-9_-]/g, '_');
  memoryProfiles.set(`rs_ws_${cleanOwner}_profile`, profile);
}

export function loadWorkspaceProfile(ownerId: string): PersistedProfileSettings | null {
  const cleanOwner = String(ownerId || 'demo').replace(/[^a-zA-Z0-9_-]/g, '_');
  return memoryProfiles.get(`rs_ws_${cleanOwner}_profile`) ?? null;
}

export function clearWorkspaceStorage(ownerId: string, storeName: string): void {
  const prefix = getWorkspacePrefix(ownerId, storeName);
  const cleanOwner = String(ownerId || 'demo').replace(/[^a-zA-Z0-9_-]/g, '_');
  memorySnapshots.delete(`${prefix}_dataset`);
  memoryImportHistory.delete(`${prefix}_imports`);
  memoryReviews.delete(`${prefix}_reviews`);
  memoryProfiles.delete(`rs_ws_${cleanOwner}_profile`);
  purgeLegacySensitiveLocalStorage();
}
