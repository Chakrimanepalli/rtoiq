import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { cert, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAppCheck } from 'firebase-admin/app-check';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import { sha256Hex } from './crypto.ts';
import { getServerConfig } from './env.ts';
import { getDataStore, isDatabaseUnavailableError } from './store.ts';
import { logStructured } from './logger.ts';
import type {
  EntitlementSnapshot,
  SubscriptionRecord,
  TenantMemberRecord,
  TenantRecord,
  UserRecord,
  WorkspaceRecord,
} from './types.ts';

export interface VerifiedTokenPayload {
  uid: string;
  email: string;
  emailVerified: boolean;
  displayName: string;
  authTimeSeconds: number;
  mfaVerified: boolean;
  issuer?: string;
  audience?: string;
}

export interface AuthContext {
  user: UserRecord;
  token: VerifiedTokenPayload;
}

export interface TenantContext {
  tenant: TenantRecord;
  member: TenantMemberRecord;
  workspace: WorkspaceRecord;
  subscription: SubscriptionRecord;
  entitlements: EntitlementSnapshot;
}

export interface AuthenticatedRequest extends Request {
  requestId?: string;
  rawBody?: Buffer;
  authUser?: AuthContext;
  tenantCtx?: TenantContext;
  apiKeyCtx?: {
    keyId: string;
    tenant: TenantRecord;
    workspace: WorkspaceRecord;
    entitlements: EntitlementSnapshot;
  };
}

type TokenVerifierFn = (idToken: string) => Promise<VerifiedTokenPayload>;
let customTokenVerifierForTest: TokenVerifierFn | null = null;

export function setTokenVerifierForTest(fn: TokenVerifierFn | null): void {
  customTokenVerifierForTest = fn;
}

interface StreamTicketEntry {
  userId: string;
  tenantId: string;
  workspaceId: string;
}

export async function createStreamTicket(entry: StreamTicketEntry): Promise<string> {
  const ticket = `sse_${crypto.randomBytes(24).toString('hex')}`;
  const expiresAt = new Date(Date.now() + 30_000).toISOString();
  await getDataStore().createStreamTicketRecord({
    ticketHash: sha256Hex(ticket),
    userId: entry.userId,
    tenantId: entry.tenantId,
    workspaceId: entry.workspaceId,
    expiresAt,
  });
  return ticket;
}

export async function consumeStreamTicket(ticket: string): Promise<StreamTicketEntry | null> {
  if (!ticket) return null;
  return getDataStore().consumeStreamTicketRecord(sha256Hex(ticket));
}

type AppCheckVerifierFn = (appCheckToken: string) => Promise<{ appId: string }>;
let customAppCheckVerifierForTest: AppCheckVerifierFn | null = null;

export function setAppCheckVerifierForTest(fn: AppCheckVerifierFn | null): void {
  customAppCheckVerifierForTest = fn;
}

export class FirebaseServiceError extends Error {
  readonly code = 'FIREBASE_UNAVAILABLE';
  readonly status = 503;

  constructor(message = 'Firebase authentication service is unavailable.') {
    super(message);
    this.name = 'FirebaseServiceError';
  }
}

export function isFirebaseServiceUnavailableError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof FirebaseServiceError) return true;
  if (typeof err === 'object') {
    const code = String(
      (err as { code?: unknown; errorInfo?: { code?: unknown } }).errorInfo?.code ||
        (err as { code?: unknown }).code ||
        ''
    ).trim();
    if (
      [
        'app/network-error',
        'app/internal-error',
        'app/invalid-credential',
        'auth/internal-error',
        'app-check/internal-error',
        'ECONNREFUSED',
        'ECONNRESET',
        'ETIMEDOUT',
        'ENOTFOUND',
        'EAI_AGAIN',
        'FETCH_ERROR',
      ].includes(code)
    ) {
      return true;
    }
  }
  const msg = err instanceof Error ? err.message : String(err);
  return /FIREBASE_PROJECT_ID is not configured|Failed to initialize Firebase|Error fetching public keys|public key.*unavailable|network error/i.test(
    msg
  );
}

function getOrInitFirebaseAdminApp(): { app: App; cfg: ReturnType<typeof getServerConfig> } {
  const cfg = getServerConfig();
  if (!cfg.firebaseProjectId) {
    logStructured('error', 'firebase.missing_env', { missingVar: 'FIREBASE_PROJECT_ID' });
    throw new FirebaseServiceError('Firebase Admin is not configured on the server.');
  }

  try {
    let app = getApps().find((a) => a.name === 'rtoiq-server') || getApps()[0];
    if (!app) {
      if (cfg.firebaseClientEmail && cfg.firebasePrivateKey) {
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
      } else {
        // Starter Tier pattern: projectId-only init validates Firebase JWT signatures, expiry, aud & iss without IAM permissions
        app = initializeApp({ projectId: cfg.firebaseProjectId }, 'rtoiq-server');
      }
    }
    return { app, cfg };
  } catch (err) {
    logStructured('error', 'firebase.init_failed', {
      reason: err instanceof Error ? err.message : 'Firebase Admin initialization failed',
    });
    throw new FirebaseServiceError('Firebase Admin initialization failed.');
  }
}

function getFirebaseAdminAuthInstance() {
  const { app, cfg } = getOrInitFirebaseAdminApp();
  try {
    return { auth: getAuth(app), cfg };
  } catch (err) {
    logStructured('error', 'firebase.auth_init_failed', {
      reason: err instanceof Error ? err.message : 'Firebase Auth initialization failed',
    });
    throw new FirebaseServiceError('Firebase Auth initialization failed.');
  }
}

export async function verifyAppCheckToken(appCheckToken: string): Promise<{ appId: string }> {
  const trimmed = String(appCheckToken || '').trim();
  if (!trimmed) {
    throw new Error('Missing Firebase App Check token.');
  }
  if (customAppCheckVerifierForTest) {
    return customAppCheckVerifierForTest(trimmed);
  }
  const { app } = getOrInitFirebaseAdminApp();
  try {
    const decoded = await getAppCheck(app).verifyToken(trimmed);
    return { appId: String(decoded.appId || '') };
  } catch (err) {
    if (isFirebaseServiceUnavailableError(err)) {
      throw new FirebaseServiceError('Firebase App Check service temporarily unavailable.');
    }
    throw err;
  }
}

export async function requireAppCheckIfEnabled(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const cfg = getServerConfig();
  if (!cfg.requireAppCheck) {
    next();
    return;
  }

  const token = String(
    req.header('X-Firebase-AppCheck') || req.header('X-Firebase-App-Check') || ''
  ).trim();
  if (!token) {
    logStructured('warn', 'app_check.missing', {
      requestId: req.requestId,
      path: req.path,
    });
    res.status(401).json({
      error: 'App Check attestation token required.',
      code: 'APP_CHECK_REQUIRED',
      requestId: req.requestId,
    });
    return;
  }

  try {
    await verifyAppCheckToken(token);
    next();
  } catch (err) {
    if (isFirebaseServiceUnavailableError(err)) {
      logStructured('error', 'app_check.service_unavailable', {
        requestId: req.requestId,
        path: req.path,
      });
      res.status(503).json({
        error: 'App Check verification service temporarily unavailable.',
        code: 'FIREBASE_UNAVAILABLE',
        requestId: req.requestId,
      });
      return;
    }
    logStructured('warn', 'app_check.invalid', {
      requestId: req.requestId,
      path: req.path,
      reason: err instanceof Error ? err.message : 'invalid',
    });
    res.status(401).json({
      error: 'Invalid or expired Firebase App Check token.',
      code: 'INVALID_APP_CHECK_TOKEN',
      requestId: req.requestId,
    });
  }
}

export async function verifyFirebaseBearerToken(idToken: string): Promise<VerifiedTokenPayload> {
  const trimmed = String(idToken || '').trim();
  if (!trimmed) {
    throw new Error('Missing bearer token.');
  }

  if (customTokenVerifierForTest) {
    return customTokenVerifierForTest(trimmed);
  }

  const { auth, cfg } = getFirebaseAdminAuthInstance();
  const hasServiceAccount = Boolean(cfg.firebaseClientEmail && cfg.firebasePrivateKey);
  const checkRevoked = Boolean(cfg.firebaseCheckRevoked && hasServiceAccount);

  const decoded: DecodedIdToken = await auth.verifyIdToken(trimmed, checkRevoked);

  if (!decoded.uid) {
    throw new Error('Token missing subject identifier.');
  }
  if (cfg.firebaseProjectId && decoded.aud !== cfg.firebaseProjectId) {
    throw new Error('Token audience mismatch.');
  }
  const expectedIssuer = `https://securetoken.google.com/${cfg.firebaseProjectId}`;
  if (cfg.firebaseProjectId && decoded.iss !== expectedIssuer) {
    throw new Error('Token issuer mismatch.');
  }

  const firebaseClaims = (decoded.firebase || {}) as Record<string, unknown>;
  const mfaVerified = Boolean(firebaseClaims.sign_in_second_factor);

  return {
    uid: decoded.uid,
    email: String(decoded.email || '').trim().toLowerCase(),
    emailVerified: Boolean(decoded.email_verified),
    displayName: String(decoded.name || decoded.email?.split('@')[0] || 'Merchant').trim(),
    authTimeSeconds: Number(decoded.auth_time || 0),
    mfaVerified,
    issuer: decoded.iss,
    audience: decoded.aud,
  };
}

export async function authenticateBearerToken(
  bearerToken: string
): Promise<
  | { status: 200; auth: AuthContext }
  | { status: 401 | 403 | 503; error: string; code: string }
> {
  let verified: VerifiedTokenPayload;
  try {
    verified = await verifyFirebaseBearerToken(bearerToken);
  } catch (err) {
    if (isFirebaseServiceUnavailableError(err)) {
      logStructured('error', 'auth.firebase_unavailable', {
        reason: err instanceof Error ? err.message : 'Firebase unavailable',
      });
      return {
        status: 503,
        error: 'Authentication service temporarily unavailable. Please try again shortly.',
        code: 'FIREBASE_UNAVAILABLE',
      };
    }
    return { status: 401, error: 'Invalid or expired authentication token.', code: 'INVALID_TOKEN' };
  }

  if (!verified.email) {
    return { status: 401, error: 'Authenticated account must include an email address.', code: 'MISSING_EMAIL' };
  }
  if (!verified.emailVerified) {
    return {
      status: 403,
      error: 'Email address must be verified before accessing RTOIQ.',
      code: 'EMAIL_NOT_VERIFIED',
    };
  }

  let user: UserRecord | null;
  try {
    const store = getDataStore();
    user = await store.getUserByFirebaseUid(verified.uid);
    if (!user) {
      if (await store.isFirebaseUidSoftDeleted(verified.uid)) {
        return {
          status: 401,
          error: 'This account has been deleted and scheduled for DPDP erasure.',
          code: 'ACCOUNT_DELETED',
        };
      }
      const provisioned = await store.upsertUserFromAuth({
        firebaseUid: verified.uid,
        email: verified.email,
        emailVerified: verified.emailVerified,
        displayName: verified.displayName,
        mfaEnrolled: verified.mfaVerified,
      });
      user = provisioned.user;
    }
  } catch (err) {
    if (isDatabaseUnavailableError(err)) {
      logStructured('error', 'auth.database_unavailable', {
        reason: err instanceof Error ? err.message : 'Database unavailable',
      });
      return {
        status: 503,
        error: 'Database service temporarily unavailable. Please try again shortly.',
        code: 'DATABASE_UNAVAILABLE',
      };
    }
    throw err;
  }

  if (user.deletedAt || user.disabledAt) {
    return { status: 403, error: 'This account has been disabled.', code: 'ACCOUNT_DISABLED' };
  }

  if (user.revokedBefore) {
    const revokedMs = Date.parse(user.revokedBefore);
    const issuedMs = verified.authTimeSeconds * 1000;
    if (Number.isFinite(revokedMs) && issuedMs > 0 && issuedMs < revokedMs) {
      return {
        status: 401,
        error: 'Session has been revoked. Please sign in again.',
        code: 'SESSION_REVOKED',
      };
    }
  }

  return { status: 200, auth: { user, token: verified } };
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const header = req.header('Authorization') || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    res.status(401).json({
      error: 'Authentication required. Supply a valid Authorization: Bearer token.',
      code: 'AUTH_REQUIRED',
      requestId: req.requestId,
    });
    return;
  }

  const result = await authenticateBearerToken(match[1]);
  if (result.status !== 200) {
    logStructured('warn', 'auth.rejected', {
      requestId: req.requestId,
      code: result.code,
      path: req.path,
    });
    res.status(result.status).json({
      error: result.error,
      code: result.code,
      requestId: req.requestId,
    });
    return;
  }

  req.authUser = result.auth;
  next();
}
