import { IS_PUBLIC_DEMO } from '../firebase';
import type { NormalizedOrder } from './riskEngine';
import type { ImportHistoryEntry } from './persistence';
import type { AlertMailConfig, TeamMemberRecord } from './teamAccess';
import type { PlaybookConfig } from './workspaces';

export type BackupType = 'manual' | 'pre_import' | 'pre_restore' | 'scheduled';

export interface WorkspaceBackupPayload {
  ownerId: string;
  storeName: string;
  orders: NormalizedOrder[];
  reviews: Record<string, unknown>;
  notifications: unknown[];
  importHistory?: ImportHistoryEntry[];
  teamMembers?: TeamMemberRecord[];
  alertMailConfig?: AlertMailConfig;
  playbookConfig?: PlaybookConfig;
  profile?: {
    displayName: string;
    storeName: string;
    pushEnabled: boolean;
    highRiskThreshold: number;
    rtoAlertThreshold: number;
  };
}

export interface BackupRecordCounts {
  orders: number;
  reviews: number;
  notifications: number;
  team: number;
}

export interface WorkspaceBackupSummary {
  id: string;
  backup_type: BackupType;
  owner_id: string;
  store_name: string;
  record_counts: BackupRecordCounts;
  size_bytes: number;
  created_at: string;
}

export interface WorkspaceBackupRecord extends WorkspaceBackupSummary {
  payload: WorkspaceBackupPayload;
}

// Volatile in-memory demo-only store (never browser localStorage — backups are server-encrypted in production)
const demoMemoryBackups = new Map<string, WorkspaceBackupRecord[]>();

function getDemoBackups(ownerId: string): WorkspaceBackupRecord[] {
  return demoMemoryBackups.get(ownerId || 'demo') ?? [];
}

function setDemoBackups(ownerId: string, records: WorkspaceBackupRecord[]): void {
  demoMemoryBackups.set(ownerId || 'demo', records.slice(0, 20));
}

function buildRecord(
  backupType: BackupType,
  ownerId: string,
  storeName: string,
  payload: WorkspaceBackupPayload
): WorkspaceBackupRecord {
  const serialized = JSON.stringify(payload);
  return {
    id: `demo_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    backup_type: backupType,
    owner_id: ownerId,
    store_name: storeName,
    record_counts: {
      orders: Array.isArray(payload.orders) ? payload.orders.length : 0,
      reviews: payload.reviews ? Object.keys(payload.reviews).length : 0,
      notifications: Array.isArray(payload.notifications) ? payload.notifications.length : 0,
      team: Array.isArray(payload.teamMembers) ? payload.teamMembers.length : 0,
    },
    size_bytes:
      typeof TextEncoder !== 'undefined'
        ? new TextEncoder().encode(serialized).length
        : serialized.length,
    created_at: new Date().toISOString(),
    payload,
  };
}

function toSummary(r: WorkspaceBackupRecord | WorkspaceBackupSummary): WorkspaceBackupSummary {
  return {
    id: r.id,
    backup_type: r.backup_type,
    owner_id: r.owner_id,
    store_name: r.store_name,
    record_counts: r.record_counts,
    size_bytes: r.size_bytes,
    created_at: r.created_at,
  };
}

async function parseErrorMessage(resp: Response, fallback: string): Promise<string> {
  try {
    const body = (await resp.json()) as { error?: string };
    if (body?.error) return body.error;
  } catch {
    // Ignore parse failure
  }
  return `${fallback} (HTTP ${resp.status})`;
}

export async function listWorkspaceBackups(
  ownerId: string,
  authHeaders: Record<string, string> = {}
): Promise<WorkspaceBackupSummary[]> {
  if (IS_PUBLIC_DEMO) {
    return getDemoBackups(ownerId).map(toSummary);
  }
  const resp = await fetch('/api/backups', { headers: authHeaders });
  if (!resp.ok) {
    throw new Error(await parseErrorMessage(resp, 'Failed to load server backups'));
  }
  const data = (await resp.json()) as { backups?: WorkspaceBackupSummary[] };
  return Array.isArray(data.backups) ? data.backups : [];
}

export async function createWorkspaceBackup(params: {
  backupType: BackupType;
  ownerId: string;
  storeName: string;
  payload: WorkspaceBackupPayload;
  authHeaders?: Record<string, string>;
}): Promise<WorkspaceBackupSummary> {
  const { backupType, ownerId, storeName, payload, authHeaders = {} } = params;
  if (IS_PUBLIC_DEMO) {
    const rec = buildRecord(backupType, ownerId, storeName, payload);
    setDemoBackups(ownerId, [rec, ...getDemoBackups(ownerId)]);
    return toSummary(rec);
  }
  const resp = await fetch('/api/backups', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders },
    body: JSON.stringify({ backupType, storeName, payload }),
  });
  if (!resp.ok) {
    throw new Error(await parseErrorMessage(resp, 'Failed to create encrypted server backup'));
  }
  const data = (await resp.json()) as { backup?: WorkspaceBackupRecord };
  if (!data.backup) {
    throw new Error('Server did not return a backup record.');
  }
  return toSummary(data.backup);
}

export async function getWorkspaceBackupDetail(
  backupId: string,
  ownerId: string,
  authHeaders: Record<string, string> = {}
): Promise<WorkspaceBackupRecord | null> {
  if (IS_PUBLIC_DEMO) {
    return getDemoBackups(ownerId).find((b) => b.id === backupId) ?? null;
  }
  const resp = await fetch(`/api/backups/${encodeURIComponent(backupId)}`, {
    headers: authHeaders,
  });
  if (resp.status === 404) return null;
  if (!resp.ok) {
    throw new Error(await parseErrorMessage(resp, 'Failed to load backup snapshot'));
  }
  const data = (await resp.json()) as { backup?: WorkspaceBackupRecord };
  return data.backup ?? null;
}

export async function restoreWorkspaceBackup(params: {
  backupId: string;
  ownerId: string;
  storeName: string;
  currentSnapshot: WorkspaceBackupPayload;
  authHeaders?: Record<string, string>;
}): Promise<WorkspaceBackupRecord> {
  const { backupId, ownerId, storeName, currentSnapshot, authHeaders = {} } = params;
  if (IS_PUBLIC_DEMO) {
    const target = getDemoBackups(ownerId).find((b) => b.id === backupId);
    if (!target) throw new Error('Selected backup snapshot could not be found.');
    const safety = buildRecord('pre_restore', ownerId, storeName, currentSnapshot);
    setDemoBackups(ownerId, [safety, ...getDemoBackups(ownerId)]);
    return target;
  }
  const resp = await fetch(`/api/backups/${encodeURIComponent(backupId)}/restore`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders },
    body: JSON.stringify({ currentSnapshot }),
  });
  if (!resp.ok) {
    throw new Error(await parseErrorMessage(resp, 'Failed to restore server backup'));
  }
  const data = (await resp.json()) as { backup?: WorkspaceBackupRecord };
  if (!data.backup) {
    throw new Error('Selected backup snapshot could not be found.');
  }
  return data.backup;
}

export async function deleteWorkspaceBackup(
  backupId: string,
  ownerId: string,
  authHeaders: Record<string, string> = {}
): Promise<void> {
  if (IS_PUBLIC_DEMO) {
    setDemoBackups(
      ownerId,
      getDemoBackups(ownerId).filter((b) => b.id !== backupId)
    );
    return;
  }
  const resp = await fetch(`/api/backups/${encodeURIComponent(backupId)}`, {
    method: 'DELETE',
    headers: authHeaders,
  });
  if (!resp.ok) {
    throw new Error(await parseErrorMessage(resp, 'Failed to delete server backup'));
  }
}

export function parseBackupJsonImport(
  rawText: string,
  targetOwnerId: string,
  fallbackStoreName: string
): WorkspaceBackupRecord {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('Selected file is not valid JSON.');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Backup JSON must contain a workspace snapshot object.');
  }

  const obj = parsed as Record<string, unknown>;
  const candidate =
    obj.payload && typeof obj.payload === 'object' && !Array.isArray(obj.payload)
      ? (obj.payload as Record<string, unknown>)
      : obj;

  if (!Array.isArray(candidate.orders)) {
    throw new Error('Backup JSON is missing an "orders" array.');
  }

  const rawOrders = candidate.orders.filter(
    (item): item is NormalizedOrder => Boolean(item && typeof item === 'object')
  );

  const normalizedStoreName =
    typeof candidate.storeName === 'string' && candidate.storeName.trim()
      ? candidate.storeName.trim()
      : fallbackStoreName;

  const rawProfile =
    candidate.profile && typeof candidate.profile === 'object'
      ? (candidate.profile as Record<string, unknown>)
      : undefined;

  const payload: WorkspaceBackupPayload = {
    ownerId: targetOwnerId,
    storeName: normalizedStoreName,
    orders: rawOrders,
    reviews:
      candidate.reviews && typeof candidate.reviews === 'object' && !Array.isArray(candidate.reviews)
        ? (candidate.reviews as Record<string, unknown>)
        : {},
    notifications: Array.isArray(candidate.notifications) ? candidate.notifications : [],
    importHistory: Array.isArray(candidate.importHistory)
      ? (candidate.importHistory as ImportHistoryEntry[])
      : undefined,
    teamMembers: Array.isArray(candidate.teamMembers)
      ? (candidate.teamMembers as TeamMemberRecord[])
      : undefined,
    alertMailConfig:
      candidate.alertMailConfig && typeof candidate.alertMailConfig === 'object'
        ? (candidate.alertMailConfig as AlertMailConfig)
        : undefined,
    playbookConfig:
      candidate.playbookConfig && typeof candidate.playbookConfig === 'object'
        ? (candidate.playbookConfig as PlaybookConfig)
        : undefined,
    profile: rawProfile
      ? {
          displayName: String(rawProfile.displayName || 'Store Ops'),
          storeName: String(rawProfile.storeName || normalizedStoreName),
          pushEnabled: rawProfile.pushEnabled !== false,
          highRiskThreshold: Number(rawProfile.highRiskThreshold ?? 50),
          rtoAlertThreshold: Number(rawProfile.rtoAlertThreshold ?? 20),
        }
      : undefined,
  };

  return buildRecord('manual', targetOwnerId, normalizedStoreName, payload);
}

export function clearLocalBackups(ownerId: string): void {
  demoMemoryBackups.delete(ownerId || 'demo');
}
