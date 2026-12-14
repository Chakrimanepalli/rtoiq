import { cert, getApps, initializeApp } from 'firebase-admin/app';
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

function getFirebaseAdminApp() {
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

  return app;
}

async function getFirestoreAdminDb() {
  const app = getFirebaseAdminApp();
  if (!app) return null;
  // Loaded on demand: the gRPC Firestore client cannot load on Cloudflare Workers.
  const { getFirestore } = await import('firebase-admin/firestore');
  const dbId = getServerConfig().firebaseFirestoreDatabaseId;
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

  if (process.env.RTOIQ_RUNTIME === 'cloudflare') {
    return eraseViaFirestoreRest(uniqueUids);
  }

  const db = await getFirestoreAdminDb();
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

type ErasureResult = Awaited<ReturnType<typeof eraseFirestoreDataForUsers>>;

/**
 * Same erasure as above over the Firestore REST API, for Cloudflare Workers,
 * where the gRPC Firestore client cannot run.
 */
async function eraseViaFirestoreRest(uids: string[]): Promise<ErasureResult> {
  const app = getFirebaseAdminApp();
  const cfg = getServerConfig();
  if (!app || !app.options.credential) {
    return {
      attemptedUsers: uids.length,
      erasedUsers: 0,
      deletedDocsCount: 0,
      skippedReason: 'FIREBASE_ADMIN_SERVICE_ACCOUNT_NOT_CONFIGURED',
    };
  }

  const { access_token: token } = await app.options.credential.getAccessToken();
  const dbId = cfg.firebaseFirestoreDatabaseId || '(default)';
  const root = `projects/${cfg.firebaseProjectId}/databases/${dbId}/documents`;
  const api = `https://firestore.googleapis.com/v1/${root}`;
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };

  async function call(url: string, body?: unknown): Promise<Response> {
    const res = await fetch(url, body === undefined ? { headers } : { method: 'POST', headers, body: JSON.stringify(body) });
    if (!res.ok && res.status !== 404) {
      throw new Error(`Firestore REST ${res.status}`);
    }
    return res;
  }

  async function deleteDocs(names: string[]): Promise<void> {
    for (let i = 0; i < names.length; i += 400) {
      await call(`${api}:commit`, { writes: names.slice(i, i + 400).map((name) => ({ delete: name })) });
    }
  }

  let erasedUsers = 0;
  let deletedDocsCount = 0;

  for (const uid of uids) {
    try {
      for (const colName of FIRESTORE_OWNER_COLLECTIONS) {
        const res = await call(`${api}:runQuery`, {
          structuredQuery: {
            from: [{ collectionId: colName }],
            where: { fieldFilter: { field: { fieldPath: 'ownerId' }, op: 'EQUAL', value: { stringValue: uid } } },
            select: { fields: [{ fieldPath: '__name__' }] },
          },
        });
        const rows = (await res.json()) as Array<{ document?: { name: string } }>;
        const names = rows.map((r) => r.document?.name).filter((n): n is string => Boolean(n));
        await deleteDocs(names);
        deletedDocsCount += names.length;
      }
      const userDocName = `${root}/users/${encodeURIComponent(uid)}`;
      const userRes = await call(`https://firestore.googleapis.com/v1/${userDocName}`);
      if (userRes.status === 200) {
        await deleteDocs([userDocName]);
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

  return { attemptedUsers: uids.length, erasedUsers, deletedDocsCount };
}
