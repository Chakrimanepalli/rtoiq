import Papa from 'papaparse';
import {
  CustomerRiskProfile,
  MIN_PINCODE_SAMPLE,
  NormalizedOrder,
  PincodeRiskMetric,
  isCodPayment,
  orderGmvValue,
} from './riskEngine';
import { sanitizeCsvRows } from './exportSafe';

export interface PlaybookConfig {
  autoVerifyHighCod: boolean;
  highCodVerifyAmount: number;
  autoHoldIdentityRings: boolean;
  autoBlockHighRtoZones: boolean;
  autoEmailOnRtoSurge: boolean;
}

export const DEFAULT_PLAYBOOK_CONFIG: PlaybookConfig = {
  autoVerifyHighCod: true,
  highCodVerifyAmount: 2500,
  autoHoldIdentityRings: true,
  autoBlockHighRtoZones: true,
  autoEmailOnRtoSurge: true,
};

export interface PlaybookImpactSummary {
  highCodOrdersCount: number;
  highCodOrdersValue: number;
  ringCustomersCount: number;
  blockedZonesCount: number;
  highCodSampleOrders: NormalizedOrder[];
}

export interface OperatorAuditEntry {
  auditId: string;
  timestamp: string;
  actor: string;
  role: string;
  action: string;
  detail: string;
}

const MAX_AUDIT_ENTRIES = 120;
// Volatile runtime memory store — audit trails & tenant workspaces come from authenticated backend APIs
const memoryWsStore = new Map<string, string>();

function readWsMemory(key: string): string | null {
  return memoryWsStore.get(key) ?? null;
}

function writeWsMemory(key: string, value: string): void {
  memoryWsStore.set(key, value);
}

function wsPrefix(ownerId: string, storeName: string): string {
  const cleanOwner = String(ownerId || 'demo').replace(/[^a-zA-Z0-9_-]/g, '_');
  const cleanStore = String(storeName || 'UrbanLoom D2C')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_');
  return `rs_ws_${cleanOwner}_${cleanStore}`;
}

export function loadStoreWorkspaces(ownerId: string, activeStoreName: string): string[] {
  const cleanOwner = String(ownerId || 'demo').replace(/[^a-zA-Z0-9_-]/g, '_');
  const key = `rs_stores_${cleanOwner}`;
  const defaults = ['UrbanLoom D2C'];
  try {
    const raw = readWsMemory(key);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    const list = Array.isArray(parsed)
      ? parsed.map((s) => String(s || '').trim()).filter(Boolean)
      : [];
    const merged = Array.from(new Set([...defaults, ...list, activeStoreName.trim()].filter(Boolean)));
    return merged.slice(0, 15);
  } catch {
    return Array.from(new Set([...defaults, activeStoreName.trim()].filter(Boolean)));
  }
}

export function registerStoreWorkspace(ownerId: string, storeName: string): string[] {
  const cleanOwner = String(ownerId || 'demo').replace(/[^a-zA-Z0-9_-]/g, '_');
  const cleanName = String(storeName || '').trim().slice(0, 100);
  const current = loadStoreWorkspaces(cleanOwner, cleanName || 'UrbanLoom D2C');
  const next = cleanName ? Array.from(new Set([...current, cleanName])).slice(0, 15) : current;
  writeWsMemory(`rs_stores_${cleanOwner}`, JSON.stringify(next));
  return next;
}

export function removeStoreWorkspace(ownerId: string, storeName: string): string[] {
  const cleanOwner = String(ownerId || 'demo').replace(/[^a-zA-Z0-9_-]/g, '_');
  const current = loadStoreWorkspaces(cleanOwner, 'UrbanLoom D2C');
  const next = current.filter((name) => name !== storeName);
  const final = next.length > 0 ? next : ['UrbanLoom D2C'];
  writeWsMemory(`rs_stores_${cleanOwner}`, JSON.stringify(final));
  return final;
}

export function loadPlaybookConfig(ownerId: string, storeName: string): PlaybookConfig {
  try {
    const raw = readWsMemory(`${wsPrefix(ownerId, storeName)}_playbooks`);
    if (!raw) return DEFAULT_PLAYBOOK_CONFIG;
    const parsed = JSON.parse(raw) as Partial<PlaybookConfig>;
    return {
      autoVerifyHighCod: parsed.autoVerifyHighCod ?? true,
      highCodVerifyAmount: Math.min(
        1_000_000,
        Math.max(0, Number(parsed.highCodVerifyAmount ?? 2500))
      ),
      autoHoldIdentityRings: parsed.autoHoldIdentityRings ?? true,
      autoBlockHighRtoZones: parsed.autoBlockHighRtoZones ?? true,
      autoEmailOnRtoSurge: parsed.autoEmailOnRtoSurge ?? true,
    };
  } catch {
    return DEFAULT_PLAYBOOK_CONFIG;
  }
}

export function savePlaybookConfig(
  ownerId: string,
  storeName: string,
  config: PlaybookConfig
): void {
  writeWsMemory(`${wsPrefix(ownerId, storeName)}_playbooks`, JSON.stringify(config));
}

export function evaluatePlaybookImpact(
  orders: NormalizedOrder[],
  customers: CustomerRiskProfile[],
  pincodes: PincodeRiskMetric[],
  config: PlaybookConfig,
  rtoAlertThreshold: number
): PlaybookImpactSummary {
  const customerScoreMap = new Map<string, number>();
  let ringCustomersCount = 0;

  for (const c of customers) {
    customerScoreMap.set(c.customerId, c.riskScore);
    if (c.sharedPhoneAccounts.length > 0 || c.sharedAddressAccounts.length > 0) {
      ringCustomersCount += 1;
    }
  }

  const highCodSampleOrders: NormalizedOrder[] = [];
  let highCodOrdersValue = 0;

  for (const ord of orders) {
    if (!isCodPayment(ord.paymentMode)) continue;
    const val = orderGmvValue(ord);
    const score = customerScoreMap.get(ord.customerId) ?? 0;
    if (val >= config.highCodVerifyAmount && (score >= 25 || ord.orderStatus === 'RTO')) {
      highCodSampleOrders.push(ord);
      highCodOrdersValue += val;
    }
  }

  const blockedZonesCount = pincodes.filter(
    (p) => p.orders >= MIN_PINCODE_SAMPLE && p.rtoRate * 100 >= rtoAlertThreshold
  ).length;

  return {
    highCodOrdersCount: highCodSampleOrders.length,
    highCodOrdersValue,
    ringCustomersCount,
    blockedZonesCount,
    highCodSampleOrders,
  };
}

export function loadAuditTrail(ownerId: string, storeName: string): OperatorAuditEntry[] {
  try {
    const raw = readWsMemory(`${wsPrefix(ownerId, storeName)}_audit`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OperatorAuditEntry[]) : [];
  } catch {
    return [];
  }
}

export function appendAuditEntry(
  ownerId: string,
  storeName: string,
  entry: Omit<OperatorAuditEntry, 'auditId' | 'timestamp'>
): OperatorAuditEntry[] {
  const existing = loadAuditTrail(ownerId, storeName);
  const nextEntry: OperatorAuditEntry = {
    auditId: `aud_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    actor: String(entry.actor || 'Operator').slice(0, 100),
    role: String(entry.role || 'Owner').slice(0, 40),
    action: String(entry.action || 'Action').slice(0, 80),
    detail: String(entry.detail || '').slice(0, 240),
  };
  const next = [nextEntry, ...existing].slice(0, MAX_AUDIT_ENTRIES);
  writeWsMemory(`${wsPrefix(ownerId, storeName)}_audit`, JSON.stringify(next));
  return next;
}

export function clearAuditTrail(ownerId: string, storeName: string): void {
  writeWsMemory(`${wsPrefix(ownerId, storeName)}_audit`, JSON.stringify([]));
}

export function downloadAuditTrailCsv(
  entries: OperatorAuditEntry[],
  storeName: string
): void {
  const safeRows = sanitizeCsvRows(
    entries.map((e) => ({
      timestamp: e.timestamp,
      operator: e.actor,
      role: e.role,
      action: e.action,
      detail: e.detail,
    }))
  );
  const csv = Papa.unparse(safeRows);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const slug = storeName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  link.href = url;
  link.download = `${slug || 'rtoiq'}-audit-trail.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
