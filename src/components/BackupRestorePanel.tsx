import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArchiveRestore, Download, Plus, RotateCcw, Trash2, Upload } from 'lucide-react';
import {
  createWorkspaceBackup,
  deleteWorkspaceBackup,
  getWorkspaceBackupDetail,
  listWorkspaceBackups,
  parseBackupJsonImport,
  restoreWorkspaceBackup,
  type WorkspaceBackupPayload,
  type WorkspaceBackupRecord,
  type WorkspaceBackupSummary,
} from '../utils/backups';

const BACKUP_TYPE_LABEL: Record<string, string> = {
  scheduled: 'Daily',
  pre_import: 'Before import',
  manual: 'Manual',
  pre_restore: 'Before restore',
};

interface BackupRestorePanelProps {
  ownerId: string;
  accountEmail?: string;
  storeName: string;
  canManageBackups: boolean;
  backupsAllowed?: boolean;
  onRequirePro?: (reason: string) => void;
  refreshTrigger?: number;
  getAuthHeaders: () => Promise<Record<string, string>>;
  buildCurrentSnapshot: () => WorkspaceBackupPayload;
  onRestored: (record: WorkspaceBackupRecord) => Promise<void> | void;
  onStatusMessage: (message: string) => void;
}

export const BackupRestorePanel: React.FC<BackupRestorePanelProps> = ({
  ownerId,
  accountEmail,
  storeName,
  canManageBackups,
  backupsAllowed = true,
  onRequirePro,
  refreshTrigger = 0,
  getAuthHeaders,
  buildCurrentSnapshot,
  onRestored,
  onStatusMessage,
}) => {
  const [items, setItems] = useState<WorkspaceBackupSummary[]>([]);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<WorkspaceBackupSummary | null>(null);
  const [pendingFileImport, setPendingFileImport] = useState<{
    fileName: string;
    record: WorkspaceBackupRecord;
  } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const refresh = useCallback(async () => {
    try {
      const headers = await getAuthHeaders();
      // Server backups need a signed-in account; don't call the API (and log a 401) for visitors.
      if (!headers.Authorization) {
        setItems([]);
        setErrorMsg(null);
        return;
      }
      const list = await listWorkspaceBackups(ownerId, headers);
      setItems(list);
      setErrorMsg(null);
    } catch {
      setErrorMsg('Could not load backup snapshots.');
    }
  }, [ownerId, getAuthHeaders]);

  useEffect(() => {
    void refresh();
  }, [refresh, refreshTrigger]);

  const handleCreateManualBackup = async () => {
    if (!backupsAllowed) {
      onRequirePro?.(
        'Server backup snapshots are included on the Pro and Max plans. Free users can still export portable JSON from Settings.'
      );
      return;
    }
    setBusyKey('create');
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const snapshot = buildCurrentSnapshot();
      await createWorkspaceBackup({
        backupType: 'manual',
        ownerId,
        storeName,
        payload: snapshot,
        authHeaders: headers,
      });
      onStatusMessage(
        `Backup created (${snapshot.orders.length.toLocaleString()} orders saved).`
      );
      await refresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Backup creation failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleDownloadBackup = async (summary: WorkspaceBackupSummary) => {
    setBusyKey(`dl:${summary.id}`);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const detail = await getWorkspaceBackupDetail(summary.id, ownerId, headers);
      if (!detail) {
        throw new Error('Backup snapshot payload unavailable.');
      }
      const json = JSON.stringify(detail.payload, null, 2);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `rtoiq_backup_${summary.created_at.slice(0, 10)}_${summary.id.slice(0, 8)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      onStatusMessage('Backup JSON downloaded.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not download backup.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteBackup = async (summary: WorkspaceBackupSummary) => {
    setBusyKey(`del:${summary.id}`);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      await deleteWorkspaceBackup(summary.id, ownerId, headers);
      onStatusMessage('Backup deleted.');
      await refresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not delete backup.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleConfirmRestore = async () => {
    if (!confirmTarget) return;
    const target = confirmTarget;
    setConfirmTarget(null);
    setBusyKey(`restore:${target.id}`);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const currentSnapshot = buildCurrentSnapshot();
      const restored = await restoreWorkspaceBackup({
        backupId: target.id,
        ownerId,
        storeName,
        currentSnapshot,
        authHeaders: headers,
      });
      await onRestored(restored);
      onStatusMessage(
        `Restored snapshot from ${new Date(target.created_at).toLocaleString()} (${restored.payload.orders.length.toLocaleString()} orders).`
      );
      await refresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Restore failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleFileImportChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrorMsg(null);
    try {
      const rawText = await file.text();
      const record = parseBackupJsonImport(rawText, ownerId, storeName);
      setPendingFileImport({ fileName: file.name, record });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not read JSON backup file.');
    }
  };

  const handleConfirmFileImport = async () => {
    if (!pendingFileImport) return;
    const target = pendingFileImport;
    setPendingFileImport(null);
    setBusyKey('import');
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const currentSnapshot = buildCurrentSnapshot();
      await createWorkspaceBackup({
        backupType: 'pre_restore',
        ownerId,
        storeName,
        payload: currentSnapshot,
        authHeaders: headers,
      });
      await createWorkspaceBackup({
        backupType: 'manual',
        ownerId,
        storeName: target.record.store_name,
        payload: target.record.payload,
        authHeaders: headers,
      });
      await onRestored(target.record);
      onStatusMessage(
        `Imported "${target.fileName}" (${target.record.payload.orders.length.toLocaleString()} orders restored).`
      );
      await refresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'JSON backup restore failed.');
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <section
      className="border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] rounded-xl p-5 space-y-4"
      aria-label="Backups and restore"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-neutral-200 dark:border-neutral-800">
        <div className="flex items-start gap-2.5">
          <ArchiveRestore className="w-4 h-4 text-neutral-700 dark:text-neutral-300 mt-0.5 shrink-0" />
          <div>
            <h3 className="text-sm font-semibold text-black dark:text-white">
              Backups &amp; Restore
            </h3>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
              {accountEmail
                ? `Scoped to ${accountEmail} · `
                : 'Guest session · '}
              Automatic snapshots before imports/restores plus portable .json export and import across devices.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <input
            ref={importInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleFileImportChange}
            className="hidden"
          />
          <button
            type="button"
            disabled={Boolean(busyKey) || !canManageBackups}
            onClick={() => importInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] hover:bg-neutral-50 dark:hover:bg-neutral-900 text-black dark:text-white rounded-lg cursor-pointer whitespace-nowrap disabled:opacity-40"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>{busyKey === 'import' ? 'Importing…' : 'Import .json'}</span>
          </button>
          <button
            type="button"
            disabled={Boolean(busyKey) || !canManageBackups}
            onClick={handleCreateManualBackup}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-black text-white hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-neutral-200 rounded-lg cursor-pointer whitespace-nowrap disabled:opacity-40"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{busyKey === 'create' ? 'Backing up…' : 'Create backup now'}</span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/30 px-3 py-2 text-xs text-[#EF4444] dark:text-red-400">
          {errorMsg}
        </div>
      )}

      {items.length === 0 ? (
        <div className="py-6 text-center text-xs text-neutral-500 dark:text-neutral-400">
          No snapshots saved yet. Create a manual backup, upload a CSV, or import a .json backup from another device.
        </div>
      ) : (
        <ul className="divide-y divide-neutral-200 dark:divide-neutral-800 max-h-72 overflow-y-auto">
          {items.map((b) => {
            const counts = b.record_counts || { orders: 0, reviews: 0, notifications: 0, team: 0 };
            const sizeKb = Math.max(1, Math.round(b.size_bytes / 1024));
            const typeLabel = BACKUP_TYPE_LABEL[b.backup_type] ?? b.backup_type;
            return (
              <li
                key={b.id}
                className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs"
              >
                <div className="space-y-0.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-black dark:text-white font-medium">
                    <span className="font-mono text-[11px] text-neutral-600 dark:text-neutral-300">
                      {typeLabel}
                    </span>
                    <span aria-hidden="true" className="text-neutral-400">
                      ·
                    </span>
                    <span className="tabular-nums">
                      {new Date(b.created_at).toLocaleString()}
                    </span>
                  </div>
                  <div className="text-neutral-500 dark:text-neutral-400 font-mono tabular-nums">
                    {counts.orders.toLocaleString()} orders · {counts.reviews} reviews ·{' '}
                    {counts.notifications} alerts · {sizeKb.toLocaleString()} KB
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={Boolean(busyKey) || !canManageBackups}
                    onClick={() => setConfirmTarget(b)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] hover:bg-neutral-50 dark:hover:bg-neutral-900 text-black dark:text-white rounded-lg cursor-pointer whitespace-nowrap disabled:opacity-40"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>{busyKey === `restore:${b.id}` ? 'Restoring…' : 'Restore'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(busyKey)}
                    onClick={() => handleDownloadBackup(b)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-neutral-700 dark:text-neutral-300 hover:text-black dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 rounded-lg cursor-pointer whitespace-nowrap disabled:opacity-40"
                  >
                    <Download className="w-3 h-3" />
                    <span>Download</span>
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(busyKey) || !canManageBackups}
                    onClick={() => handleDeleteBackup(b)}
                    aria-label="Delete backup"
                    className="p-1.5 text-neutral-500 hover:text-[#EF4444] dark:hover:text-red-400 rounded-lg cursor-pointer disabled:opacity-40"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {confirmTarget && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Confirm backup restore"
        >
          <div className="w-full max-w-md rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-6 text-black dark:text-white shadow-2xl space-y-4">
            <h4 className="text-base font-semibold">Restore this backup?</h4>
            <p className="text-xs leading-relaxed text-neutral-600 dark:text-neutral-300">
              Your current orders, customer reviews, alerts, team, and store settings will be
              replaced with the snapshot from{' '}
              <strong className="text-black dark:text-white font-medium">
                {new Date(confirmTarget.created_at).toLocaleString()}
              </strong>
              . A safety backup of your current workspace is taken automatically first so you can
              always undo this change.
            </p>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmTarget(null)}
                className="px-3.5 py-1.5 text-xs font-medium border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] hover:bg-neutral-50 dark:hover:bg-neutral-900 text-black dark:text-white rounded-lg cursor-pointer whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmRestore}
                className="px-4 py-1.5 text-xs font-medium bg-black text-white hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-neutral-200 rounded-lg cursor-pointer whitespace-nowrap"
              >
                Restore snapshot
              </button>
            </div>
          </div>
        </div>
      )}

      {pendingFileImport && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Confirm JSON backup import"
        >
          <div className="w-full max-w-md rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-6 text-black dark:text-white shadow-2xl space-y-4">
            <h4 className="text-base font-semibold">Restore from backup file?</h4>
            <p className="text-xs leading-relaxed text-neutral-600 dark:text-neutral-300">
              File{' '}
              <strong className="text-black dark:text-white font-mono">
                {pendingFileImport.fileName}
              </strong>{' '}
              contains{' '}
              <strong className="text-black dark:text-white font-medium">
                {pendingFileImport.record.payload.orders.length.toLocaleString()} orders
              </strong>{' '}
              and{' '}
              <strong className="text-black dark:text-white font-medium">
                {Object.keys(pendingFileImport.record.payload.reviews || {}).length} customer reviews
              </strong>{' '}
              for{' '}
              <strong className="text-black dark:text-white font-medium">
                {pendingFileImport.record.store_name}
              </strong>
              . Restoring into{' '}
              <strong className="text-black dark:text-white font-medium">
                {accountEmail || 'Guest session'}
              </strong>{' '}
              saves a safety backup of your current data first.
            </p>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setPendingFileImport(null)}
                className="px-3.5 py-1.5 text-xs font-medium border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] hover:bg-neutral-50 dark:hover:bg-neutral-900 text-black dark:text-white rounded-lg cursor-pointer whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmFileImport}
                className="px-4 py-1.5 text-xs font-medium bg-black text-white hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-neutral-200 rounded-lg cursor-pointer whitespace-nowrap"
              >
                Import &amp; Restore
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};

