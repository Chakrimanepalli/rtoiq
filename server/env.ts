import fs from 'node:fs';
import path from 'node:path';

// Load local .env if present (Node 22+ native loader; safe no-op in serverless/missing)
try {
  if (fs.existsSync(path.resolve(process.cwd(), '.env')) && typeof process.loadEnvFile === 'function') {
    process.loadEnvFile();
  }
} catch {
  // Ignore missing or unreadable .env
}

export type AppEnvironment = 'local' | 'staging' | 'production';

export interface ServerConfig {
  appEnv: AppEnvironment;
  isProd: boolean;
  isTest: boolean;
  openAccessMode: boolean;
  openAccessEnvValid: boolean;
  hasExplicitCorsAllowedOrigins: boolean;
  requireAppCheck: boolean;
  cronSecret: string;
  port: number;
  publicAppUrl: string;
  corsAllowedOrigins: string[];
  databaseUrl: string;
  /** Optional system-role URL (rtoiq_system) for cross-tenant jobs; falls back to databaseUrl. */
  systemDatabaseUrl: string;
  databaseSsl: boolean;
  encryptionKeyHexOrBase64: string;
  firebaseProjectId: string;
  firebaseClientEmail: string;
  firebasePrivateKey: string;
  firebaseFirestoreDatabaseId: string;
  firebaseCheckRevoked: boolean;
  securityContactEmail: string;
  webhooksFailClosed: boolean;
  razorpayKeyId: string;
  razorpayKeySecret: string;
  razorpayWebhookSecret: string;
  razorpayPlans: {
    PRO_MONTHLY_INR: string;
    PRO_ANNUAL_INR: string;
    BUSINESS_MONTHLY_INR: string;
    BUSINESS_ANNUAL_INR: string;
    ENTERPRISE_MONTHLY_INR: string;
    ENTERPRISE_ANNUAL_INR: string;
    PRO_MONTHLY_USD: string;
    PRO_ANNUAL_USD: string;
    BUSINESS_MONTHLY_USD: string;
    BUSINESS_ANNUAL_USD: string;
    ENTERPRISE_MONTHLY_USD: string;
    ENTERPRISE_ANNUAL_USD: string;
  };
  sentryDsn: string;
  backupStorageDriver: 'postgres_encrypted' | 's3_presigned';
  s3BackupBucket: string;
  billingTax: {
    sellerLegalName: string;
    sellerAddress: string;
    sellerGstin: string;
    sellerStateCode: string;
    sacCode: string;
    gstRatePercent: number;
    invoicePrefix: string;
  };
}

function readAppletFirebaseConfig(): { projectId: string; firestoreDatabaseId: string } {
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as {
        projectId?: string;
        firestoreDatabaseId?: string;
      };
      return {
        projectId: String(parsed.projectId || '').trim(),
        firestoreDatabaseId: String(parsed.firestoreDatabaseId || '').trim(),
      };
    }
  } catch {
    // Ignore unreadable applet config
  }
  return { projectId: '', firestoreDatabaseId: '' };
}

export function resolveAppEnv(): AppEnvironment {
  const explicit = String(process.env.APP_ENV || '').trim().toLowerCase();
  if (explicit === 'production' || explicit === 'prod') return 'production';
  if (explicit === 'staging' || explicit === 'stage') return 'staging';
  if (process.env.NODE_ENV === 'production') return 'production';
  return 'local';
}

export function getServerConfig(): ServerConfig {
  const appEnv = resolveAppEnv();
  const isTest = process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);
  const isProd = appEnv === 'production' && !isTest;
  const rawOpenAccess = String(process.env.RTOIQ_OPEN_ACCESS || '').trim().toLowerCase();
  const openAccessEnvValid = rawOpenAccess === 'true' || rawOpenAccess === 'false';
  // Fail closed in production and deterministic tests: require explicit "true" to enable open-access mode.
  const openAccessMode = isProd || isTest ? rawOpenAccess === 'true' : rawOpenAccess !== 'false';
  const publicAppUrl = String(
    process.env.PUBLIC_APP_URL || (isProd ? '' : 'http://localhost:3000')
  ).trim();

  const rawOrigins = String(process.env.CORS_ALLOWED_ORIGINS || '').trim();
  const parsedOrigins = rawOrigins
    ? rawOrigins.split(',').map((s) => s.trim()).filter(Boolean)
    : [];
  const hasExplicitCorsAllowedOrigins = parsedOrigins.length > 0;
  const corsAllowedOrigins = hasExplicitCorsAllowedOrigins
    ? parsedOrigins
    : isProd
    ? []
    : [
        publicAppUrl,
        'http://localhost:3000',
        'http://127.0.0.1:3000',
        'http://localhost:5173',
      ].filter(Boolean);

  const webhooksFailClosed =
    process.env.REQUIRE_WEBHOOK_SECRETS === 'true' ||
    ((appEnv === 'production' || appEnv === 'staging') &&
      !isTest &&
      process.env.REQUIRE_WEBHOOK_SECRETS !== 'false');

  const rawGstRate = Number(process.env.GST_RATE_PERCENT ?? 18);
  const gstRatePercent = Number.isFinite(rawGstRate)
    ? Math.max(0, Math.min(100, rawGstRate))
    : 18;

  return {
    appEnv,
    isProd,
    isTest,
    openAccessMode,
    openAccessEnvValid,
    hasExplicitCorsAllowedOrigins,
    requireAppCheck: String(process.env.REQUIRE_APP_CHECK || '').trim().toLowerCase() === 'true',
    cronSecret: String(process.env.CRON_SECRET || '').trim(),
    port: Number(process.env.PORT || 3000),
    publicAppUrl,
    corsAllowedOrigins: Array.from(new Set(corsAllowedOrigins)),
    databaseUrl: String(process.env.DATABASE_URL || '').trim(),
    systemDatabaseUrl: String(process.env.SYSTEM_DATABASE_URL || '').trim(),
    databaseSsl: String(process.env.DATABASE_SSL || 'true').trim().toLowerCase() !== 'false',
    encryptionKeyHexOrBase64: String(process.env.ENCRYPTION_KEY || '').trim(),
    firebaseProjectId: String(
      process.env.FIREBASE_PROJECT_ID ||
        process.env.VITE_FIREBASE_PROJECT_ID ||
        readAppletFirebaseConfig().projectId
    ).trim(),
    firebaseClientEmail: String(process.env.FIREBASE_CLIENT_EMAIL || '').trim(),
    firebasePrivateKey: String(process.env.FIREBASE_PRIVATE_KEY || '').replace(/\\n/g, '\n').trim(),
    firebaseFirestoreDatabaseId: String(
      process.env.FIREBASE_FIRESTORE_DATABASE_ID ||
        process.env.VITE_FIREBASE_FIRESTORE_DATABASE_ID ||
        readAppletFirebaseConfig().firestoreDatabaseId
    ).trim(),
    firebaseCheckRevoked:
      String(process.env.FIREBASE_AUTH_CHECK_REVOKED || '').trim().toLowerCase() === 'true',
    securityContactEmail:
      String(process.env.SECURITY_CONTACT_EMAIL || 'security@rtoiq.com').trim() ||
      'security@rtoiq.com',
    webhooksFailClosed,
    razorpayKeyId: String(process.env.RAZORPAY_KEY_ID || '').trim(),
    razorpayKeySecret: String(process.env.RAZORPAY_KEY_SECRET || '').trim(),
    razorpayWebhookSecret: String(process.env.RAZORPAY_WEBHOOK_SECRET || '').trim(),
    razorpayPlans: {
      PRO_MONTHLY_INR: String(process.env.RAZORPAY_PLAN_PRO_MONTHLY || '').trim(),
      PRO_ANNUAL_INR: String(process.env.RAZORPAY_PLAN_PRO_ANNUAL || '').trim(),
      BUSINESS_MONTHLY_INR: String(process.env.RAZORPAY_PLAN_BUSINESS_MONTHLY || '').trim(),
      BUSINESS_ANNUAL_INR: String(process.env.RAZORPAY_PLAN_BUSINESS_ANNUAL || '').trim(),
      ENTERPRISE_MONTHLY_INR: String(process.env.RAZORPAY_PLAN_ENTERPRISE_MONTHLY || '').trim(),
      ENTERPRISE_ANNUAL_INR: String(process.env.RAZORPAY_PLAN_ENTERPRISE_ANNUAL || '').trim(),
      PRO_MONTHLY_USD: String(process.env.RAZORPAY_PLAN_PRO_MONTHLY_USD || '').trim(),
      PRO_ANNUAL_USD: String(process.env.RAZORPAY_PLAN_PRO_ANNUAL_USD || '').trim(),
      BUSINESS_MONTHLY_USD: String(process.env.RAZORPAY_PLAN_BUSINESS_MONTHLY_USD || '').trim(),
      BUSINESS_ANNUAL_USD: String(process.env.RAZORPAY_PLAN_BUSINESS_ANNUAL_USD || '').trim(),
      ENTERPRISE_MONTHLY_USD: String(process.env.RAZORPAY_PLAN_ENTERPRISE_MONTHLY_USD || '').trim(),
      ENTERPRISE_ANNUAL_USD: String(process.env.RAZORPAY_PLAN_ENTERPRISE_ANNUAL_USD || '').trim(),
    },
    sentryDsn: String(process.env.SENTRY_DSN || '').trim(),
    backupStorageDriver:
      String(process.env.BACKUP_STORAGE_DRIVER || '').trim() === 's3_presigned'
        ? 's3_presigned'
        : 'postgres_encrypted',
    s3BackupBucket: String(process.env.S3_BACKUP_BUCKET || '').trim(),
    billingTax: {
      sellerLegalName: String(process.env.SELLER_LEGAL_NAME || '').trim(),
      sellerAddress: String(process.env.SELLER_ADDRESS || '').trim(),
      sellerGstin: String(process.env.SELLER_GSTIN || '').trim().toUpperCase(),
      sellerStateCode: String(process.env.SELLER_STATE_CODE || '').trim().padStart(
        process.env.SELLER_STATE_CODE ? 2 : 0,
        '0'
      ),
      sacCode: String(process.env.SELLER_SAC_CODE || '998314').trim() || '998314',
      gstRatePercent,
      invoicePrefix:
        String(process.env.INVOICE_PREFIX || 'RTOIQ')
          .trim()
          .toUpperCase()
          .replace(/[^A-Z0-9-]/g, '') || 'RTOIQ',
    },
  };
}

export const REQUIRED_PROD_SERVER_ENV_VARS = [
  'APP_ENV',
  'NODE_ENV',
  'RTOIQ_OPEN_ACCESS',
  'PUBLIC_APP_URL',
  'CORS_ALLOWED_ORIGINS',
  'DATABASE_URL',
  'ENCRYPTION_KEY',
  'CRON_SECRET',
  'FIREBASE_PROJECT_ID',
  'FIREBASE_CLIENT_EMAIL',
  'FIREBASE_PRIVATE_KEY',
  'RAZORPAY_KEY_ID',
  'RAZORPAY_KEY_SECRET',
  'RAZORPAY_WEBHOOK_SECRET',
  'RAZORPAY_PLAN_PRO_MONTHLY',
  'RAZORPAY_PLAN_PRO_ANNUAL',
  'RAZORPAY_PLAN_BUSINESS_MONTHLY',
  'RAZORPAY_PLAN_BUSINESS_ANNUAL',
  'SELLER_LEGAL_NAME',
  'SELLER_ADDRESS',
  'SELLER_GSTIN',
  'SELLER_STATE_CODE',
] as const;

export const REQUIRED_PROD_CLIENT_ENV_VARS = [
  'VITE_PUBLIC_DEMO',
  'VITE_FIREBASE_API_KEY',
  'VITE_FIREBASE_AUTH_DOMAIN',
  'VITE_FIREBASE_PROJECT_ID',
  'VITE_FIREBASE_STORAGE_BUCKET',
  'VITE_FIREBASE_MESSAGING_SENDER_ID',
  'VITE_FIREBASE_APP_ID',
] as const;

export const CRON_SECRET_MIN_LENGTH = 32;

export const REQUIRED_PROD_ENV_VARS = [
  ...REQUIRED_PROD_SERVER_ENV_VARS,
  ...REQUIRED_PROD_CLIENT_ENV_VARS,
] as const;

export function findMissingProductionServerVars(cfg: ServerConfig = getServerConfig()): string[] {
  const missing: string[] = [];

  if (!cfg.openAccessEnvValid) missing.push('RTOIQ_OPEN_ACCESS');
  if (!cfg.publicAppUrl || !/^https:\/\//i.test(cfg.publicAppUrl)) missing.push('PUBLIC_APP_URL');
  if (!cfg.hasExplicitCorsAllowedOrigins || cfg.corsAllowedOrigins.length === 0) {
    missing.push('CORS_ALLOWED_ORIGINS');
  }
  if (!cfg.databaseUrl) missing.push('DATABASE_URL');
  if (!cfg.encryptionKeyHexOrBase64) missing.push('ENCRYPTION_KEY');
  if (!cfg.firebaseProjectId) missing.push('FIREBASE_PROJECT_ID');
  // Scheduled jobs (retention purge, billing maintenance, webhook worker) authenticate with this secret.
  // Without it every cron route answers 503 and nothing runs, so it is required in every production mode.
  if (cfg.cronSecret.length < CRON_SECRET_MIN_LENGTH) missing.push('CRON_SECRET');

  if (cfg.openAccessMode) {
    return missing;
  }

  // Dedicated secret for pseudonymising free-trial abuse-prevention claims (no fallback; see docs/TRIAL_LIFECYCLE.md).
  if (String(process.env.TRIAL_CLAIM_HMAC_KEY || '').trim().length < 32) missing.push('TRIAL_CLAIM_HMAC_KEY');
  if (!cfg.firebaseClientEmail) missing.push('FIREBASE_CLIENT_EMAIL');
  if (!cfg.firebasePrivateKey) missing.push('FIREBASE_PRIVATE_KEY');
  if (!cfg.razorpayKeyId) missing.push('RAZORPAY_KEY_ID');
  if (!cfg.razorpayKeySecret) missing.push('RAZORPAY_KEY_SECRET');
  if (!cfg.razorpayWebhookSecret) missing.push('RAZORPAY_WEBHOOK_SECRET');
  if (!cfg.razorpayPlans.PRO_MONTHLY_INR) missing.push('RAZORPAY_PLAN_PRO_MONTHLY');
  if (!cfg.razorpayPlans.PRO_ANNUAL_INR) missing.push('RAZORPAY_PLAN_PRO_ANNUAL');
  if (!cfg.razorpayPlans.BUSINESS_MONTHLY_INR) missing.push('RAZORPAY_PLAN_BUSINESS_MONTHLY');
  if (!cfg.razorpayPlans.BUSINESS_ANNUAL_INR) missing.push('RAZORPAY_PLAN_BUSINESS_ANNUAL');
  if (!cfg.billingTax.sellerLegalName) missing.push('SELLER_LEGAL_NAME');
  if (!cfg.billingTax.sellerAddress) missing.push('SELLER_ADDRESS');
  if (!cfg.billingTax.sellerGstin) missing.push('SELLER_GSTIN');
  if (!cfg.billingTax.sellerStateCode) missing.push('SELLER_STATE_CODE');
  return missing;
}

/**
 * Fail-closed environment validator for production startups.
 * Always requires explicit RTOIQ_OPEN_ACCESS, HTTPS PUBLIC_APP_URL, CORS_ALLOWED_ORIGINS,
 * DATABASE_URL, ENCRYPTION_KEY, and FIREBASE_PROJECT_ID in production.
 * In commercial mode (RTOIQ_OPEN_ACCESS=false), additionally requires Firebase Admin, Razorpay & GST variables.
 */
export function assertProductionStartupConfig(cfg: ServerConfig = getServerConfig()): void {
  if (!cfg.isProd) return;

  const missing = findMissingProductionServerVars(cfg);
  if (missing.length > 0) {
    throw new Error(
      `Fail-closed production startup aborted. Missing required environment variables: ${missing.join(', ')}`
    );
  }
}
