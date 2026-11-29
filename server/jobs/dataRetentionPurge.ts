import path from 'node:path';
import { eraseFirestoreDataForUsers } from '../firebaseErasure.ts';
import { logStructured } from '../logger.ts';
import { getDataStore } from '../store.ts';
import type { RetentionPurgeSummary } from '../types.ts';

export interface DataRetentionJobResult extends RetentionPurgeSummary {
  firestoreErasure: {
    attemptedUsers: number;
    erasedUsers: number;
    deletedDocsCount: number;
    skippedReason?: string;
  };
}

/**
 * Nightly retention & soft-delete purge worker.
 * Safe and idempotent to run repeatedly across environments:
 * - Purges backups, webhook events, audit logs, and risk index orders exceeding each tenant's capped plan retention.
 * - Permanently erases soft-deleted solo tenants and users whose 30-day window has elapsed.
 * - Anonymizes buyer billing email on retained GST invoices (kept 8 years per statutory mandate).
 * - Invokes Firestore erasure for purged Firebase UIDs when Firebase Admin service credentials are present.
 */
export async function runDataRetentionPurge(
  nowInput: Date = new Date()
): Promise<DataRetentionJobResult> {
  const store = getDataStore();
  const summary = await store.purgeRetentionAndSoftDeleted(nowInput);
  const firestoreErasure = await eraseFirestoreDataForUsers(summary.purgedFirebaseUids);

  const result: DataRetentionJobResult = {
    ...summary,
    firestoreErasure,
  };

  logStructured('info', 'dpdp.retention_purge.complete', {
    ranAt: result.ranAt,
    expiredBackupsPurged: result.expiredBackupsPurged,
    expiredWebhooksPurged: result.expiredWebhooksPurged,
    expiredOrdersPurged: result.expiredOrdersPurged,
    expiredAuditLogsPurged: result.expiredAuditLogsPurged,
    hardDeletedUsers: result.hardDeletedUsers,
    hardDeletedTenants: result.hardDeletedTenants,
    firestoreDeletedDocs: result.firestoreErasure.deletedDocsCount,
  });

  return result;
}

const isDirectExecution =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  path.basename(process.argv[1]) === 'dataRetentionPurge.ts';

if (isDirectExecution) {
  runDataRetentionPurge()
    .then((summary) => {
      console.log(JSON.stringify(summary, null, 2));
      process.exit(0);
    })
    .catch((err) => {
      console.error('Data retention purge failed:', err);
      process.exit(1);
    });
}
