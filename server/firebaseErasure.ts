import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getServerConfig } from './env.ts';
import { logStructured } from './logger.ts';

const FIRESTORE_OWNER_COLLECTIONS = [
  'orders',
  'reviews',
  'notifications',
  'imports',
  'team_members',
  'mail_configs',
  'playbook_configs',
] as const;

type FirestoreEraserFn = (firebaseUids: string[]) => Promise<{
  attemptedUsers: number;
  erasedUsers: number;
  deletedDocsCount: number;
  skippedReason?: string;
}>;

let customFirestoreEraserForTest: FirestoreEraserFn | null = null;

export function setFirestoreEraserForTest(fn: FirestoreEraserFn | null): void {
  customFirestoreEraserForTest = fn;
}

function getFirestoreAdminDb() {
  const cfg = getServerConfig();
  if (!cfg.firebaseProjectId || !cfg.firebaseClientEmail || !cfg.firebasePrivateKey) {
    return null;
  }

  let app = getApps().find((a) => a.name === 'rtoiq-server') || getApps()[0];
  if (!app) {
    app = initializeApp(
      {
        credential: cert({
          projectId: cfg.firebaseProjectId,
          clientEmail: cfg.firebaseClientEmail,
          privateKey: cfg.firebasePrivateKey,
        }),
        projectId: cfg.firebaseProjectId,
      },
      'rtoiq-server'
    );
  }

  const dbId = cfg.firebaseFirestoreDatabaseId;
  return dbId && dbId !== '(default)' ? getFirestore(app, dbId) : getFirestore(app);
}

/**
 * Erases Firestore user and workspace documents for permanently purged Firebase UIDs.
 * Guarded behind explicit Firebase Admin service account credentials so Starter Tier environments skip safely.
 */
export async function eraseFirestoreDataForUsers(firebaseUids: string[]): Promise<{
  attemptedUsers: number;
  erasedUsers: number;
  deletedDocsCount: number;
  skippedReason?: string;
}> {
  const uniqueUids = Array.from(new Set(firebaseUids.map((u) => String(u || '').trim()).filter(Boolean)));
  if (uniqueUids.length === 0) {
    return { attemptedUsers: 0, erasedUsers: 0, deletedDocsCount: 0 };
  }

  if (customFirestoreEraserForTest) {
    return customFirestoreEraserForTest(uniqueUids);
  }

  const db = getFirestoreAdminDb();
  if (!db) {
    return {
      attemptedUsers: uniqueUids.length,
      erasedUsers: 0,
      deletedDocsCount: 0,
      skippedReason: 'FIREBASE_ADMIN_SERVICE_ACCOUNT_NOT_CONFIGURED',
    };
  }

  let erasedUsers = 0;
  let deletedDocsCount = 0;

  for (const uid of uniqueUids) {
    try {
      for (const colName of FIRESTORE_OWNER_COLLECTIONS) {
        const snap = await db.collection(colName).where('ownerId', '==', uid).get();
        if (!snap.empty) {
          for (let i = 0; i < snap.docs.length; i += 400) {
            const batch = db.batch();
            for (const docSnap of snap.docs.slice(i, i + 400)) {
              batch.delete(docSnap.ref);
              deletedDocsCount += 1;
            }
            await batch.commit();
          }
        }
      }
      const userRef = db.collection('users').doc(uid);
      const userDoc = await userRef.get();
      if (userDoc.exists) {
        await userRef.delete();
        deletedDocsCount += 1;
      }
      erasedUsers += 1;
    } catch (err) {
      logStructured('warn', 'dpdp.firestore_erasure_error', {
        firebaseUidPrefix: uid.slice(0, 6),
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return {
    attemptedUsers: uniqueUids.length,
    erasedUsers,
    deletedDocsCount,
  };
}
