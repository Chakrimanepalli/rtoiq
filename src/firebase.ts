import { initializeApp, FirebaseApp } from 'firebase/app';
import {
  getToken as getAppCheckToken,
  initializeAppCheck,
  ReCaptchaEnterpriseProvider,
  ReCaptchaV3Provider,
  type AppCheck,
} from 'firebase/app-check';
import { getAuth, GoogleAuthProvider, Auth } from 'firebase/auth';
import { getFirestore, doc, getDocFromServer, Firestore } from 'firebase/firestore';
import firebaseAppletConfig from '../firebase-applet-config.json';

export interface FirebaseClientConfig {
  projectId: string;
  appId: string;
  apiKey: string;
  authDomain: string;
  firestoreDatabaseId: string;
  storageBucket: string;
  messagingSenderId: string;
}

function readViteEnv(name: string): string {
  const value =
    typeof import.meta !== 'undefined' ? (import.meta.env?.[name] as string | undefined) : undefined;
  return typeof value === 'string' ? value.trim() : '';
}

export function isPublicDemoMode(envVal?: string): boolean {
  const raw =
    envVal !== undefined
      ? envVal
      : typeof import.meta !== 'undefined' && import.meta.env?.VITE_PUBLIC_DEMO !== undefined
      ? String(import.meta.env.VITE_PUBLIC_DEMO)
      : 'false';
  return raw.trim().toLowerCase() === 'true';
}

export const IS_PUBLIC_DEMO: boolean = isPublicDemoMode();

/**
 * Reads VITE_FIREBASE_* environment overrides first and falls back to the
 * provisioned firebase-applet-config.json so live Firebase Auth & Firestore
 * work immediately in both hosted previews and custom deployments.
 */
export function resolveFirebaseConfigFromEnv(
  getter: (name: string) => string = readViteEnv,
  fallback: Partial<FirebaseClientConfig> = firebaseAppletConfig
): FirebaseClientConfig {
  return {
    projectId: getter('VITE_FIREBASE_PROJECT_ID') || String(fallback.projectId || '').trim(),
    appId: getter('VITE_FIREBASE_APP_ID') || String(fallback.appId || '').trim(),
    apiKey: getter('VITE_FIREBASE_API_KEY') || String(fallback.apiKey || '').trim(),
    authDomain: getter('VITE_FIREBASE_AUTH_DOMAIN') || String(fallback.authDomain || '').trim(),
    firestoreDatabaseId:
      getter('VITE_FIREBASE_FIRESTORE_DATABASE_ID') ||
      String(fallback.firestoreDatabaseId || '').trim(),
    storageBucket:
      getter('VITE_FIREBASE_STORAGE_BUCKET') || String(fallback.storageBucket || '').trim(),
    messagingSenderId:
      getter('VITE_FIREBASE_MESSAGING_SENDER_ID') ||
      String(fallback.messagingSenderId || '').trim(),
  };
}

export const firebaseConfig: FirebaseClientConfig = resolveFirebaseConfigFromEnv();

export const REQUIRED_FIREBASE_ENV_KEYS = [
  'VITE_FIREBASE_API_KEY',
  'VITE_FIREBASE_AUTH_DOMAIN',
  'VITE_FIREBASE_PROJECT_ID',
  'VITE_FIREBASE_APP_ID',
] as const;

export function getMissingFirebaseEnvKeys(
  config: FirebaseClientConfig = firebaseConfig
): string[] {
  const missing: string[] = [];
  if (!config.apiKey) missing.push('VITE_FIREBASE_API_KEY');
  if (!config.authDomain) missing.push('VITE_FIREBASE_AUTH_DOMAIN');
  if (!config.projectId) missing.push('VITE_FIREBASE_PROJECT_ID');
  if (!config.appId) missing.push('VITE_FIREBASE_APP_ID');
  return missing;
}

export const MISSING_FIREBASE_ENV_VARS: string[] = getMissingFirebaseEnvKeys(firebaseConfig);

export function hasFirebaseConfig(
  config: Pick<FirebaseClientConfig, 'apiKey' | 'projectId' | 'authDomain' | 'appId'> = firebaseConfig
): boolean {
  return Boolean(config.apiKey && config.projectId && config.authDomain && config.appId);
}

export function getFirebaseConfigError(
  demoMode: boolean = IS_PUBLIC_DEMO,
  config: FirebaseClientConfig = firebaseConfig
): string | null {
  if (demoMode) return null;
  const missing = getMissingFirebaseEnvKeys(config);
  if (missing.length === 0) return null;
  return `Firebase authentication is not configured. Missing required environment variable(s): ${missing.join(', ')}.`;
}

export let firestoreNetworkCalls = 0;

let appInstance: FirebaseApp | null = null;
let dbInstance: Firestore | null = null;
let authInstance: Auth | null = null;
let appCheckInstance: AppCheck | null = null;

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

// Refuse to initialize Firebase in non-demo mode unless all required VITE_FIREBASE_* env vars are set
if (!IS_PUBLIC_DEMO && hasFirebaseConfig(firebaseConfig)) {
  appInstance = initializeApp(firebaseConfig);
  authInstance = getAuth(appInstance);

  dbInstance = firebaseConfig.firestoreDatabaseId
    ? getFirestore(appInstance, firebaseConfig.firestoreDatabaseId)
    : getFirestore(appInstance);

  if (typeof window !== 'undefined') {
    const appCheckSiteKey = readViteEnv('VITE_FIREBASE_APP_CHECK_SITE_KEY');
    if (appCheckSiteKey) {
      try {
        const useEnterprise = readViteEnv('VITE_FIREBASE_APP_CHECK_ENTERPRISE').toLowerCase() === 'true';
        appCheckInstance = initializeAppCheck(appInstance, {
          provider: useEnterprise
            ? new ReCaptchaEnterpriseProvider(appCheckSiteKey)
            : new ReCaptchaV3Provider(appCheckSiteKey),
          isTokenAutoRefreshEnabled: true,
        });
      } catch (err) {
        console.warn('App Check initialization skipped:', err instanceof Error ? err.message : 'error');
      }
    }

    async function testConnection() {
      if (!dbInstance) return;
      try {
        firestoreNetworkCalls += 1;
        await getDocFromServer(doc(dbInstance, 'test', 'connection'));
      } catch (error) {
        if (error instanceof Error && error.message.includes('the client is offline')) {
          console.error('Please check your Firebase configuration.');
        }
      }
    }
    void testConnection();
  }
}

export async function getAppCheckHeaders(): Promise<Record<string, string>> {
  if (!appCheckInstance) return {};
  try {
    const result = await getAppCheckToken(appCheckInstance, false);
    if (result?.token) {
      return { 'X-Firebase-AppCheck': result.token };
    }
    return {};
  } catch {
    return {};
  }
}

export const db = dbInstance as unknown as Firestore;
export const auth = authInstance as unknown as Auth;

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: boolean | string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const currentUser = authInstance?.currentUser;
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: currentUser?.uid,
      email: currentUser?.email,
      emailVerified: currentUser?.emailVerified,
      isAnonymous: currentUser?.isAnonymous,
      tenantId: currentUser?.tenantId,
      providerInfo:
        currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  const serialized = JSON.stringify(errInfo);
  console.error('Firestore Error: ', serialized);
  throw new Error(serialized);
}

// Validation constants synchronized verbatim with firebase-blueprint.json
export const BLUEPRINT_CONSTRAINTS = {
  ID_PATTERN: /^[a-zA-Z0-9_\-]+$/,
  MAX_ID_LENGTH: 128,
  MAX_ORDER_ID_LENGTH: 64,
  MAX_CUSTOMER_ID_LENGTH: 64,
  MAX_STORE_NAME_LENGTH: 100,
  MAX_DISPLAY_NAME_LENGTH: 100,
  MAX_EMAIL_LENGTH: 254,
  MAX_PHONE_LENGTH: 24,
  MAX_ADDRESS_LENGTH: 200,
  MAX_PINCODE_LENGTH: 20,
  MAX_PAYMENT_MODE_LENGTH: 32,
  MAX_ORDER_STATUS_LENGTH: 40,
  MAX_RETURN_REASON_LENGTH: 120,
  MAX_REVIEW_NOTES_LENGTH: 500,
  MAX_NOTIFICATION_TITLE_LENGTH: 120,
  MAX_NOTIFICATION_MESSAGE_LENGTH: 400,
};

export function sanitizeId(raw: string, maxLen = 64): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_\-]/g, '_')
    .slice(0, maxLen);
  return cleaned;
}

export function clampString(val: unknown, maxLen: number, fallback = ''): string {
  const str = String(val ?? fallback).trim();
  return str.slice(0, maxLen);
}
