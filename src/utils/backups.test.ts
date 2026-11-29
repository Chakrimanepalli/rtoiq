import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearLocalBackups,
  createWorkspaceBackup,
  deleteWorkspaceBackup,
  getWorkspaceBackupDetail,
  listWorkspaceBackups,
  parseBackupJsonImport,
  restoreWorkspaceBackup,
  type WorkspaceBackupPayload,
  type WorkspaceBackupRecord,
} from './backups';

const samplePayload: WorkspaceBackupPayload = {
  ownerId: 'demo',
  storeName: 'UrbanLoom D2C',
  orders: [
    {
      orderId: 'ORD0001',
      orderDate: '2026-03-01',
      customerId: 'C001',
      phone: '9876543210',
      address: '12 Lake Road',
      pincode: '560001',
      paymentMode: 'COD',
      orderValue: 1850,
      orderStatus: 'Delivered',
      returnFlag: false,
      refundFlag: false,
      returnReason: '',
    },
  ],
  reviews: {},
  notifications: [],
};

describe('Client Workspace Backups (API client + JSON import parser)', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    clearLocalBackups('demo');
    const records = new Map<string, WorkspaceBackupRecord>();
    let seq = 1;

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method || 'GET').toUpperCase();

      if (url === '/api/backups' && method === 'GET') {
        const backups = Array.from(records.values()).map(({ payload: _p, ...summary }) => summary);
        return new Response(JSON.stringify({ backups }), { status: 200 });
      }

      if (url === '/api/backups' && method === 'POST') {
        const body = JSON.parse(String(init?.body || '{}')) as {
          backupType: WorkspaceBackupRecord['backup_type'];
          storeName: string;
          payload: WorkspaceBackupPayload;
        };
        const id = `bkp_${seq++}`;
        const rec: WorkspaceBackupRecord = {
          id,
          backup_type: body.backupType,
          owner_id: body.payload.ownerId || 'usr_1',
          store_name: body.storeName,
          record_counts: {
            orders: body.payload.orders.length,
            reviews: Object.keys(body.payload.reviews || {}).length,
            notifications: (body.payload.notifications || []).length,
            team: 0,
          },
          size_bytes: JSON.stringify(body.payload).length,
          created_at: new Date().toISOString(),
          payload: body.payload,
        };
        records.set(id, rec);
        return new Response(JSON.stringify({ backup: rec }), { status: 201 });
      }

      const restoreMatch = url.match(/^\/api\/backups\/([^/]+)\/restore$/);
      if (restoreMatch && method === 'POST') {
        const target = records.get(decodeURIComponent(restoreMatch[1]));
        if (!target) return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
        const body = JSON.parse(String(init?.body || '{}')) as {
          currentSnapshot: WorkspaceBackupPayload;
        };
        const safetyId = `bkp_${seq++}`;
        records.set(safetyId, {
          id: safetyId,
          backup_type: 'pre_restore',
          owner_id: target.owner_id,
          store_name: target.store_name,
          record_counts: {
            orders: body.currentSnapshot.orders.length,
            reviews: 0,
            notifications: 0,
            team: 0,
          },
          size_bytes: JSON.stringify(body.currentSnapshot).length,
          created_at: new Date().toISOString(),
          payload: body.currentSnapshot,
        });
        return new Response(JSON.stringify({ backup: target }), { status: 200 });
      }

      const itemMatch = url.match(/^\/api\/backups\/([^/]+)$/);
      if (itemMatch && method === 'GET') {
        const found = records.get(decodeURIComponent(itemMatch[1]));
        if (!found) return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
        return new Response(JSON.stringify({ backup: found }), { status: 200 });
      }
      if (itemMatch && method === 'DELETE') {
        records.delete(decodeURIComponent(itemMatch[1]));
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }

      return new Response(JSON.stringify({ error: 'Unexpected route' }), { status: 404 });
    }) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('creates, lists, restores with automatic pre_restore snapshot, and deletes backups', async () => {
    const authHeaders = { Authorization: 'Bearer tok_test', 'X-Tenant-Id': 'ten_test' };
    const created = await createWorkspaceBackup({
      backupType: 'manual',
      ownerId: 'demo',
      storeName: 'UrbanLoom D2C',
      payload: samplePayload,
      authHeaders,
    });

    expect(created.record_counts.orders).toBe(1);

    const list = await listWorkspaceBackups('demo', authHeaders);
    expect(list.some((b) => b.id === created.id)).toBe(true);

    const detail = await getWorkspaceBackupDetail(created.id, 'demo', authHeaders);
    expect(detail?.payload.orders).toHaveLength(1);

    const restored = await restoreWorkspaceBackup({
      backupId: created.id,
      ownerId: 'demo',
      storeName: 'UrbanLoom D2C',
      currentSnapshot: {
        ...samplePayload,
        orders: [],
      },
      authHeaders,
    });
    expect(restored.payload.orders).toHaveLength(1);

    const afterRestoreList = await listWorkspaceBackups('demo', authHeaders);
    expect(afterRestoreList.some((b) => b.backup_type === 'pre_restore')).toBe(true);

    await deleteWorkspaceBackup(created.id, 'demo', authHeaders);
    const afterDelete = await listWorkspaceBackups('demo', authHeaders);
    expect(afterDelete.some((b) => b.id === created.id)).toBe(false);
  });

  it('parses both BackupRestorePanel snapshot JSON and full workspace archive JSON', () => {
    const snapshotRecord = parseBackupJsonImport(
      JSON.stringify(samplePayload),
      'usr_abc123',
      'Fallback Store'
    );
    expect(snapshotRecord.owner_id).toBe('usr_abc123');
    expect(snapshotRecord.payload.ownerId).toBe('usr_abc123');
    expect(snapshotRecord.payload.orders).toHaveLength(1);
    expect(snapshotRecord.store_name).toBe('UrbanLoom D2C');

    const fullArchiveJson = JSON.stringify({
      exportedAt: '2026-04-01T10:00:00.000Z',
      storeName: 'Archive Store',
      currencyCode: 'INR',
      profile: {
        displayName: 'Founder',
        storeName: 'Archive Store',
        pushEnabled: true,
        highRiskThreshold: 60,
        rtoAlertThreshold: 25,
      },
      orders: samplePayload.orders,
      reviews: {
        C001: { decision: 'watchlist', notes: 'Check', updatedAt: '2026-04-01' },
      },
      importHistory: [],
    });

    const archiveRecord = parseBackupJsonImport(fullArchiveJson, 'usr_xyz789', 'Fallback Store');
    expect(archiveRecord.owner_id).toBe('usr_xyz789');
    expect(archiveRecord.store_name).toBe('Archive Store');
    expect(archiveRecord.payload.profile?.highRiskThreshold).toBe(60);
    expect(Object.keys(archiveRecord.payload.reviews)).toEqual(['C001']);

    expect(() => parseBackupJsonImport('not json', 'usr_1', 'Store')).toThrow(
      'Selected file is not valid JSON.'
    );
    expect(() => parseBackupJsonImport('{"storeName":"NoOrders"}', 'usr_1', 'Store')).toThrow(
      'Backup JSON is missing an "orders" array.'
    );
  });
});
