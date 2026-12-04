import cors from 'cors';
import crypto from 'node:crypto';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import helmet from 'helmet';
import { z } from 'zod';
import {
  authenticateBearerToken,
  consumeStreamTicket,
  createStreamTicket,
  isFirebaseServiceUnavailableError,
  requireAppCheckIfEnabled,
  requireAuth,
  type AuthenticatedRequest,
} from './auth.ts';
import {
  cancelTenantSubscription,
  changeTenantSubscriptionPlan,
  createSubscriptionCheckoutOrder,
  isRazorpayLiveConfigured,
  isSandboxModeAllowed,
  processRazorpayWebhook,
  resumeTenantSubscription,
  signSandboxOrderToken,
  verifyAndActivateCheckout,
} from './billing.ts';
import { evaluateCheckoutRisk } from './checkoutRisk.ts';
import {
  buildSampleWebhookPayload,
  type CanonicalOrderPayload,
  type ConnectorSource,
  normalizeWebhookBySource,
  verifyHmacSha256Base64,
  verifySharedToken,
} from './connectors.ts';
import {
  constantTimeEqual,
  decryptSecret,
  encryptSecret,
  hashIp,
  maskSecret,
  readResponseTextWithLimit,
  resolveAndValidateOutboundHost,
  sha256Hex,
  type DnsLookupFn,
} from './crypto.ts';
import {
  dispatchAlertEmail,
  type EmailSeverity,
  getEmailTransportStatus,
  sanitizeEmailList,
} from './emailService.ts';
import { findMissingProductionServerVars, getServerConfig } from './env.ts';
import {
  INDIAN_STATES_LIST,
  normalizeStateCode,
  validateIndianGstin,
  validateIndianPan,
} from './gst.ts';
import { runDataRetentionPurge } from './jobs/dataRetentionPurge.ts';
import { drainWebhookQueue, scheduleWebhookWorkerTick } from './jobs/webhookWorker.ts';
import { runBillingMaintenance } from './jobs/billingMaintenance.ts';
import {
  buildTrialWindow,
  isTrialClaimKeyConfigured,
  normaliseStoreHost,
  TrialClaimKeyError,
  trialClaimVariants,
  TRIAL_DAYS,
  TRIAL_PLAN_ID,
  TRIAL_STARTED_NOTICE_KEY,
} from './trial.ts';
import {
  generateRequestId,
  initMonitoring,
  logStructured,
  reportServerException,
} from './logger.ts';
import { CURRENT_TERMS_VERSION } from '../src/legal/constants.ts';
import {
  normalizePlanId,
  OPEN_ACCESS_RESOURCE_CAPS,
  SAAS_PLAN_CATALOG,
  SAAS_PLAN_ORDER,
} from './plansCatalog.ts';
import {
  createExpressRateLimitStore,
  MemoryRateLimitDriver,
  type RateLimitBucketDriver,
  resolveRateLimitDriver,
} from './rateLimiter.ts';
import {
  createMemoryRealtimeBus,
  createPostgresRealtimeBus,
  type RealtimeEventBus,
} from './realtime.ts';
import {
  createUnavailableDataStoreProxy,
  getDataStore,
  isDatabaseUnavailableError,
} from './store.ts';
import type { SaasDataStore } from './storeMemory.ts';
import {
  consumeQuotaOrReject,
  requireEntitlement,
  requireRole,
  resolveCheckoutRiskAuth,
  resolveTenantContext,
  validateMemberMutation,
} from './tenantAuthz.ts';
import type {
  BackupType,
  StoredWebhookEvent,
  TenantRecord,
  WorkspaceBackupPayload,
} from './types.ts';
import { buildCsvString, buildZipBuffer } from './zip.ts';

export const PORT = Number(process.env.PORT || 3000);
export const IS_PROD = getServerConfig().isProd;

export interface CreateApiAppOptions {
  realtimeBus?: RealtimeEventBus;
  rateLimitDriver?: RateLimitBucketDriver;
  autoRunWebhookWorker?: boolean;
  dnsLookupFn?: DnsLookupFn;
}

function toWireEvent(evt: StoredWebhookEvent) {
  return {
    eventId: evt.id,
    source: evt.source,
    topic: evt.topic,
    receivedAt: evt.receivedAt,
    verified: evt.verified,
    signatureNote: evt.signatureNote,
    ordersProcessed: evt.ordersProcessed,
    summary: evt.summary,
    orders: evt.orders,
    status: evt.status,
    retryCount: evt.retryCount,
    lastError: evt.lastError,
    nextRetryAt: evt.nextRetryAt ?? null,
    deadLetteredAt: evt.deadLetteredAt ?? null,
  };
}

function normalizeRiskIndexPayload(rawList: unknown[]): CanonicalOrderPayload[] {
  const normalized: CanonicalOrderPayload[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    normalized.push({
      orderId: String(o.orderId || '').slice(0, 64),
      orderDate: String(o.orderDate || '').slice(0, 20),
      customerId: String(o.customerId || '').slice(0, 64),
      phone: String(o.phone || '').slice(0, 20),
      address: String(o.address || '').slice(0, 200),
      pincode: String(o.pincode || '').slice(0, 20),
      paymentMode: String(o.paymentMode || 'PREPAID').toUpperCase() === 'COD' ? 'COD' : 'PREPAID',
      orderValue: Math.max(0, Number(o.orderValue || 0)),
      orderStatus:
        o.orderStatus === 'RTO' || o.orderStatus === 'Returned' || o.orderStatus === 'Cancelled'
          ? o.orderStatus
          : 'Delivered',
      returnFlag: Boolean(o.returnFlag),
      refundFlag: Boolean(o.refundFlag),
      returnReason: String(o.returnReason || '').slice(0, 160),
    });
  }
  return normalized;
}

function parseEncryptedCredentials(rawEncrypted: string): Record<string, string> {
  if (!rawEncrypted) return {};
  try {
    const decrypted = decryptSecret(rawEncrypted);
    const parsed = JSON.parse(decrypted);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

// --- Zod Validation Schemas ---
const createTenantSchema = z.object({
  name: z.string().trim().min(2).max(100),
  currency: z.enum(['INR', 'USD', 'AED', 'GBP', 'EUR']).optional(),
});

const updateTenantSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  requireMfa: z.boolean().optional(),
  defaultCurrency: z.enum(['INR', 'USD', 'AED', 'GBP', 'EUR']).optional(),
  retentionDaysOrders: z.number().int().min(30).max(1825).optional(),
  retentionDaysAudit: z.number().int().min(30).max(2555).optional(),
  retentionDaysWebhooks: z.number().int().min(7).max(365).optional(),
  retentionDaysBackups: z.number().int().min(7).max(365).optional(),
});

const dpdpConsentSchema = z.object({
  version: z.string().trim().min(1).max(32).optional(),
});

const workspaceCreateSchema = z.object({
  name: z.string().trim().min(2).max(100),
  currencyCode: z.enum(['INR', 'USD', 'AED', 'GBP', 'EUR']).optional(),
});

const workspaceUpdateSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  currencyCode: z.enum(['INR', 'USD', 'AED', 'GBP', 'EUR']).optional(),
  highRiskThreshold: z.number().min(25).max(90).optional(),
  rtoAlertThreshold: z.number().min(5).max(80).optional(),
  highCodVerifyAmount: z.number().min(0).max(1_000_000).optional(),
  playbookConfig: z.record(z.string(), z.unknown()).optional(),
  alertMailConfig: z
    .object({
      emailAlertsEnabled: z.boolean(),
      minSeverity: z.enum(['high', 'medium', 'all']),
      recipients: z.array(z.string().email()).max(20),
    })
    .optional(),
});

const memberPatchSchema = z.object({
  role: z.enum(['OWNER', 'ADMIN', 'ANALYST', 'VIEWER']).optional(),
  status: z.enum(['ACTIVE', 'SUSPENDED']).optional(),
  emailAlertsOptIn: z.boolean().optional(),
});

const inviteCreateSchema = z.object({
  email: z.string().trim().email().max(200),
  displayName: z.string().trim().min(1).max(80).optional(),
  role: z.enum(['ADMIN', 'ANALYST', 'VIEWER']),
});

const inviteAcceptSchema = z.object({
  token: z.string().trim().min(16).max(256),
});

const apiKeyCreateSchema = z.object({
  name: z.string().trim().min(2).max(80),
  scopes: z.array(z.enum(['risk:check', 'orders:sync'])).min(1).optional(),
});

const integrationCredentialsSchema = z.object({
  storeHost: z.string().trim().max(250).optional(),
  accessToken: z.string().trim().max(500).optional(),
  consumerKey: z.string().trim().max(500).optional(),
  consumerSecret: z.string().trim().max(500).optional(),
  webhookSecret: z.string().trim().max(500).optional(),
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
});

const backupCreateSchema = z.object({
  backupType: z.enum(['manual', 'pre_import', 'pre_restore', 'scheduled']).default('manual'),
  storeName: z.string().trim().min(1).max(100).optional(),
  payload: z.object({
    ownerId: z.string().max(120).optional(),
    storeName: z.string().max(120).optional(),
    orders: z.array(z.unknown()).max(50_000).default([]),
    reviews: z.record(z.string(), z.unknown()).default({}),
    notifications: z.array(z.unknown()).max(2000).default([]),
    importHistory: z.array(z.unknown()).max(500).optional(),
    teamMembers: z.array(z.unknown()).max(200).optional(),
    alertMailConfig: z.unknown().optional(),
    playbookConfig: z.unknown().optional(),
    profile: z.unknown().optional(),
  }),
});

const riskSyncSchema = z.object({
  orders: z.array(z.record(z.string(), z.unknown())).max(25_000),
});

const riskCheckSchema = z.object({
  orderId: z.string().max(64).optional(),
  customerId: z.string().max(64).optional(),
  phone: z.string().max(30).optional(),
  address: z.string().max(240).optional(),
  pincode: z.string().max(20).optional(),
  paymentMode: z.string().max(32).optional(),
  orderValue: z.number().min(0).max(10_000_000).optional(),
  highRiskThreshold: z.number().min(25).max(90).optional(),
  rtoAlertThreshold: z.number().min(5).max(80).optional(),
  highCodVerifyAmount: z.number().min(0).max(1_000_000).optional(),
  orders: z.array(z.record(z.string(), z.unknown())).max(5000).optional(),
});

const reviewUpsertSchema = z.object({
  decision: z.enum(['approved', 'watchlist', 'cod_restricted', 'manual_verification']),
  notes: z.string().max(500).default(''),
  riskScoreAtReview: z.number().min(0).max(100).default(0),
});

const alertEmailSchema = z.object({
  recipients: z.array(z.string().email()).min(1).max(20),
  subject: z.string().trim().min(1).max(200).optional(),
  title: z.string().trim().min(1).max(200),
  message: z.string().trim().min(1).max(4000),
  severity: z.enum(['high', 'medium', 'low', 'info']).default('info'),
  category: z.string().trim().max(64).default('system'),
  storeName: z.string().trim().max(100).optional(),
  triggeredBy: z.string().trim().max(100).optional(),
  metricsSummary: z
    .object({
      totalOrders: z.number().optional(),
      highRiskCustomers: z.number().optional(),
      rtoOrders: z.number().optional(),
      atRiskValueText: z.string().max(64).optional(),
    })
    .optional(),
});

const billingCheckoutSchema = z.object({
  planId: z.enum(['PRO', 'BUSINESS', 'ENTERPRISE']),
  billingCycle: z.enum(['MONTHLY', 'ANNUAL']).default('MONTHLY'),
  currency: z.enum(['INR', 'USD']).default('INR'),
  idempotencyKey: z.string().trim().max(128).optional(),
});

const billingVerifySchema = z.object({
  planId: z.enum(['PRO', 'BUSINESS', 'ENTERPRISE']),
  billingCycle: z.enum(['MONTHLY', 'ANNUAL']).default('MONTHLY'),
  currency: z.enum(['INR', 'USD']).default('INR'),
  razorpayOrderId: z.string().trim().max(128).optional().default(''),
  razorpaySubscriptionId: z.string().trim().max(128).optional().default(''),
  razorpayPaymentId: z.string().trim().min(4).max(128),
  razorpaySignature: z.string().trim().min(8).max(256),
});

const billingCancelSchema = z.object({
  immediate: z.boolean().default(false),
});

const billingChangePlanSchema = z.object({
  planId: z.enum(['FREE', 'PRO', 'BUSINESS', 'ENTERPRISE']),
  billingCycle: z.enum(['MONTHLY', 'ANNUAL']).default('MONTHLY'),
  currency: z.enum(['INR', 'USD']).default('INR'),
  idempotencyKey: z.string().trim().max(128).optional(),
});

const billingProfileUpdateSchema = z.object({
  legalName: z.string().trim().min(2).max(160),
  billingEmail: z.string().trim().email().max(200),
  billingAddress: z.string().trim().min(5).max(500),
  billingStateCode: z.string().trim().min(2).max(60),
  gstin: z.string().trim().max(20).optional().default(''),
  pan: z.string().trim().max(20).optional().default(''),
});

export function createApiApp(options: CreateApiAppOptions = {}): Express {
  const cfg = getServerConfig();
  initMonitoring();

  // Required production configuration that is missing. Surfaced (without names) on /api/health so uptime
  // monitors and the post-deploy smoke test go red instead of scheduled jobs silently never running.
  const missingRequiredAtStartup = cfg.isProd ? findMissingProductionServerVars(cfg) : [];
  if (cfg.isProd) {
    const missingRequired = missingRequiredAtStartup;
    if (missingRequired.length > 0) {
      logStructured('error', 'startup.missing_required_env', {
        missingVars: missingRequired,
      });
    }
    const missingOperational: string[] = [];
    if (!cfg.firebaseClientEmail) missingOperational.push('FIREBASE_CLIENT_EMAIL');
    if (!cfg.firebasePrivateKey) missingOperational.push('FIREBASE_PRIVATE_KEY');
    if (missingOperational.length > 0) {
      logStructured('warn', 'startup.missing_recommended_env', {
        missingVars: missingOperational,
      });
    }
  }

  let store: SaasDataStore;
  let storeUnavailable = false;
  let pgPool: ReturnType<SaasDataStore['getPgPool']> = null;
  try {
    store = getDataStore();
    pgPool = store.getPgPool();
  } catch (err) {
    storeUnavailable = true;
    logStructured('error', 'startup.database_init_failed', {
      missingVar: !cfg.databaseUrl ? 'DATABASE_URL' : undefined,
      reason: err instanceof Error ? err.message : 'Database initialization failed',
    });
    store = createUnavailableDataStoreProxy();
  }

  const app = express();
  // Trust 1 proxy hop (Vercel Edge / single reverse proxy forwarding X-Forwarded-For).
  // If adding an upstream CDN/WAF in front of Vercel (e.g. Cloudflare -> Vercel), increase to 2 so rate-limiter IPs remain accurate.
  app.set('trust proxy', 1);

  // Per-instance SSE registry fed by the configured RealtimeEventBus (Postgres LISTEN/NOTIFY or shared memory bus)
  const tenantSseClients = new Map<string, Set<Response>>();
  const registerTenantSseClient = (tenantId: string, res: Response): void => {
    let set = tenantSseClients.get(tenantId);
    if (!set) {
      set = new Set();
      tenantSseClients.set(tenantId, set);
    }
    set.add(res);
  };
  const unregisterTenantSseClient = (tenantId: string, res: Response): void => {
    const set = tenantSseClients.get(tenantId);
    if (!set) return;
    set.delete(res);
    if (set.size === 0) tenantSseClients.delete(tenantId);
  };
  const broadcastLocalTenantWebhookEvent = (tenantId: string, event: StoredWebhookEvent): void => {
    const set = tenantSseClients.get(tenantId);
    if (!set || set.size === 0) return;
    const wireRecord = toWireEvent(event);
    const payload = `event: integration_orders\ndata: ${JSON.stringify(wireRecord)}\n\n`;
    for (const client of set) {
      try {
        client.write(payload);
      } catch {
        unregisterTenantSseClient(tenantId, client);
      }
    }
  };

  let realtimeBus: RealtimeEventBus;
  if (options.realtimeBus) {
    realtimeBus = options.realtimeBus;
  } else if (pgPool && cfg.databaseUrl && !cfg.isTest && !process.env.VERCEL) {
    try {
      realtimeBus = createPostgresRealtimeBus(pgPool, cfg.databaseUrl, cfg.databaseSsl);
    } catch (err) {
      logStructured('warn', 'startup.realtime_init_failed', {
        reason: err instanceof Error ? err.message : 'Realtime bus initialization failed',
      });
      realtimeBus = createMemoryRealtimeBus();
    }
  } else {
    realtimeBus = createMemoryRealtimeBus();
  }
  const ownsRealtimeBus = !options.realtimeBus;
  const unsubscribeRealtime = realtimeBus.subscribe((msg) => {
    broadcastLocalTenantWebhookEvent(msg.tenantId, msg.event);
  });
  app.locals.realtimeBus = realtimeBus;
  app.locals.closeRealtime = async () => {
    unsubscribeRealtime();
    if (ownsRealtimeBus) {
      await realtimeBus.close();
    }
  };

  // Security headers (strict clickjacking protection on custom domains; allow AI Studio iframe + Vite in dev/preview)
  const devHelmet = helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: [
          "'self'",
          "'unsafe-inline'",
          'https://apis.google.com',
          'https://www.google.com/recaptcha/',
          'https://www.gstatic.com/recaptcha/',
          'https://www.recaptcha.net/recaptcha/',
          ...(cfg.openAccessMode ? [] : ['https://checkout.razorpay.com']),
        ],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com'],
        imgSrc: ["'self'", 'data:', 'blob:', 'https://*.googleusercontent.com'],
        workerSrc: ["'self'", 'blob:'],
        frameSrc: [
          "'self'",
          'https://*.firebaseapp.com',
          'https://accounts.google.com',
          'https://www.google.com/recaptcha/',
          'https://recaptcha.google.com/recaptcha/',
          'https://www.recaptcha.net/recaptcha/',
          ...(cfg.openAccessMode ? [] : ['https://api.razorpay.com']),
        ],
        connectSrc: [
          "'self'",
          'ws:',
          'wss:',
          'https://*.googleapis.com',
          'https://*.firebaseio.com',
          'wss://*.firebaseio.com',
          'https://*.firebaseapp.com',
          'https://identitytoolkit.googleapis.com',
          'https://securetoken.googleapis.com',
          'https://firebaseappcheck.googleapis.com',
          'https://content-firebaseappcheck.googleapis.com',
          'https://www.google.com/recaptcha/',
          'https://www.recaptcha.net/recaptcha/',
          ...(cfg.openAccessMode
            ? []
            : ['https://api.razorpay.com', 'https://lumberjack.razorpay.com']),
        ],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        frameAncestors: [
          "'self'",
          'https://aistudio.google.com',
          'https://*.google.com',
          'https://*.googleusercontent.com',
          'http://localhost:*',
          'http://127.0.0.1:*',
        ],
        upgradeInsecureRequests: null,
      },
    },
    frameguard: false,
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    hsts: false,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  });

  const prodHelmet = helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: [
          "'self'",
          'https://apis.google.com',
          'https://www.google.com/recaptcha/',
          'https://www.gstatic.com/recaptcha/',
          'https://www.recaptcha.net/recaptcha/',
          ...(cfg.openAccessMode ? [] : ['https://checkout.razorpay.com']),
        ],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com'],
        imgSrc: ["'self'", 'data:', 'blob:', 'https://*.googleusercontent.com'],
        workerSrc: ["'self'", 'blob:'],
        frameSrc: [
          "'self'",
          'https://*.firebaseapp.com',
          'https://accounts.google.com',
          'https://www.google.com/recaptcha/',
          'https://recaptcha.google.com/recaptcha/',
          'https://www.recaptcha.net/recaptcha/',
          ...(cfg.openAccessMode ? [] : ['https://api.razorpay.com']),
        ],
        connectSrc: [
          "'self'",
          'https://*.googleapis.com',
          'https://*.firebaseio.com',
          'wss://*.firebaseio.com',
          'https://*.firebaseapp.com',
          'https://identitytoolkit.googleapis.com',
          'https://securetoken.googleapis.com',
          'https://firebaseappcheck.googleapis.com',
          'https://content-firebaseappcheck.googleapis.com',
          'https://www.google.com/recaptcha/',
          'https://www.recaptcha.net/recaptcha/',
          ...(cfg.openAccessMode
            ? []
            : ['https://api.razorpay.com', 'https://lumberjack.razorpay.com']),
        ],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        frameAncestors: ["'none'"],
      },
    },
    frameguard: { action: 'deny' },
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    hsts: { maxAge: 31536000, includeSubDomains: true, preload: true },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  });

  app.use((req: Request, res: Response, next: NextFunction) => {
    const host = String(req.hostname || req.header('host') || '').toLowerCase();
    const isPreviewHost =
      !cfg.isProd ||
      host.endsWith('.run.app') ||
      host === 'localhost' ||
      host === '127.0.0.1';
    if (isPreviewHost) {
      return devHelmet(req, res, next);
    }
    return prodHelmet(req, res, next);
  });

  // Strict CORS allowlist (allows configured origins, same-origin host, and dev/AI Studio preview origins)
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const reqHost = String(req.header('x-forwarded-host') || req.header('host') || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    return cors({
      origin(origin, callback) {
        if (!origin) return callback(null, true);
        if (cfg.corsAllowedOrigins.includes(origin)) return callback(null, true);
        try {
          const parsedOrigin = new URL(origin);
          if (reqHost && parsedOrigin.host.toLowerCase() === reqHost) {
            return callback(null, true);
          }
          if (
            !cfg.isProd &&
            (/^(localhost|127\.0\.0\.1)$/i.test(parsedOrigin.hostname) ||
              /^ais-(dev|pre)-[a-z0-9-]+\.[a-z0-9-]+\.run\.app$/i.test(parsedOrigin.hostname))
          ) {
            return callback(null, true);
          }
        } catch {
          // Malformed Origin header rejected below
        }
        return callback(new Error(`CORS origin denied: ${origin}`));
      },
      credentials: true,
      allowedHeaders: [
        'Content-Type',
        'Authorization',
        'X-Firebase-AppCheck',
        'X-Firebase-App-Check',
        'X-Tenant-Id',
        'X-Workspace-Id',
        'X-Tenant-Api-Key',
        'X-Api-Key',
        'X-Request-Id',
      ],
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    })(req, res, next);
  });

  // Request correlation ID, authenticated Cache-Control: no-store & structured PII-scrubbed response logging
  app.use('/api', (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const start = Date.now();
    req.requestId = String(req.header('X-Request-Id') || generateRequestId()).slice(0, 64);
    res.setHeader('X-Request-Id', req.requestId);
    if (req.header('Authorization') || req.header('X-Tenant-Api-Key') || req.header('X-Api-Key')) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    }
    res.on('finish', () => {
      logStructured('info', 'http.request', {
        requestId: req.requestId,
        method: req.method,
        path: req.path,
        status: res.statusCode,
        durationMs: Date.now() - start,
        tenantId: req.tenantCtx?.tenant.id || req.apiKeyCtx?.tenant.id,
      });
    });
    next();
  });

  // Raw body capture strictly for signed webhooks
  app.use(
    ['/api/webhooks', '/api/billing/webhook'],
    express.json({
      limit: '5mb',
      verify: (req, _res, buf) => {
        (req as AuthenticatedRequest).rawBody = buf;
      },
    })
  );

  app.use(
    '/api',
    express.json({
      limit: '12mb',
    })
  );

  let rateLimitDriver: RateLimitBucketDriver;
  try {
    rateLimitDriver = options.rateLimitDriver || resolveRateLimitDriver(pgPool);
  } catch (err) {
    logStructured('error', 'startup.rate_limiter_init_failed', {
      missingVars: ['DATABASE_URL', 'REDIS_URL'],
      reason: err instanceof Error ? err.message : 'Shared rate limiter initialization failed',
    });
    rateLimitDriver = new MemoryRateLimitDriver();
  }
  const skipLimiterInTests = () =>
    cfg.isTest && !options.rateLimitDriver && process.env.ENABLE_RATE_LIMIT_IN_TEST !== 'true';

  const generalWindowMs = 60 * 1000;
  const generalLimiter = rateLimit({
    windowMs: generalWindowMs,
    max: Number(process.env.RATE_LIMIT_GENERAL_MAX || 120),
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => skipLimiterInTests() || req.path === '/health',
    store: createExpressRateLimitStore(rateLimitDriver, 'rl_general', generalWindowMs),
    message: { error: 'Too many API requests. Please slow down.' },
  });

  const authWindowMs = 15 * 60 * 1000;
  const authLimiter = rateLimit({
    windowMs: authWindowMs,
    max: Number(process.env.RATE_LIMIT_AUTH_MAX || 20),
    standardHeaders: true,
    legacyHeaders: false,
    skip: skipLimiterInTests,
    store: createExpressRateLimitStore(rateLimitDriver, 'rl_auth', authWindowMs),
    message: { error: 'Too many authentication attempts. Try again shortly.' },
  });

  const checkoutWindowMs = 60 * 1000;
  const checkoutApiLimiter = rateLimit({
    windowMs: checkoutWindowMs,
    max: Number(process.env.RATE_LIMIT_CHECKOUT_MAX || 120),
    standardHeaders: true,
    legacyHeaders: false,
    skip: skipLimiterInTests,
    store: createExpressRateLimitStore(rateLimitDriver, 'rl_checkout', checkoutWindowMs),
    keyGenerator: (req: Request) => {
      const apiKey = String(req.header('X-Tenant-Api-Key') || req.header('X-Api-Key') || '').trim();
      if (apiKey) return `key:${sha256Hex(apiKey).slice(0, 24)}`;
      return ipKeyGenerator(req.ip || '127.0.0.1');
    },
    validate: { keyGeneratorIpFallback: false },
    message: { error: 'Checkout risk API rate limit exceeded.' },
  });

  const emailWindowMs = 15 * 60 * 1000;
  const emailLimiter = rateLimit({
    windowMs: emailWindowMs,
    max: Number(process.env.RATE_LIMIT_EMAIL_MAX || 10),
    standardHeaders: true,
    legacyHeaders: false,
    skip: skipLimiterInTests,
    store: createExpressRateLimitStore(rateLimitDriver, 'rl_email', emailWindowMs),
    message: { error: 'Email dispatch rate limit exceeded.' },
  });

  const webhookWindowMs = 60 * 1000;
  const webhookLimiter = rateLimit({
    windowMs: webhookWindowMs,
    max: Number(process.env.RATE_LIMIT_WEBHOOK_MAX || 600),
    standardHeaders: true,
    legacyHeaders: false,
    skip: skipLimiterInTests,
    store: createExpressRateLimitStore(rateLimitDriver, 'rl_webhook', webhookWindowMs),
    keyGenerator: (req: Request) => {
      const slug = String(req.params?.tenantSlug || '').trim();
      const source = String(req.params?.source || 'generic').trim();
      return slug ? `${slug}:${source}` : `${ipKeyGenerator(req.ip || '127.0.0.1')}:${source}`;
    },
    validate: { keyGeneratorIpFallback: false },
    message: { error: 'Webhook rate limit exceeded.' },
  });

  const exportWindowMs = 15 * 60 * 1000;
  const exportLimiter = rateLimit({
    windowMs: exportWindowMs,
    max: Number(process.env.RATE_LIMIT_EXPORT_MAX || 10),
    standardHeaders: true,
    legacyHeaders: false,
    skip: skipLimiterInTests,
    store: createExpressRateLimitStore(rateLimitDriver, 'rl_export', exportWindowMs),
    message: { error: 'Too many export requests. Please retry after a few minutes.' },
  });

  const syncWindowMs = 15 * 60 * 1000;
  const syncLimiter = rateLimit({
    windowMs: syncWindowMs,
    max: Number(process.env.RATE_LIMIT_SYNC_MAX || 15),
    standardHeaders: true,
    legacyHeaders: false,
    skip: skipLimiterInTests,
    store: createExpressRateLimitStore(rateLimitDriver, 'rl_sync', syncWindowMs),
    message: { error: 'Too many import or sync requests. Please wait a few minutes before retrying.' },
  });

  app.use('/api', generalLimiter);

  // =========================================================================
  // 0. RFC 9116 security.txt (Vulnerability Disclosure)
  // =========================================================================
  app.get('/.well-known/security.txt', (req: Request, res: Response) => {
    const expires = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();
    const rawHost = String(req.header('x-forwarded-host') || req.header('host') || '')
      .split(',')[0]
      .trim();
    const safeReqHost = /^[a-z0-9.-]+(?::\d+)?$/i.test(rawHost) ? rawHost : '';
    const rawProto = String(req.header('x-forwarded-proto') || req.protocol || 'https')
      .split(',')[0]
      .trim()
      .toLowerCase();
    const safeProto = rawProto === 'http' || rawProto === 'https' ? rawProto : 'https';
    const baseUrl = (
      process.env.PUBLIC_APP_URL
        ? cfg.publicAppUrl
        : safeReqHost
        ? `${safeProto}://${safeReqHost}`
        : cfg.publicAppUrl
    ).replace(/\/+$/, '');
    const body = [
      `Contact: mailto:${cfg.securityContactEmail}`,
      `Canonical: ${baseUrl}/.well-known/security.txt`,
      `Policy: ${baseUrl}/security`,
      'Preferred-Languages: en',
      `Expires: ${expires}`,
      '',
    ].join('\n');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.status(200).send(body);
  });

  // =========================================================================
  // 1. Health, Protected Maintenance Crons & Public Catalog
  // =========================================================================
  app.get('/api/health', async (_req: Request, res: Response) => {
    if (!storeUnavailable) {
      try {
        await store.ping();
      } catch (err) {
        logStructured('warn', 'health.db_ping_failed', {
          reason: err instanceof Error ? err.message : 'Database ping failed',
        });
      }
    }
    // Liveness only: always 200 while the process serves requests (Docker HEALTHCHECK and serverless boot rely on
    // this; a 503 here would restart-loop containers). Configuration problems are reported by /api/health/ready.
    res.status(200).json({ ok: true });
  });

  // Readiness: 503 CONFIG_INCOMPLETE while required production variables are missing. Names are logged at startup,
  // never returned here. Point the external uptime monitor at this path.
  app.get('/api/health/ready', (_req: Request, res: Response) => {
    if (missingRequiredAtStartup.length > 0) {
      res.status(503).json({ ok: false, code: 'CONFIG_INCOMPLETE' });
      return;
    }
    res.status(200).json({ ok: true });
  });

  const requireCronSecret = (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    const activeCfg = getServerConfig();
    if (!activeCfg.cronSecret) {
      res.status(503).json({
        error: 'CRON_SECRET is not configured.',
        code: 'CRON_NOT_CONFIGURED',
      });
      return;
    }
    const authHeader = String(req.header('Authorization') || '');
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!match || !constantTimeEqual(match[1].trim(), activeCfg.cronSecret)) {
      res.status(401).json({
        error: 'Unauthorized cron invocation.',
        code: 'CRON_UNAUTHORIZED',
      });
      return;
    }
    next();
  };

  const handleRetentionPurgeCron = async (_req: Request, res: Response) => {
    const summary = await runDataRetentionPurge();
    res.json({
      ok: true,
      ranAt: summary.ranAt,
      expiredBackupsPurged: summary.expiredBackupsPurged,
      expiredWebhooksPurged: summary.expiredWebhooksPurged,
      expiredOrdersPurged: summary.expiredOrdersPurged,
      expiredAuditLogsPurged: summary.expiredAuditLogsPurged,
      hardDeletedUsers: summary.hardDeletedUsers,
      hardDeletedTenants: summary.hardDeletedTenants,
    });
  };
  app.get('/api/cron/retention-purge', requireCronSecret, handleRetentionPurgeCron);
  app.post('/api/cron/retention-purge', requireCronSecret, handleRetentionPurgeCron);

  const handleWebhookWorkerCron = async (_req: Request, res: Response) => {
    const batch = await drainWebhookQueue({ bus: realtimeBus });
    res.json({ ok: true, ...batch });
  };
  app.get('/api/cron/webhook-worker', requireCronSecret, handleWebhookWorkerCron);
  app.post('/api/cron/webhook-worker', requireCronSecret, handleWebhookWorkerCron);

  // Daily: grace-period expiry, scheduled downgrades and billing notice emails.
  const handleBillingMaintenanceCron = async (_req: Request, res: Response) => {
    const summary = await runBillingMaintenance();
    res.json({ ok: true, ...summary });
  };
  app.get('/api/cron/billing-maintenance', requireCronSecret, handleBillingMaintenanceCron);
  app.post('/api/cron/billing-maintenance', requireCronSecret, handleBillingMaintenanceCron);

  app.get('/api/billing/plans', (_req: Request, res: Response) => {
    if (cfg.openAccessMode) {
      res.json({
        billingEnabled: false,
        openAccessMode: true,
        plans: [],
        razorpayConfigured: false,
        sandboxAllowed: false,
      });
      return;
    }
    res.json({
      billingEnabled: true,
      openAccessMode: false,
      plans: SAAS_PLAN_ORDER.map((id) => SAAS_PLAN_CATALOG[id]),
      razorpayConfigured: isRazorpayLiveConfigured(),
      sandboxAllowed: isSandboxModeAllowed(cfg),
    });
  });

  // =========================================================================
  // 2. Authentication, Session Bootstrap & DPDP Privacy Controls
  // =========================================================================
  app.post('/api/auth/session', authLimiter, requireAppCheckIfEnabled, requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!.user;
    const requestedTenantId = String(req.header('X-Tenant-Id') || '').trim();
    const tenants = await store.listUserTenants(user.id);

    let activeTenant =
      (requestedTenantId
        ? tenants.find((t) => t.tenant.id === requestedTenantId)?.tenant
        : undefined) ||
      tenants.find((t) => t.tenant.id === user.activeTenantId)?.tenant ||
      tenants[0]?.tenant;

    if (!activeTenant) {
      const provisioned = await store.upsertUserFromAuth({
        firebaseUid: user.firebaseUid,
        email: user.email,
        emailVerified: user.emailVerified,
        displayName: user.displayName,
        mfaEnrolled: req.authUser!.token.mfaVerified,
      });
      activeTenant = provisioned.tenant;
    }

    const membership = await store.getTenantMembership(activeTenant.id, user.id);
    if (!membership) {
      res.status(403).json({ error: 'Tenant membership missing.' });
      return;
    }

    if (activeTenant.requireMfa && !req.authUser!.token.mfaVerified) {
      res.status(403).json({
        error: 'Multi-Factor Authentication (MFA) is enforced by this organization.',
        code: 'MFA_REQUIRED',
      });
      return;
    }

    const workspaces = await store.listWorkspaces(activeTenant.id);
    const activeWorkspace =
      workspaces[0] ||
      (await store.createWorkspace(activeTenant.id, {
        name: activeTenant.name,
        currencyCode: activeTenant.defaultCurrency,
      }));
    const { subscription, entitlements } = await store.getSubscriptionAndEntitlements(
      activeTenant.id
    );
    const usage = await store.getMonthlyUsage(activeTenant.id);

    await store.recordAuditLog({
      tenantId: activeTenant.id,
      workspaceId: activeWorkspace.id,
      actorUserId: user.id,
      actorLabel: user.email,
      actorRole: membership.member.role,
      action: 'auth.session.established',
      resourceType: 'session',
      resourceId: user.id,
      detail: `Authenticated session (${req.authUser!.token.mfaVerified ? 'MFA' : 'Single-Factor'})`,
      ipHash: hashIp(req.ip),
      requestId: req.requestId || '',
    });

    res.json({
      user: {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        emailVerified: user.emailVerified,
        mfaEnrolled: user.mfaEnrolled || req.authUser!.token.mfaVerified,
        dpdpConsentAt: user.dpdpConsentAt,
        dpdpConsentVersion: user.dpdpConsentVersion || CURRENT_TERMS_VERSION,
      },
      role: membership.member.role,
      tenant: activeTenant,
      workspace: activeWorkspace,
      workspaces,
      tenants: tenants.map((t) => ({
        id: t.tenant.id,
        name: t.tenant.name,
        slug: t.tenant.slug,
        role: t.role,
        requireMfa: t.tenant.requireMfa,
      })),
      subscription,
      entitlements,
      usage,
      // Lets the client skip calls the plan would reject with 402 (e.g. automatic pre-import backups).
      serverBackupsEnabled: cfg.openAccessMode || Boolean(entitlements.limits.serverBackups),
    });
  });

  app.post('/api/auth/logout', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!.user;
    if (user.activeTenantId) {
      await store.recordAuditLog({
        tenantId: user.activeTenantId,
        workspaceId: null,
        actorUserId: user.id,
        actorLabel: user.email,
        actorRole: 'MEMBER',
        action: 'auth.logout',
        resourceType: 'session',
        resourceId: user.id,
        detail: 'Operator signed out',
        ipHash: hashIp(req.ip),
        requestId: req.requestId || '',
      });
    }
    res.json({ ok: true });
  });

  app.post('/api/auth/revoke-sessions', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!.user;
    await store.revokeUserSessions(user.id);
    if (user.activeTenantId) {
      await store.recordAuditLog({
        tenantId: user.activeTenantId,
        workspaceId: null,
        actorUserId: user.id,
        actorLabel: user.email,
        actorRole: 'MEMBER',
        action: 'auth.sessions.revoked',
        resourceType: 'user',
        resourceId: user.id,
        detail: 'Revoked all active sessions prior to current timestamp',
        ipHash: hashIp(req.ip),
        requestId: req.requestId || '',
      });
    }
    res.json({ ok: true, revokedAt: new Date().toISOString() });
  });

  app.post('/api/auth/consent', requireAppCheckIfEnabled, requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = dpdpConsentSchema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid consent payload.' });
      return;
    }
    const version = parsed.data.version || CURRENT_TERMS_VERSION;
    const saved = await store.recordDpdpConsent(req.authUser!.user.id, version);
    if (req.authUser!.user.activeTenantId) {
      await store.recordAuditLog({
        tenantId: req.authUser!.user.activeTenantId,
        workspaceId: null,
        actorUserId: req.authUser!.user.id,
        actorLabel: req.authUser!.user.email,
        actorRole: 'MEMBER',
        action: 'dpdp.consent',
        resourceType: 'user',
        resourceId: req.authUser!.user.id,
        detail: `Recorded DPDP consent for terms version ${saved.version}`,
        ipHash: hashIp(req.ip),
        requestId: req.requestId || '',
      });
    }
    res.json({ ok: true, consentedAt: saved.consentedAt, version: saved.version });
  });

  app.get('/api/account/export', exportLimiter, requireAppCheckIfEnabled, requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const bundle = await store.exportUserAccountData(req.authUser!.user.id);
    if (!bundle) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    const workspacesCsv = buildCsvString(
      ['tenant_id', 'tenant_name', 'workspace_id', 'workspace_name', 'currency_code', 'created_at'],
      bundle.organizations.flatMap((org) =>
        org.workspaces.map((ws) => [
          org.tenant.id,
          org.tenant.name,
          ws.id,
          ws.name,
          ws.currencyCode,
          ws.createdAt,
        ])
      )
    );

    const ordersCsv = buildCsvString(
      [
        'workspace_id',
        'order_id',
        'order_date',
        'customer_id',
        'pincode',
        'payment_mode',
        'order_value',
        'order_status',
        'return_flag',
        'refund_flag',
        'return_reason',
      ],
      bundle.organizations.flatMap((org) =>
        org.orders.map((o) => [
          o.workspaceId,
          o.orderId,
          o.orderDate,
          o.customerId,
          o.pincode,
          o.paymentMode,
          o.orderValue,
          o.orderStatus,
          o.returnFlag,
          o.refundFlag,
          o.returnReason,
        ])
      )
    );

    const reviewsCsv = buildCsvString(
      ['workspace_id', 'customer_id', 'decision', 'risk_score_at_review', 'notes', 'updated_at'],
      bundle.organizations.flatMap((org) =>
        org.reviews.map((r) => [
          r.workspaceId,
          r.customerId,
          r.decision,
          r.riskScoreAtReview,
          r.notes,
          r.updatedAt,
        ])
      )
    );

    const invoicesCsv = buildCsvString(
      [
        'tenant_id',
        'invoice_number',
        'document_type',
        'financial_year',
        'plan_id',
        'billing_cycle',
        'currency',
        'subtotal_minor',
        'tax_amount_minor',
        'amount_minor',
        'status',
        'issued_at',
      ],
      bundle.organizations.flatMap((org) =>
        org.invoices.map((inv) => [
          inv.tenantId,
          inv.invoiceNumber,
          inv.documentType,
          inv.financialYear,
          inv.planId,
          inv.billingCycle,
          inv.currency,
          inv.subtotalMinor,
          inv.taxAmountMinor,
          inv.amountMinor,
          inv.status,
          inv.issuedAt,
        ])
      )
    );

    const auditCsv = buildCsvString(
      ['tenant_id', 'action', 'actor_label', 'actor_role', 'resource_type', 'resource_id', 'detail', 'created_at'],
      bundle.organizations.flatMap((org) =>
        org.auditLogs.map((log) => [
          log.tenantId,
          log.action,
          log.actorLabel,
          log.actorRole,
          log.resourceType,
          log.resourceId,
          log.detail,
          log.createdAt,
        ])
      )
    );

    const zipBuffer = buildZipBuffer([
      { name: 'account.json', content: JSON.stringify(bundle, null, 2) },
      { name: 'workspaces.csv', content: workspacesCsv },
      { name: 'orders.csv', content: ordersCsv },
      { name: 'reviews.csv', content: reviewsCsv },
      { name: 'invoices.csv', content: invoicesCsv },
      { name: 'audit_logs.csv', content: auditCsv },
    ]);

    if (req.authUser!.user.activeTenantId) {
      await store.recordAuditLog({
        tenantId: req.authUser!.user.activeTenantId,
        workspaceId: null,
        actorUserId: req.authUser!.user.id,
        actorLabel: req.authUser!.user.email,
        actorRole: 'MEMBER',
        action: 'account.dpdp_export',
        resourceType: 'user',
        resourceId: req.authUser!.user.id,
        detail: `Downloaded DPDP ZIP export (${bundle.organizations.length} organization(s))`,
        ipHash: hashIp(req.ip),
        requestId: req.requestId || '',
      });
    }

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="rtoiq-dpdp-export.zip"');
    res.setHeader('Cache-Control', 'private, no-store');
    res.status(200).send(zipBuffer);
  });

  app.delete('/api/account', authLimiter, requireAppCheckIfEnabled, requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const result = await store.deleteUserAccount(req.authUser!.user.id);
    if (!result.deleted) {
      res.status(409).json({
        error: result.blockedReason || 'Unable to delete account.',
        code: 'ACCOUNT_DELETION_BLOCKED',
      });
      return;
    }
    res.json({
      ok: true,
      deleted: true,
      deletionScheduledFor: result.deletionScheduledFor,
      purgedSoloTenantIds: result.purgedSoloTenantIds || [],
      revokedApiKeysCount: result.revokedApiKeysCount || 0,
      purgedBackupsCount: result.purgedBackupsCount || 0,
    });
  });

  // =========================================================================
  // 3. Organizations (Tenants) & Workspaces
  // =========================================================================
  app.get('/api/tenants', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const list = await store.listUserTenants(req.authUser!.user.id);
    res.json({
      tenants: list.map((t) => ({
        ...t.tenant,
        role: t.role,
        status: t.status,
      })),
    });
  });

  app.post('/api/tenants', authLimiter, requireAppCheckIfEnabled, requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = createTenantSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid organization payload.' });
      return;
    }
    const created = await store.createTenant(req.authUser!.user.id, parsed.data);
    await store.recordAuditLog({
      tenantId: created.tenant.id,
      workspaceId: created.workspace.id,
      actorUserId: req.authUser!.user.id,
      actorLabel: req.authUser!.user.email,
      actorRole: 'OWNER',
      action: 'tenant.create',
      resourceType: 'tenant',
      resourceId: created.tenant.id,
      detail: `Created organization "${created.tenant.name}"`,
      ipHash: hashIp(req.ip),
      requestId: req.requestId || '',
    });
    res.status(201).json(created);
  });

  app.patch(
    '/api/tenants/current',
    requireAuth,
    resolveTenantContext,
    requireRole('OWNER', 'ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = updateTenantSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid tenant settings.' });
        return;
      }
      if (parsed.data.requireMfa !== undefined && req.tenantCtx!.member.role !== 'OWNER') {
        res.status(403).json({ error: 'Only an organization OWNER can change MFA policy.' });
        return;
      }
      const limits = req.tenantCtx!.entitlements.limits;
      const planId = req.tenantCtx!.entitlements.planId;
      if (
        !cfg.openAccessMode &&
        ((parsed.data.retentionDaysOrders !== undefined &&
          parsed.data.retentionDaysOrders > limits.maxRetentionDaysOrders) ||
          (parsed.data.retentionDaysAudit !== undefined &&
            parsed.data.retentionDaysAudit > limits.maxRetentionDaysAudit) ||
          (parsed.data.retentionDaysWebhooks !== undefined &&
            parsed.data.retentionDaysWebhooks > limits.maxRetentionDaysWebhooks) ||
          (parsed.data.retentionDaysBackups !== undefined &&
            parsed.data.retentionDaysBackups > limits.maxRetentionDaysBackups))
      ) {
        res.status(402).json({
          error: `Requested retention window exceeds ${planId} plan ceiling (Orders: ${limits.maxRetentionDaysOrders}d, Audit: ${limits.maxRetentionDaysAudit}d, Webhooks: ${limits.maxRetentionDaysWebhooks}d, Backups: ${limits.maxRetentionDaysBackups}d). Upgrade to extend data retention.`,
          code: 'PLAN_UPGRADE_REQUIRED',
          limits: {
            maxRetentionDaysOrders: limits.maxRetentionDaysOrders,
            maxRetentionDaysAudit: limits.maxRetentionDaysAudit,
            maxRetentionDaysWebhooks: limits.maxRetentionDaysWebhooks,
            maxRetentionDaysBackups: limits.maxRetentionDaysBackups,
          },
        });
        return;
      }

      const updated = await store.updateTenant(req.tenantCtx!.tenant.id, parsed.data);
      await store.recordAuditLog({
        tenantId: req.tenantCtx!.tenant.id,
        workspaceId: null,
        actorUserId: req.authUser!.user.id,
        actorLabel: req.authUser!.user.email,
        actorRole: req.tenantCtx!.member.role,
        action: 'tenant.settings.update',
        resourceType: 'tenant',
        resourceId: req.tenantCtx!.tenant.id,
        detail: `Updated tenant settings (${Object.keys(parsed.data).join(', ') || 'no changes'})`,
        ipHash: hashIp(req.ip),
        requestId: req.requestId || '',
      });
      res.json({ ok: true, tenant: updated });
    }
  );

  app.get('/api/workspaces', requireAuth, resolveTenantContext, async (req: AuthenticatedRequest, res: Response) => {
    const workspaces = await store.listWorkspaces(req.tenantCtx!.tenant.id);
    res.json({ workspaces });
  });

  app.post(
    '/api/workspaces',
    requireAppCheckIfEnabled,
    requireAuth,
    resolveTenantContext,
    requireRole('OWNER', 'ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = workspaceCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid workspace payload.' });
        return;
      }

      const existing = await store.listWorkspaces(req.tenantCtx!.tenant.id);
      const maxWs = req.tenantCtx!.entitlements.limits.maxWorkspaces;
      if (maxWs !== null && existing.length >= maxWs) {
        res.status(402).json({
          error: `Workspace limit reached (${existing.length}/${maxWs}) on ${req.tenantCtx!.entitlements.planId} plan. Upgrade to add more storefronts.`,
          code: 'PLAN_UPGRADE_REQUIRED',
          limit: maxWs,
        });
        return;
      }

      const workspace = await store.createWorkspace(req.tenantCtx!.tenant.id, parsed.data);
      await store.recordAuditLog({
        tenantId: req.tenantCtx!.tenant.id,
        workspaceId: workspace.id,
        actorUserId: req.authUser!.user.id,
        actorLabel: req.authUser!.user.email,
        actorRole: req.tenantCtx!.member.role,
        action: 'workspace.create',
        resourceType: 'workspace',
        resourceId: workspace.id,
        detail: `Created workspace "${workspace.name}"`,
        ipHash: hashIp(req.ip),
        requestId: req.requestId || '',
      });
      res.status(201).json({ ok: true, workspace });
    }
  );

  app.patch(
    '/api/workspaces/:id',
    requireAuth,
    resolveTenantContext,
    requireRole('OWNER', 'ADMIN', 'ANALYST'),
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = workspaceUpdateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid workspace update.' });
        return;
      }
      const wsId = String(req.params.id || '');
      if ((parsed.data.name || parsed.data.currencyCode) && req.tenantCtx!.member.role === 'ANALYST') {
        res.status(403).json({ error: 'Only OWNER or ADMIN can rename or change currency of a workspace.' });
        return;
      }
      const updated = await store.updateWorkspace(req.tenantCtx!.tenant.id, wsId, parsed.data);
      if (!updated) {
        res.status(404).json({ error: 'Workspace not found in this organization.' });
        return;
      }
      res.json({ ok: true, workspace: updated });
    }
  );

  app.delete(
    '/api/workspaces/:id',
    requireAuth,
    resolveTenantContext,
    requireRole('OWNER', 'ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      const wsId = String(req.params.id || '');
      try {
        const deleted = await store.deleteWorkspace(req.tenantCtx!.tenant.id, wsId);
        if (!deleted) {
          res.status(404).json({ error: 'Workspace not found.' });
          return;
        }
        await store.recordAuditLog({
          tenantId: req.tenantCtx!.tenant.id,
          workspaceId: wsId,
          actorUserId: req.authUser!.user.id,
          actorLabel: req.authUser!.user.email,
          actorRole: req.tenantCtx!.member.role,
          action: 'workspace.delete',
          resourceType: 'workspace',
          resourceId: wsId,
          detail: 'Deleted workspace',
          ipHash: hashIp(req.ip),
          requestId: req.requestId || '',
        });
        res.json({ ok: true, deleted: true });
      } catch (err) {
        if (isDatabaseUnavailableError(err)) throw err;
        res.status(409).json({
          error: err instanceof Error ? err.message : 'Unable to delete workspace.',
        });
      }
    }
  );

  // =========================================================================
  // 4. Team RBAC & Invitations
  // =========================================================================
  app.get('/api/team/members', requireAuth, resolveTenantContext, async (req: AuthenticatedRequest, res: Response) => {
    const members = await store.listTenantMembers(req.tenantCtx!.tenant.id);
    res.json({ members });
  });

  app.patch(
    '/api/team/members/:id',
    requireAuth,
    resolveTenantContext,
    requireRole('OWNER', 'ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = memberPatchSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid member update.' });
        return;
      }

      const memberId = String(req.params.id || '');
      const tenantId = req.tenantCtx!.tenant.id;
      const target = await store.getTenantMemberById(tenantId, memberId);
      if (!target) {
        res.status(404).json({ error: 'Team member not found in this organization.' });
        return;
      }

      const allMembers = await store.listTenantMembers(tenantId);
      const check = validateMemberMutation({
        actorUserId: req.authUser!.user.id,
        actorRole: req.tenantCtx!.member.role,
        targetMember: target,
        allMembers,
        nextRole: parsed.data.role,
        nextStatus: parsed.data.status,
      });
      if (!check.ok) {
        res.status(check.status).json({ error: check.error });
        return;
      }

      const updated = await store.updateTenantMember(tenantId, memberId, parsed.data);
      await store.recordAuditLog({
        tenantId,
        workspaceId: req.tenantCtx!.workspace.id,
        actorUserId: req.authUser!.user.id,
        actorLabel: req.authUser!.user.email,
        actorRole: req.tenantCtx!.member.role,
        action: 'team.member.update',
        resourceType: 'member',
        resourceId: memberId,
        detail: `Updated member ${target.email} (${parsed.data.role || target.role} / ${parsed.data.status || target.status})`,
        ipHash: hashIp(req.ip),
        requestId: req.requestId || '',
      });
      res.json({ ok: true, member: updated });
    }
  );

  app.delete(
    '/api/team/members/:id',
    requireAuth,
    resolveTenantContext,
    requireRole('OWNER', 'ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      const memberId = String(req.params.id || '');
      const tenantId = req.tenantCtx!.tenant.id;
      const target = await store.getTenantMemberById(tenantId, memberId);
      if (!target) {
        res.status(404).json({ error: 'Team member not found.' });
        return;
      }
      const allMembers = await store.listTenantMembers(tenantId);
      const check = validateMemberMutation({
        actorUserId: req.authUser!.user.id,
        actorRole: req.tenantCtx!.member.role,
        targetMember: target,
        allMembers,
        isDelete: true,
      });
      if (!check.ok) {
        res.status(check.status).json({ error: check.error });
        return;
      }

      await store.removeTenantMember(tenantId, memberId);
      await store.recordAuditLog({
        tenantId,
        workspaceId: req.tenantCtx!.workspace.id,
        actorUserId: req.authUser!.user.id,
        actorLabel: req.authUser!.user.email,
        actorRole: req.tenantCtx!.member.role,
        action: 'team.member.remove',
        resourceType: 'member',
        resourceId: memberId,
        detail: `Removed member ${target.email}`,
        ipHash: hashIp(req.ip),
        requestId: req.requestId || '',
      });
      res.json({ ok: true, deleted: true });
    }
  );

  app.get(
    '/api/team/invitations',
    requireAuth,
    resolveTenantContext,
    requireRole('OWNER', 'ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      const invitations = await store.listTenantInvitations(req.tenantCtx!.tenant.id);
      res.json({ invitations });
    }
  );

  app.post(
    '/api/team/invitations',
    requireAppCheckIfEnabled,
    requireAuth,
    resolveTenantContext,
    requireRole('OWNER', 'ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = inviteCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid invitation payload.' });
        return;
      }

      const tenantId = req.tenantCtx!.tenant.id;
      const members = await store.listTenantMembers(tenantId);
      const invites = await store.listTenantInvitations(tenantId);
      const pendingInvites = invites.filter((i) => i.status === 'PENDING');
      const seatLimit = req.tenantCtx!.entitlements.limits.maxTeamMembers;

      const dayAgoMs = Date.now() - 24 * 60 * 60 * 1000;
      const recentDailyInvites = invites.filter((i) => {
        const createdMs = Date.parse(i.createdAt);
        return Number.isFinite(createdMs) && createdMs >= dayAgoMs;
      }).length;
      if (recentDailyInvites >= OPEN_ACCESS_RESOURCE_CAPS.maxInvitationsPerDay) {
        res.status(429).json({
          error: `Daily invitation limit reached (${OPEN_ACCESS_RESOURCE_CAPS.maxInvitationsPerDay}/day). Please retry tomorrow.`,
          code: 'DAILY_INVITATION_LIMIT_EXCEEDED',
          limit: OPEN_ACCESS_RESOURCE_CAPS.maxInvitationsPerDay,
        });
        return;
      }

      if (
        seatLimit !== null &&
        members.filter((m) => m.status === 'ACTIVE').length + pendingInvites.length >= seatLimit
      ) {
        res.status(402).json({
          error: `Team seat limit reached (${seatLimit}) on ${req.tenantCtx!.entitlements.planId} plan. Upgrade to invite more operators.`,
          code: 'PLAN_UPGRADE_REQUIRED',
        });
        return;
      }

      const rawToken = `inv_${crypto.randomBytes(24).toString('hex')}`;
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      const invitation = await store.createTenantInvitation({
        tenantId,
        email: parsed.data.email,
        displayName: parsed.data.displayName || parsed.data.email.split('@')[0],
        role: parsed.data.role,
        tokenHash: sha256Hex(rawToken),
        invitedBy: req.authUser!.user.id,
        expiresAt,
      });

      await store.recordAuditLog({
        tenantId,
        workspaceId: req.tenantCtx!.workspace.id,
        actorUserId: req.authUser!.user.id,
        actorLabel: req.authUser!.user.email,
        actorRole: req.tenantCtx!.member.role,
        action: 'team.invitation.create',
        resourceType: 'invitation',
        resourceId: invitation.id,
        detail: `Invited ${invitation.email} as ${invitation.role}`,
        ipHash: hashIp(req.ip),
        requestId: req.requestId || '',
      });

      res.status(201).json({
        ok: true,
        invitation,
        inviteToken: rawToken,
      });
    }
  );

  app.delete(
    '/api/team/invitations/:id',
    requireAuth,
    resolveTenantContext,
    requireRole('OWNER', 'ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      const ok = await store.revokeTenantInvitation(
        req.tenantCtx!.tenant.id,
        String(req.params.id || '')
      );
      if (!ok) {
        res.status(404).json({ error: 'Pending invitation not found.' });
        return;
      }
      res.json({ ok: true, revoked: true });
    }
  );

  app.post('/api/team/invitations/accept', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = inviteAcceptSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid invitation token is required.' });
      return;
    }
    try {
      const accepted = await store.acceptTenantInvitation(
        sha256Hex(parsed.data.token),
        req.authUser!.user
      );
      await store.recordAuditLog({
        tenantId: accepted.tenant.id,
        workspaceId: null,
        actorUserId: req.authUser!.user.id,
        actorLabel: req.authUser!.user.email,
        actorRole: accepted.member.role,
        action: 'team.invitation.accepted',
        resourceType: 'member',
        resourceId: accepted.member.id,
        detail: `Joined organization as ${accepted.member.role}`,
        ipHash: hashIp(req.ip),
        requestId: req.requestId || '',
      });
      res.json({ ok: true, tenant: accepted.tenant, member: accepted.member });
    } catch (err) {
      if (isDatabaseUnavailableError(err)) throw err;
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to accept invitation.',
      });
    }
  });

  // =========================================================================
  // 5. Scoped Tenant API Keys
  // =========================================================================
  app.get(
    '/api/api-keys',
    requireAuth,
    resolveTenantContext,
    requireRole('OWNER', 'ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      const keys = await store.listTenantApiKeys(req.tenantCtx!.tenant.id);
      res.json({
        apiKeys: keys.map((k) => ({
          id: k.id,
          workspaceId: k.workspaceId,
          name: k.name,
          keyPrefix: k.keyPrefix,
          scopes: k.scopes,
          lastUsedAt: k.lastUsedAt,
          createdAt: k.createdAt,
        })),
      });
    }
  );

  app.post(
    '/api/api-keys',
    requireAppCheckIfEnabled,
    requireAuth,
    resolveTenantContext,
    requireRole('OWNER', 'ADMIN'),
    requireEntitlement('checkoutRiskApi'),
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = apiKeyCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid API key payload.' });
        return;
      }

      const activeKeys = await store.listTenantApiKeys(req.tenantCtx!.tenant.id);
      if (activeKeys.length >= OPEN_ACCESS_RESOURCE_CAPS.maxApiKeys) {
        res.status(429).json({
          error: `Active API key limit reached (${OPEN_ACCESS_RESOURCE_CAPS.maxApiKeys}). Revoke an unused key before creating another.`,
          code: 'API_KEY_LIMIT_REACHED',
          limit: OPEN_ACCESS_RESOURCE_CAPS.maxApiKeys,
        });
        return;
      }

      const rawKey = `rtoiq_live_${crypto.randomBytes(24).toString('hex')}`;
      const record = await store.createTenantApiKey({
        tenantId: req.tenantCtx!.tenant.id,
        workspaceId: req.tenantCtx!.workspace.id,
        name: parsed.data.name,
        keyPrefix: rawKey.slice(0, 18),
        keyHash: sha256Hex(rawKey),
        scopes: parsed.data.scopes || ['risk:check'],
        createdBy: req.authUser!.user.id,
      });

      await store.recordAuditLog({
        tenantId: req.tenantCtx!.tenant.id,
        workspaceId: req.tenantCtx!.workspace.id,
        actorUserId: req.authUser!.user.id,
        actorLabel: req.authUser!.user.email,
        actorRole: req.tenantCtx!.member.role,
        action: 'api_key.create',
        resourceType: 'api_key',
        resourceId: record.id,
        detail: `Issued API key "${record.name}" (${record.keyPrefix}...)`,
        ipHash: hashIp(req.ip),
        requestId: req.requestId || '',
      });

      res.status(201).json({
        ok: true,
        apiKey: {
          id: record.id,
          name: record.name,
          keyPrefix: record.keyPrefix,
          scopes: record.scopes,
          createdAt: record.createdAt,
        },
        plaintextKey: rawKey,
      });
    }
  );

  app.delete(
    '/api/api-keys/:id',
    requireAuth,
    resolveTenantContext,
    requireRole('OWNER', 'ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      const ok = await store.revokeTenantApiKey(
        req.tenantCtx!.tenant.id,
        String(req.params.id || '')
      );
      if (!ok) {
        res.status(404).json({ error: 'Active API key not found.' });
        return;
      }
      await store.recordAuditLog({
        tenantId: req.tenantCtx!.tenant.id,
        workspaceId: req.tenantCtx!.workspace.id,
        actorUserId: req.authUser!.user.id,
        actorLabel: req.authUser!.user.email,
        actorRole: req.tenantCtx!.member.role,
        action: 'api_key.revoke',
        resourceType: 'api_key',
        resourceId: String(req.params.id || ''),
        detail: 'Revoked tenant API key',
        ipHash: hashIp(req.ip),
        requestId: req.requestId || '',
      });
      res.json({ ok: true, revoked: true });
    }
  );

  // =========================================================================
  // 6. Tenant-Isolated Integrations, Encrypted Credentials, SSE & Webhooks
  // =========================================================================
  app.get(
    '/api/integrations/status',
    requireAuth,
    resolveTenantContext,
    async (req: AuthenticatedRequest, res: Response) => {
      const tenantId = req.tenantCtx!.tenant.id;
      const workspaceId = req.tenantCtx!.workspace.id;
      const slug = req.tenantCtx!.tenant.slug;
      const configs = await store.listIntegrations(tenantId, workspaceId);
      const events = await store.listWebhookEvents(tenantId, 100);
      const riskOrders = await store.getRiskIndexOrders(tenantId, workspaceId);

      const byProvider = new Map(configs.map((c) => [c.provider, c]));
      const shopify = byProvider.get('shopify');
      const woocommerce = byProvider.get('woocommerce');
      const shiprocket = byProvider.get('shiprocket');
      const delhivery = byProvider.get('delhivery');

      res.json({
        tenantSlug: slug,
        connectors: {
          shopify: {
            apiConfigured: Boolean(shopify?.credentialsEncrypted),
            webhookSecretConfigured: Boolean(shopify?.webhookSecretEncrypted),
            storeHost: shopify?.storeHost || '',
            credentialsMask: shopify?.credentialsMask || '',
            webhookSecretMask: shopify?.webhookSecretMask || '',
            lastSyncedAt: shopify?.lastSyncedAt || null,
            webhookPath: `/api/webhooks/t/${slug}/shopify/orders`,
            syncPath: '/api/integrations/shopify/sync',
          },
          woocommerce: {
            apiConfigured: Boolean(woocommerce?.credentialsEncrypted),
            webhookSecretConfigured: Boolean(woocommerce?.webhookSecretEncrypted),
            storeHost: woocommerce?.storeHost || '',
            credentialsMask: woocommerce?.credentialsMask || '',
            webhookSecretMask: woocommerce?.webhookSecretMask || '',
            lastSyncedAt: woocommerce?.lastSyncedAt || null,
            webhookPath: `/api/webhooks/t/${slug}/woocommerce/orders`,
            syncPath: '/api/integrations/woocommerce/sync',
          },
          shiprocket: {
            tokenConfigured: Boolean(shiprocket?.webhookSecretEncrypted),
            webhookSecretMask: shiprocket?.webhookSecretMask || '',
            webhookPath: `/api/webhooks/t/${slug}/shiprocket/ndr`,
          },
          delhivery: {
            tokenConfigured: Boolean(delhivery?.webhookSecretEncrypted),
            webhookSecretMask: delhivery?.webhookSecretMask || '',
            webhookPath: `/api/webhooks/t/${slug}/delhivery/ndr`,
          },
        },
        security: {
          liveAuthEnforced: true,
          webhooksFailClosed: cfg.webhooksFailClosed,
          persistenceBacked: store.driver === 'postgres',
          riskIndexCount: riskOrders.length,
        },
        recentEventCount: events.length,
        totalSyncedOrders: events.reduce((sum, e) => sum + e.ordersProcessed, 0),
      });
    }
  );

  app.put(
    '/api/integrations/:provider/credentials',
    requireAuth,
    resolveTenantContext,
    requireRole('OWNER', 'ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      const provider = String(req.params.provider || '').toLowerCase() as ConnectorSource;
      if (!['shopify', 'woocommerce', 'shiprocket', 'delhivery'].includes(provider)) {
        res.status(400).json({ error: 'Unsupported integration provider.' });
        return;
      }

      const parsed = integrationCredentialsSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid credentials.' });
        return;
      }

      const tenantId = req.tenantCtx!.tenant.id;
      const workspaceId = req.tenantCtx!.workspace.id;
      const existing = await store.getIntegration(tenantId, workspaceId, provider);

      let cleanOrigin = existing?.storeHost || '';
      if (parsed.data.storeHost !== undefined) {
        if (parsed.data.storeHost.trim()) {
          try {
            const validated = await resolveAndValidateOutboundHost(parsed.data.storeHost, {
              provider:
                provider === 'shopify'
                  ? 'shopify'
                  : provider === 'woocommerce'
                  ? 'woocommerce'
                  : undefined,
              lookupFn: options.dnsLookupFn,
            });
            cleanOrigin = validated.origin;
          } catch (err) {
            res.status(400).json({
              error: err instanceof Error ? err.message : 'Invalid integration host.',
            });
            return;
          }
        } else {
          cleanOrigin = '';
        }
      }

      let credentialsEncrypted = existing?.credentialsEncrypted || '';
      let credentialsMask = existing?.credentialsMask || '';

      if (provider === 'shopify' && parsed.data.accessToken) {
        if (!cleanOrigin) {
          res.status(400).json({ error: 'Shopify store domain is required.' });
          return;
        }
        credentialsEncrypted = encryptSecret(
          JSON.stringify({ accessToken: parsed.data.accessToken })
        );
        credentialsMask = maskSecret(parsed.data.accessToken);
      } else if (
        provider === 'woocommerce' &&
        (parsed.data.consumerKey || parsed.data.consumerSecret)
      ) {
        if (!cleanOrigin) {
          res.status(400).json({ error: 'WooCommerce store URL is required.' });
          return;
        }
        const prev = parseEncryptedCredentials(credentialsEncrypted);
        const ck = parsed.data.consumerKey || prev.consumerKey || '';
        const cs = parsed.data.consumerSecret || prev.consumerSecret || '';
        if (!ck || !cs) {
          res.status(400).json({ error: 'Both Consumer Key and Consumer Secret are required.' });
          return;
        }
        credentialsEncrypted = encryptSecret(
          JSON.stringify({ consumerKey: ck, consumerSecret: cs })
        );
        credentialsMask = `${maskSecret(ck)} / ${maskSecret(cs)}`;
      }

      let webhookSecretEncrypted = existing?.webhookSecretEncrypted || '';
      let webhookSecretMask = existing?.webhookSecretMask || '';
      if (parsed.data.webhookSecret !== undefined) {
        if (parsed.data.webhookSecret.trim()) {
          webhookSecretEncrypted = encryptSecret(parsed.data.webhookSecret.trim());
          webhookSecretMask = maskSecret(parsed.data.webhookSecret.trim());
        } else {
          webhookSecretEncrypted = '';
          webhookSecretMask = '';
        }
      }

      const saved = await store.upsertIntegration({
        tenantId,
        workspaceId,
        provider,
        status: parsed.data.status || 'ACTIVE',
        storeHost: cleanOrigin,
        credentialsEncrypted,
        webhookSecretEncrypted,
        credentialsMask,
        webhookSecretMask,
        // A successful sync proves control of THIS host with THESE credentials; changing either invalidates the proof.
        lastSyncedAt:
          cleanOrigin === (existing?.storeHost || '') && credentialsEncrypted === (existing?.credentialsEncrypted || '')
            ? existing?.lastSyncedAt || null
            : null,
        lastError: '',
      });

      await store.recordAuditLog({
        tenantId,
        workspaceId,
        actorUserId: req.authUser!.user.id,
        actorLabel: req.authUser!.user.email,
        actorRole: req.tenantCtx!.member.role,
        action: 'integration.credentials.update',
        resourceType: 'integration',
        resourceId: provider,
        detail: `Updated encrypted credentials for ${provider}`,
        ipHash: hashIp(req.ip),
        requestId: req.requestId || '',
      });

      res.json({
        ok: true,
        integration: {
          provider: saved.provider,
          status: saved.status,
          storeHost: saved.storeHost,
          credentialsMask: saved.credentialsMask,
          webhookSecretMask: saved.webhookSecretMask,
          updatedAt: saved.updatedAt,
        },
      });
    }
  );

  app.delete(
    '/api/integrations/:provider/credentials',
    requireAuth,
    resolveTenantContext,
    requireRole('OWNER', 'ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      const provider = String(req.params.provider || '').toLowerCase() as ConnectorSource;
      if (!['shopify', 'woocommerce', 'shiprocket', 'delhivery'].includes(provider)) {
        res.status(400).json({ error: 'Unsupported integration provider.' });
        return;
      }
      await store.deleteIntegration(req.tenantCtx!.tenant.id, req.tenantCtx!.workspace.id, provider);
      res.json({ ok: true, deleted: true });
    }
  );

  app.get('/api/integrations/events', requireAuth, resolveTenantContext, async (req: AuthenticatedRequest, res: Response) => {
    const events = await store.listWebhookEvents(req.tenantCtx!.tenant.id, 100);
    const fingerprint = events
      .map((e) => `${e.id}:${e.status}:${e.retryCount}:${e.processedAt || e.deadLetteredAt || ''}`)
      .join('|');
    const etag = `"${sha256Hex(fingerprint).slice(0, 24)}"`;
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    if (req.header('If-None-Match') === etag) {
      res.status(304).end();
      return;
    }
    res.json({ events: events.map(toWireEvent) });
  });

  app.get(
    '/api/integrations/dead-letter',
    requireAuth,
    resolveTenantContext,
    requireRole('OWNER', 'ADMIN'),
    requireEntitlement('liveSyncWebhooks'),
    async (req: AuthenticatedRequest, res: Response) => {
      const deadEvents = await store.listDeadLetterWebhookEvents(req.tenantCtx!.tenant.id, 100);
      res.json({ events: deadEvents.map(toWireEvent) });
    }
  );

  app.delete(
    '/api/integrations/events',
    requireAuth,
    resolveTenantContext,
    requireRole('OWNER', 'ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      await store.clearWebhookEvents(req.tenantCtx!.tenant.id);
      await store.recordAuditLog({
        tenantId: req.tenantCtx!.tenant.id,
        workspaceId: req.tenantCtx!.workspace.id,
        actorUserId: req.authUser!.user.id,
        actorLabel: req.authUser!.user.email,
        actorRole: req.tenantCtx!.member.role,
        action: 'events.clear',
        resourceType: 'webhook_events',
        resourceId: req.tenantCtx!.tenant.id,
        detail: 'Cleared organization webhook event log',
        ipHash: hashIp(req.ip),
        requestId: req.requestId || '',
      });
      res.json({ cleared: true });
    }
  );

  app.post(
    '/api/integrations/events/:id/retry',
    requireAuth,
    resolveTenantContext,
    requireRole('OWNER', 'ADMIN'),
    requireEntitlement('liveSyncWebhooks'),
    async (req: AuthenticatedRequest, res: Response) => {
      const tenantId = req.tenantCtx!.tenant.id;
      const workspaceId = req.tenantCtx!.workspace.id;
      const eventId = String(req.params.id || '').trim();
      if (!eventId) {
        res.status(400).json({ error: 'Event ID is required.' });
        return;
      }
      const requeued = await store.requeueWebhookEvent(tenantId, eventId);
      if (!requeued) {
        res.status(404).json({ error: 'Webhook event not found.' });
        return;
      }
      await store.recordAuditLog({
        tenantId,
        workspaceId,
        actorUserId: req.authUser!.user.id,
        actorLabel: req.authUser!.user.email,
        actorRole: req.tenantCtx!.member.role,
        action: 'webhook.dead_letter.retry',
        resourceType: 'webhook_event',
        resourceId: eventId,
        detail: `Manually re-queued ${requeued.source} webhook ${eventId}`,
        ipHash: hashIp(req.ip),
        requestId: req.requestId || '',
      });
      if (options.autoRunWebhookWorker !== false) {
        scheduleWebhookWorkerTick(realtimeBus);
      }
      res.json({ ok: true, event: toWireEvent(requeued) });
    }
  );

  app.post(
    '/api/integrations/events/:id/replay',
    requireAuth,
    resolveTenantContext,
    requireRole('OWNER', 'ADMIN', 'ANALYST'),
    requireEntitlement('liveSyncWebhooks'),
    async (req: AuthenticatedRequest, res: Response) => {
      const tenantId = req.tenantCtx!.tenant.id;
      const workspaceId = req.tenantCtx!.workspace.id;
      const eventId = String(req.params.id || '');
      const existing = await store.getWebhookEvent(tenantId, eventId);
      if (!existing) {
        res.status(404).json({ error: 'Webhook event not found.' });
        return;
      }

      const orders =
        existing.orders.length > 0
          ? existing.orders
          : existing.rawPayload !== undefined
          ? normalizeWebhookBySource(existing.source, existing.rawPayload)
          : [];
      await store.appendRiskIndexOrders(tenantId, workspaceId, orders);
      const updated = await store.updateWebhookEventStatus(tenantId, eventId, {
        status: 'PROCESSED',
        orders,
        ordersProcessed: orders.length,
        retryCount: existing.retryCount + 1,
        lastError: '',
        deadLetteredAt: null,
        processedAt: new Date().toISOString(),
      });
      if (updated) {
        await realtimeBus.publishTenantEvent(tenantId, updated);
      }
      res.json({ ok: true, event: updated ? toWireEvent(updated) : null });
    }
  );

  app.post(
    '/api/integrations/stream-ticket',
    requireAuth,
    resolveTenantContext,
    async (req: AuthenticatedRequest, res: Response) => {
      const ticket = await createStreamTicket({
        userId: req.authUser!.user.id,
        tenantId: req.tenantCtx!.tenant.id,
        workspaceId: req.tenantCtx!.workspace.id,
      });
      res.json({ ticket, expiresInSeconds: 30 });
    }
  );

  app.get('/api/integrations/stream', async (req: AuthenticatedRequest, res: Response) => {
    const ticket = String(req.query.ticket || '').trim();
    let tenantId = '';

    if (ticket) {
      const resolved = await consumeStreamTicket(ticket);
      if (!resolved) {
        res.status(401).json({ error: 'Invalid or expired SSE stream ticket.' });
        return;
      }
      const membership = await store.getTenantMembership(resolved.tenantId, resolved.userId);
      if (!membership) {
        res.status(403).json({ error: 'Tenant membership revoked.' });
        return;
      }
      tenantId = resolved.tenantId;
    } else {
      const authHeader = req.header('Authorization') || '';
      const match = authHeader.match(/^Bearer\s+(.+)$/i);
      if (!match) {
        res.status(401).json({ error: 'SSE stream requires a stream ticket or Bearer token.' });
        return;
      }
      const authRes = await authenticateBearerToken(match[1]);
      if (authRes.status !== 200) {
        res.status(authRes.status).json({ error: authRes.error });
        return;
      }
      req.authUser = authRes.auth;
      const reqTenantId = String(req.header('X-Tenant-Id') || req.query.tenantId || '').trim();
      const userTenants = await store.listUserTenants(authRes.auth.user.id);
      const targetTenant = reqTenantId
        ? userTenants.find((t) => t.tenant.id === reqTenantId)?.tenant
        : userTenants[0]?.tenant;
      if (!targetTenant) {
        res.status(403).json({ error: 'Forbidden tenant stream.' });
        return;
      }
      const membership = await store.getTenantMembership(targetTenant.id, authRes.auth.user.id);
      if (!membership || membership.member.status !== 'ACTIVE') {
        res.status(403).json({ error: 'Active tenant membership required.' });
        return;
      }
      if (membership.tenant.requireMfa && !authRes.auth.token.mfaVerified) {
        res.status(403).json({
          error: 'Multi-Factor Authentication (MFA) is enforced by this organization.',
          code: 'MFA_REQUIRED',
        });
        return;
      }
      tenantId = targetTenant.id;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, tenantId })}\n\n`);
    registerTenantSseClient(tenantId, res);

    const heartbeat = setInterval(() => {
      try {
        res.write(': keepalive\n\n');
      } catch {
        clearInterval(heartbeat);
        unregisterTenantSseClient(tenantId, res);
      }
    }, 25_000);

    req.on('close', () => {
      clearInterval(heartbeat);
      unregisterTenantSseClient(tenantId, res);
    });
  });

  app.post(
    '/api/integrations/shopify/sync',
    syncLimiter,
    requireAppCheckIfEnabled,
    requireAuth,
    resolveTenantContext,
    requireRole('OWNER', 'ADMIN', 'ANALYST'),
    requireEntitlement('liveSyncWebhooks'),
    async (req: AuthenticatedRequest, res: Response) => {
      const tenantId = req.tenantCtx!.tenant.id;
      const workspaceId = req.tenantCtx!.workspace.id;
      const integ = await store.getIntegration(tenantId, workspaceId, 'shopify');
      const creds = integ ? parseEncryptedCredentials(integ.credentialsEncrypted) : {};

      if (!integ?.storeHost || !creds.accessToken) {
        res.status(400).json({
          error:
            'Shopify credentials are not configured for this workspace. Open Storefront Connections to save your encrypted Shopify domain & Admin token.',
        });
        return;
      }

      let safeOrigin: string;
      try {
        const resolved = await resolveAndValidateOutboundHost(integ.storeHost, {
          provider: 'shopify',
          lookupFn: options.dnsLookupFn,
        });
        safeOrigin = resolved.origin;
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Blocked host.' });
        return;
      }

      const limit = Math.min(250, Math.max(1, Number(req.body?.limit || 100)));
      const endpoint = `${safeOrigin}/admin/api/2025-01/orders.json?status=any&limit=${limit}`;

      try {
        const upstream = await fetch(endpoint, {
          headers: {
            'X-Shopify-Access-Token': creds.accessToken,
            Accept: 'application/json',
          },
          redirect: 'manual',
          signal: AbortSignal.timeout(10_000),
        });
        if (upstream.status >= 300 && upstream.status < 400) {
          logStructured('warn', 'shopify.sync.redirect_blocked', {
            tenantId,
            status: upstream.status,
            requestId: req.requestId,
          });
          res.status(502).json({
            error: 'External store returned a redirect, which is blocked for security reasons.',
          });
          return;
        }
        if (!upstream.ok) {
          const upstreamPreview = await readResponseTextWithLimit(upstream, 4096).catch(
            () => upstream.statusText
          );
          logStructured('warn', 'shopify.sync.upstream_error', {
            tenantId,
            status: upstream.status,
            preview: upstreamPreview.slice(0, 200),
            requestId: req.requestId,
          });
          res.status(502).json({
            error: 'Unable to sync orders from Shopify. Verify your store domain and Admin API token.',
          });
          return;
        }

        const rawJson = await readResponseTextWithLimit(upstream, 5 * 1024 * 1024);
        const data = JSON.parse(rawJson) as { orders?: Record<string, unknown>[] };
        const rawOrders = Array.isArray(data.orders) ? data.orders : [];
        const orders = normalizeWebhookBySource('shopify', rawOrders);

        const allowed = await consumeQuotaOrReject(
          res,
          tenantId,
          'ordersIngested',
          orders.length,
          req.tenantCtx!.entitlements.limits.maxOrdersPerMonth,
          req.requestId
        );
        if (!allowed) return;

        await store.appendRiskIndexOrders(tenantId, workspaceId, orders);
        const externalEventId = `shopify_sync_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
        const recorded = await store.recordWebhookEventIdempotent({
          tenantId,
          workspaceId,
          source: 'shopify',
          topic: 'admin.orders.sync',
          externalEventId,
          payloadSha256: sha256Hex(JSON.stringify(orders)),
          verified: true,
          signatureNote: `Pulled via Shopify Admin REST API (${safeOrigin})`,
          status: 'PROCESSED',
          retryCount: 0,
          lastError: '',
          ordersProcessed: orders.length,
          summary: `Synced ${orders.length} order(s) from Shopify Admin API`,
          orders,
          receivedAt: new Date().toISOString(),
          processedAt: new Date().toISOString(),
        });

        await store.upsertIntegration({
          ...integ,
          lastSyncedAt: new Date().toISOString(),
          lastError: '',
        });

        await realtimeBus.publishTenantEvent(tenantId, recorded.event);
        await store.recordAuditLog({
          tenantId,
          workspaceId,
          actorUserId: req.authUser!.user.id,
          actorLabel: req.authUser!.user.email,
          actorRole: req.tenantCtx!.member.role,
          action: 'shopify.sync',
          resourceType: 'integration',
          resourceId: 'shopify',
          detail: recorded.event.summary,
          ipHash: hashIp(req.ip),
          requestId: req.requestId || '',
        });

        res.json({ ok: true, event: toWireEvent(recorded.event), orders });
      } catch (err) {
        logStructured('warn', 'shopify.sync.exception', {
          tenantId,
          error: err instanceof Error ? err.message : String(err),
          requestId: req.requestId,
        });
        res.status(502).json({
          error: 'Unable to sync orders from Shopify. Please check your store domain and credentials.',
        });
      }
    }
  );

  app.post(
    '/api/integrations/woocommerce/sync',
    syncLimiter,
    requireAppCheckIfEnabled,
    requireAuth,
    resolveTenantContext,
    requireRole('OWNER', 'ADMIN', 'ANALYST'),
    requireEntitlement('liveSyncWebhooks'),
    async (req: AuthenticatedRequest, res: Response) => {
      const tenantId = req.tenantCtx!.tenant.id;
      const workspaceId = req.tenantCtx!.workspace.id;
      const integ = await store.getIntegration(tenantId, workspaceId, 'woocommerce');
      const creds = integ ? parseEncryptedCredentials(integ.credentialsEncrypted) : {};

      if (!integ?.storeHost || !creds.consumerKey || !creds.consumerSecret) {
        res.status(400).json({
          error:
            'WooCommerce credentials are not configured for this workspace. Open Storefront Connections to save your encrypted WooCommerce URL & REST keys.',
        });
        return;
      }

      let safeOrigin: string;
      try {
        const resolved = await resolveAndValidateOutboundHost(integ.storeHost, {
          provider: 'woocommerce',
          lookupFn: options.dnsLookupFn,
        });
        safeOrigin = resolved.origin;
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Blocked host.' });
        return;
      }

      const perPage = Math.min(100, Math.max(1, Number(req.body?.limit || 100)));
      const endpoint = `${safeOrigin}/wp-json/wc/v3/orders?per_page=${perPage}`;
      const basicAuth = Buffer.from(`${creds.consumerKey}:${creds.consumerSecret}`).toString(
        'base64'
      );

      try {
        const upstream = await fetch(endpoint, {
          headers: {
            Authorization: `Basic ${basicAuth}`,
            Accept: 'application/json',
          },
          redirect: 'manual',
          signal: AbortSignal.timeout(10_000),
        });
        if (upstream.status >= 300 && upstream.status < 400) {
          logStructured('warn', 'woocommerce.sync.redirect_blocked', {
            tenantId,
            status: upstream.status,
            requestId: req.requestId,
          });
          res.status(502).json({
            error: 'External store returned a redirect, which is blocked for security reasons.',
          });
          return;
        }
        if (!upstream.ok) {
          const upstreamPreview = await readResponseTextWithLimit(upstream, 4096).catch(
            () => upstream.statusText
          );
          logStructured('warn', 'woocommerce.sync.upstream_error', {
            tenantId,
            status: upstream.status,
            preview: upstreamPreview.slice(0, 200),
            requestId: req.requestId,
          });
          res.status(502).json({
            error: 'Unable to sync orders from WooCommerce. Verify your store URL and REST API keys.',
          });
          return;
        }

        const rawJson = await readResponseTextWithLimit(upstream, 5 * 1024 * 1024);
        const rawList = JSON.parse(rawJson) as unknown;
        const rawOrders = Array.isArray(rawList)
          ? (rawList as Record<string, unknown>[])
          : [];
        const orders = normalizeWebhookBySource('woocommerce', rawOrders);

        const allowed = await consumeQuotaOrReject(
          res,
          tenantId,
          'ordersIngested',
          orders.length,
          req.tenantCtx!.entitlements.limits.maxOrdersPerMonth,
          req.requestId
        );
        if (!allowed) return;

        await store.appendRiskIndexOrders(tenantId, workspaceId, orders);
        const externalEventId = `wc_sync_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
        const recorded = await store.recordWebhookEventIdempotent({
          tenantId,
          workspaceId,
          source: 'woocommerce',
          topic: 'wc.v3.orders.sync',
          externalEventId,
          payloadSha256: sha256Hex(JSON.stringify(orders)),
          verified: true,
          signatureNote: `Pulled via WooCommerce REST v3 (${safeOrigin})`,
          status: 'PROCESSED',
          retryCount: 0,
          lastError: '',
          ordersProcessed: orders.length,
          summary: `Synced ${orders.length} order(s) from WooCommerce REST v3`,
          orders,
          receivedAt: new Date().toISOString(),
          processedAt: new Date().toISOString(),
        });

        await store.upsertIntegration({
          ...integ,
          lastSyncedAt: new Date().toISOString(),
          lastError: '',
        });

        await realtimeBus.publishTenantEvent(tenantId, recorded.event);
        await store.recordAuditLog({
          tenantId,
          workspaceId,
          actorUserId: req.authUser!.user.id,
          actorLabel: req.authUser!.user.email,
          actorRole: req.tenantCtx!.member.role,
          action: 'woocommerce.sync',
          resourceType: 'integration',
          resourceId: 'woocommerce',
          detail: recorded.event.summary,
          ipHash: hashIp(req.ip),
          requestId: req.requestId || '',
        });

        res.json({ ok: true, event: toWireEvent(recorded.event), orders });
      } catch (err) {
        logStructured('warn', 'woocommerce.sync.exception', {
          tenantId,
          error: err instanceof Error ? err.message : String(err),
          requestId: req.requestId,
        });
        res.status(502).json({
          error: 'Unable to sync orders from WooCommerce. Please check your store URL and REST API keys.',
        });
      }
    }
  );

  // Tenant-scoped & Verified Webhook Ingestion Handler
  const handleConnectorWebhook = async (req: AuthenticatedRequest, res: Response) => {
    const sourceRaw = String(req.params.source || '').toLowerCase();
    if (!['shopify', 'woocommerce', 'shiprocket', 'delhivery'].includes(sourceRaw)) {
      res.status(400).json({ error: 'Unsupported webhook source.' });
      return;
    }
    const source = sourceRaw as ConnectorSource;
    const topic = String(
      req.params.topic ||
        req.header('X-Shopify-Topic') ||
        req.header('X-WC-Webhook-Topic') ||
        `${source}.event`
    );

    const tenantSlug = String(
      req.params.tenantSlug || req.query.tenantSlug || req.header('X-Tenant-Slug') || ''
    ).trim();
    if (!tenantSlug) {
      res.status(400).json({
        error:
          'Tenant webhook URL must include organization slug (/api/webhooks/t/:tenantSlug/:source/...).',
      });
      return;
    }

    const tenant = await store.getTenantBySlug(tenantSlug);
    if (!tenant) {
      res.status(404).json({ error: 'Unknown tenant webhook endpoint.' });
      return;
    }

    const workspaces = await store.listWorkspaces(tenant.id);
    const requestedWsId = String(req.query.workspaceId || '').trim();
    const workspace =
      (requestedWsId ? workspaces.find((w) => w.id === requestedWsId) : workspaces[0]) || null;
    if (!workspace) {
      res.status(404).json({ error: 'Target workspace not found.' });
      return;
    }

    const integ = await store.getIntegration(tenant.id, workspace.id, source);
    let expectedSecret = '';
    if (integ?.webhookSecretEncrypted) {
      try {
        expectedSecret = decryptSecret(integ.webhookSecretEncrypted);
      } catch {
        expectedSecret = '';
      }
    }
    if (!expectedSecret) {
      expectedSecret =
        source === 'shopify'
          ? String(process.env.SHOPIFY_WEBHOOK_SECRET || '').trim()
          : source === 'woocommerce'
          ? String(process.env.WOOCOMMERCE_WEBHOOK_SECRET || '').trim()
          : source === 'shiprocket'
          ? String(process.env.SHIPROCKET_WEBHOOK_TOKEN || '').trim()
          : String(process.env.DELHIVERY_WEBHOOK_TOKEN || '').trim();
    }

    if (!expectedSecret && cfg.webhooksFailClosed) {
      res.status(503).json({
        error: `Webhook secret is not configured for ${source}. Save a webhook secret in Storefront Connections before sending webhooks.`,
      });
      return;
    }

    let verified = false;
    let signatureNote = 'Unsigned non-production webhook (secret not yet configured)';

    if (expectedSecret) {
      if (source === 'shopify') {
        const sig = req.header('X-Shopify-Hmac-Sha256');
        if (!req.rawBody || !verifyHmacSha256Base64(req.rawBody, sig, expectedSecret)) {
          res.status(401).json({ error: 'Invalid Shopify HMAC-SHA256 signature.' });
          return;
        }
        verified = true;
        signatureNote = 'Verified X-Shopify-Hmac-Sha256';
      } else if (source === 'woocommerce') {
        const sig = req.header('X-WC-Webhook-Signature');
        if (!req.rawBody || !verifyHmacSha256Base64(req.rawBody, sig, expectedSecret)) {
          res.status(401).json({ error: 'Invalid WooCommerce HMAC-SHA256 signature.' });
          return;
        }
        verified = true;
        signatureNote = 'Verified X-WC-Webhook-Signature';
      } else if (source === 'shiprocket') {
        const provided = req.header('X-Api-Key') || req.header('Authorization');
        if (!verifySharedToken(provided, expectedSecret)) {
          res.status(401).json({ error: 'Invalid Shiprocket webhook token.' });
          return;
        }
        verified = true;
        signatureNote = 'Verified Shiprocket X-Api-Key';
      } else if (source === 'delhivery') {
        const provided = req.header('X-Delhivery-Token') || req.header('Authorization');
        if (!verifySharedToken(provided, expectedSecret)) {
          res.status(401).json({ error: 'Invalid Delhivery webhook token.' });
          return;
        }
        verified = true;
        signatureNote = 'Verified Delhivery token';
      }
    }

    const { entitlements } = await store.getSubscriptionAndEntitlements(tenant.id);
    if (!entitlements.limits.liveSyncWebhooks) {
      res.status(402).json({
        error: `Plan ${entitlements.planId} does not include live webhook ingestion. Upgrade to Pro or higher.`,
        code: 'PLAN_UPGRADE_REQUIRED',
      });
      return;
    }

    const quotaOk = await consumeQuotaOrReject(
      res,
      tenant.id,
      'webhooksProcessed',
      1,
      entitlements.limits.maxWebhooksPerMonth,
      req.requestId
    );
    if (!quotaOk) return;

    if (cfg.openAccessMode) {
      const dayAgoMs = Date.now() - 24 * 60 * 60 * 1000;
      const recentEvents = await store.listWebhookEvents(
        tenant.id,
        OPEN_ACCESS_RESOURCE_CAPS.maxWebhooksPerDay + 10
      );
      const dailyWebhooks = recentEvents.filter((evt) => {
        const ms = Date.parse(evt.receivedAt);
        return Number.isFinite(ms) && ms >= dayAgoMs;
      }).length;
      if (dailyWebhooks >= OPEN_ACCESS_RESOURCE_CAPS.maxWebhooksPerDay) {
        res.status(429).json({
          error: `Daily webhook ingestion cap reached (${OPEN_ACCESS_RESOURCE_CAPS.maxWebhooksPerDay}/day).`,
          code: 'DAILY_WEBHOOK_LIMIT_EXCEEDED',
          limit: OPEN_ACCESS_RESOURCE_CAPS.maxWebhooksPerDay,
        });
        return;
      }
    }

    const orders = normalizeWebhookBySource(source, req.body);
    if (orders.length === 0) {
      res.status(400).json({ error: `Empty or invalid ${source} webhook payload.` });
      return;
    }

    const payloadSha = sha256Hex(req.rawBody ? req.rawBody : JSON.stringify(req.body));
    const externalEventId =
      String(
        req.header('X-Shopify-Webhook-Id') ||
          req.header('X-WC-Webhook-Delivery-ID') ||
          req.header('X-Event-Id') ||
          ''
      ).trim() || `${source}_${payloadSha.slice(0, 32)}`;

    const first = orders[0];
    const summary = `${first.orderId} · ${first.paymentMode} · ${first.orderStatus}${
      first.returnReason ? ` (${first.returnReason})` : ''
    }`;

    const receivedAt = new Date().toISOString();
    const recorded = await store.recordWebhookEventIdempotent({
      tenantId: tenant.id,
      workspaceId: workspace.id,
      source,
      topic,
      externalEventId,
      payloadSha256: payloadSha,
      verified,
      signatureNote,
      status: 'RECEIVED',
      retryCount: 0,
      maxRetries: 5,
      lastError: '',
      ordersProcessed: orders.length,
      summary,
      orders,
      rawPayload: req.body,
      nextRetryAt: receivedAt,
      deadLetteredAt: null,
      receivedAt,
      processedAt: null,
    });

    if (!recorded.inserted) {
      res.status(200).json({ ok: true, duplicate: true, event: toWireEvent(recorded.event) });
      return;
    }

    await store.recordAuditLog({
      tenantId: tenant.id,
      workspaceId: workspace.id,
      actorUserId: null,
      actorLabel: `webhook:${source}`,
      actorRole: 'SYSTEM',
      action: `webhook.${source}.enqueued`,
      resourceType: 'webhook_event',
      resourceId: recorded.event.id,
      detail: summary,
      ipHash: hashIp(req.ip),
      requestId: req.requestId || '',
    });

    if (options.autoRunWebhookWorker !== false) {
      scheduleWebhookWorkerTick(realtimeBus);
    }

    res.status(200).json({ ok: true, queued: true, event: toWireEvent(recorded.event) });
  };

  app.post('/api/webhooks/t/:tenantSlug/:source/:topic', webhookLimiter, handleConnectorWebhook);
  app.post('/api/webhooks/t/:tenantSlug/:source', webhookLimiter, handleConnectorWebhook);
  app.post('/api/webhooks/:source/:topic', webhookLimiter, handleConnectorWebhook);

  app.post(
    '/api/webhooks/verify-sample',
    requireAuth,
    resolveTenantContext,
    requireRole('OWNER', 'ADMIN', 'ANALYST'),
    async (req: AuthenticatedRequest, res: Response) => {
      const source = String(req.body?.source || '').toLowerCase() as ConnectorSource;
      if (!['shopify', 'woocommerce', 'shiprocket', 'delhivery'].includes(source)) {
        res.status(400).json({ error: 'Unsupported connector source.' });
        return;
      }

      const payload =
        req.body?.payload && typeof req.body.payload === 'object'
          ? req.body.payload
          : buildSampleWebhookPayload(source);

      const orders = normalizeWebhookBySource(source, payload);
      if (orders.length === 0) {
        res.status(400).json({ error: 'Payload produced 0 valid orders.' });
        return;
      }

      const tenantId = req.tenantCtx!.tenant.id;
      const workspaceId = req.tenantCtx!.workspace.id;
      const first = orders[0];
      const summary = `${first.orderId} · ${first.paymentMode} · ${first.orderStatus}${
        first.returnReason ? ` (${first.returnReason})` : ''
      }`;

      const recorded = await store.recordWebhookEventIdempotent({
        tenantId,
        workspaceId,
        source,
        topic: `${source}.webhook.test`,
        externalEventId: `test_${source}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
        payloadSha256: sha256Hex(JSON.stringify(payload)),
        verified: true,
        signatureNote: 'Verified via tenant normalizer test',
        status: 'PROCESSED',
        retryCount: 0,
        lastError: '',
        ordersProcessed: orders.length,
        summary,
        orders,
        receivedAt: new Date().toISOString(),
        processedAt: new Date().toISOString(),
      });

      await store.appendRiskIndexOrders(tenantId, workspaceId, orders);
      await realtimeBus.publishTenantEvent(tenantId, recorded.event);
      await store.recordAuditLog({
        tenantId,
        workspaceId,
        actorUserId: req.authUser!.user.id,
        actorLabel: req.authUser!.user.email,
        actorRole: req.tenantCtx!.member.role,
        action: `${source}.webhook.test`,
        resourceType: 'webhook_event',
        resourceId: recorded.event.id,
        detail: summary,
        ipHash: hashIp(req.ip),
        requestId: req.requestId || '',
      });

      res.json({ ok: true, event: toWireEvent(recorded.event), payloadSent: payload });
    }
  );

  // =========================================================================
  // 7. Workspace Backups (Encrypted, Tenant-Isolated)
  // =========================================================================
  app.get('/api/backups', requireAuth, resolveTenantContext, async (req: AuthenticatedRequest, res: Response) => {
    const backups = await store.listBackups(req.tenantCtx!.tenant.id);
    res.json({ backups });
  });

  app.post(
    '/api/backups',
    syncLimiter,
    requireAppCheckIfEnabled,
    requireAuth,
    resolveTenantContext,
    requireRole('OWNER', 'ADMIN', 'ANALYST'),
    requireEntitlement('serverBackups'),
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = backupCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid backup payload.' });
        return;
      }

      const payloadBytes = Buffer.byteLength(JSON.stringify(parsed.data.payload), 'utf8');
      if (payloadBytes > OPEN_ACCESS_RESOURCE_CAPS.maxBackupBytes) {
        res.status(413).json({
          error: `Backup snapshot size exceeds maximum allowed limit (${Math.round(
            OPEN_ACCESS_RESOURCE_CAPS.maxBackupBytes / (1024 * 1024)
          )} MB).`,
          code: 'BACKUP_TOO_LARGE',
        });
        return;
      }

      const tenantId = req.tenantCtx!.tenant.id;
      const workspace = req.tenantCtx!.workspace;
      const allowed = await consumeQuotaOrReject(
        res,
        tenantId,
        'backupsCreated',
        1,
        cfg.openAccessMode ? OPEN_ACCESS_RESOURCE_CAPS.maxBackupsPerMonth : null,
        req.requestId
      );
      if (!allowed) return;

      const storeName = parsed.data.storeName || parsed.data.payload.storeName || workspace.name;
      const backupPayload: WorkspaceBackupPayload = {
        ownerId: req.authUser!.user.id,
        storeName,
        orders: parsed.data.payload.orders,
        reviews: parsed.data.payload.reviews,
        notifications: parsed.data.payload.notifications,
        importHistory: parsed.data.payload.importHistory || [],
        teamMembers: parsed.data.payload.teamMembers || [],
        alertMailConfig: parsed.data.payload.alertMailConfig,
        playbookConfig: parsed.data.payload.playbookConfig,
        profile: parsed.data.payload.profile,
      };

      const record = await store.createBackup({
        tenantId,
        workspaceId: workspace.id,
        createdBy: req.authUser!.user.id,
        backupType: parsed.data.backupType as BackupType,
        ownerId: req.authUser!.user.id,
        storeName,
        payload: backupPayload,
      });

      await store.recordAuditLog({
        tenantId,
        workspaceId: workspace.id,
        actorUserId: req.authUser!.user.id,
        actorLabel: req.authUser!.user.email,
        actorRole: req.tenantCtx!.member.role,
        action: 'backup.create',
        resourceType: 'backup',
        resourceId: record.id,
        detail: `Created encrypted ${record.backup_type} backup (${record.record_counts.orders} orders)`,
        ipHash: hashIp(req.ip),
        requestId: req.requestId || '',
      });

      const { payload: _omitPlaintext, ...summaryRecord } = record;
      res.status(201).json({ ok: true, backup: summaryRecord });
    }
  );

  app.get('/api/backups/:id', requireAuth, resolveTenantContext, async (req: AuthenticatedRequest, res: Response) => {
    const record = await store.getBackupDetail(
      req.tenantCtx!.tenant.id,
      String(req.params.id || '')
    );
    if (!record) {
      res.status(404).json({ error: 'Backup not found or belongs to another organization.' });
      return;
    }
    res.json({ ok: true, backup: record });
  });

  app.post(
    '/api/backups/:id/restore',
    syncLimiter,
    requireAppCheckIfEnabled,
    requireAuth,
    resolveTenantContext,
    requireRole('OWNER', 'ADMIN'),
    requireEntitlement('serverBackups'),
    async (req: AuthenticatedRequest, res: Response) => {
      const tenantId = req.tenantCtx!.tenant.id;
      const workspaceId = req.tenantCtx!.workspace.id;
      const target = await store.getBackupDetail(tenantId, String(req.params.id || ''));
      if (!target) {
        res.status(404).json({ error: 'Backup not found or belongs to another organization.' });
        return;
      }

      let preRestoreBackup = null;
      if (req.body?.currentSnapshot && typeof req.body.currentSnapshot === 'object') {
        const snapBytes = Buffer.byteLength(JSON.stringify(req.body.currentSnapshot), 'utf8');
        if (snapBytes > OPEN_ACCESS_RESOURCE_CAPS.maxBackupBytes) {
          res.status(413).json({
            error: `Pre-restore snapshot size exceeds maximum allowed limit (${Math.round(
              OPEN_ACCESS_RESOURCE_CAPS.maxBackupBytes / (1024 * 1024)
            )} MB).`,
            code: 'BACKUP_TOO_LARGE',
          });
          return;
        }
        const snap = req.body.currentSnapshot as Partial<WorkspaceBackupPayload>;
        preRestoreBackup = await store.createBackup({
          tenantId,
          workspaceId,
          createdBy: req.authUser!.user.id,
          backupType: 'pre_restore',
          ownerId: req.authUser!.user.id,
          storeName: String(snap.storeName || target.store_name),
          payload: {
            ownerId: req.authUser!.user.id,
            storeName: String(snap.storeName || target.store_name),
            orders: Array.isArray(snap.orders) ? snap.orders : [],
            reviews:
              snap.reviews && typeof snap.reviews === 'object'
                ? (snap.reviews as Record<string, unknown>)
                : {},
            notifications: Array.isArray(snap.notifications) ? snap.notifications : [],
            importHistory: Array.isArray(snap.importHistory) ? snap.importHistory : [],
            teamMembers: Array.isArray(snap.teamMembers) ? snap.teamMembers : [],
            alertMailConfig: snap.alertMailConfig,
            playbookConfig: snap.playbookConfig,
            profile: snap.profile,
          },
        });
      }

      if (Array.isArray(target.payload.orders)) {
        await store.replaceRiskIndexOrders(
          tenantId,
          workspaceId,
          normalizeRiskIndexPayload(target.payload.orders)
        );
      }

      await store.recordAuditLog({
        tenantId,
        workspaceId,
        actorUserId: req.authUser!.user.id,
        actorLabel: req.authUser!.user.email,
        actorRole: req.tenantCtx!.member.role,
        action: 'backup.restore',
        resourceType: 'backup',
        resourceId: target.id,
        detail: `Restored backup ${target.id} (${target.record_counts.orders} orders)`,
        ipHash: hashIp(req.ip),
        requestId: req.requestId || '',
      });

      res.json({ ok: true, backup: target, preRestoreBackup });
    }
  );

  app.delete(
    '/api/backups/:id',
    requireAuth,
    resolveTenantContext,
    requireRole('OWNER', 'ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      const id = String(req.params.id || '');
      const deleted = await store.deleteBackup(req.tenantCtx!.tenant.id, id);
      if (!deleted) {
        res.status(404).json({ error: 'Backup not found or belongs to another organization.' });
        return;
      }
      await store.recordAuditLog({
        tenantId: req.tenantCtx!.tenant.id,
        workspaceId: req.tenantCtx!.workspace.id,
        actorUserId: req.authUser!.user.id,
        actorLabel: req.authUser!.user.email,
        actorRole: req.tenantCtx!.member.role,
        action: 'backup.delete',
        resourceType: 'backup',
        resourceId: id,
        detail: `Deleted backup ${id}`,
        ipHash: hashIp(req.ip),
        requestId: req.requestId || '',
      });
      res.json({ ok: true, deleted: true });
    }
  );

  // =========================================================================
  // 8. Risk Index, Pre-Dispatch Checkout Risk API & Customer Reviews
  // =========================================================================
  app.post(
    '/api/risk/sync-index',
    syncLimiter,
    requireAppCheckIfEnabled,
    requireAuth,
    resolveTenantContext,
    requireRole('OWNER', 'ADMIN', 'ANALYST'),
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = riskSyncSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid risk index payload.' });
        return;
      }

      const tenantId = req.tenantCtx!.tenant.id;
      const workspaceId = req.tenantCtx!.workspace.id;
      const normalized = normalizeRiskIndexPayload(parsed.data.orders);

      const quotaOk = await consumeQuotaOrReject(
        res,
        tenantId,
        'ordersIngested',
        normalized.length,
        req.tenantCtx!.entitlements.limits.maxOrdersPerMonth,
        req.requestId
      );
      if (!quotaOk) return;

      const indexedCount = await store.replaceRiskIndexOrders(tenantId, workspaceId, normalized);
      await store.recordAuditLog({
        tenantId,
        workspaceId,
        actorUserId: req.authUser!.user.id,
        actorLabel: req.authUser!.user.email,
        actorRole: req.tenantCtx!.member.role,
        action: 'risk.index.sync',
        resourceType: 'workspace',
        resourceId: workspaceId,
        detail: `Indexed ${indexedCount} order(s) for pre-dispatch checkout risk API`,
        ipHash: hashIp(req.ip),
        requestId: req.requestId || '',
      });
      res.json({ ok: true, indexedCount });
    }
  );

  app.post(
    '/api/risk/check',
    checkoutApiLimiter,
    resolveCheckoutRiskAuth,
    requireEntitlement('checkoutRiskApi'),
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = riskCheckSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid risk check payload.' });
        return;
      }

      const tenantId = req.tenantCtx?.tenant.id || req.apiKeyCtx!.tenant.id;
      const workspace = req.tenantCtx?.workspace || req.apiKeyCtx!.workspace;
      const entitlements = req.tenantCtx?.entitlements || req.apiKeyCtx!.entitlements;

      const quotaOk = await consumeQuotaOrReject(
        res,
        tenantId,
        'riskChecksExecuted',
        1,
        entitlements.limits.maxRiskChecksPerMonth,
        req.requestId
      );
      if (!quotaOk) return;

      const inlineLedger =
        parsed.data.orders && parsed.data.orders.length > 0
          ? normalizeRiskIndexPayload(parsed.data.orders)
          : null;
      const ledger =
        inlineLedger && inlineLedger.length > 0
          ? inlineLedger
          : await store.getRiskIndexOrders(tenantId, workspace.id);

      const result = evaluateCheckoutRisk(
        {
          orderId: parsed.data.orderId,
          customerId: parsed.data.customerId,
          phone: parsed.data.phone,
          address: parsed.data.address,
          pincode: parsed.data.pincode,
          paymentMode: parsed.data.paymentMode || 'COD',
          orderValue: parsed.data.orderValue || 0,
          highRiskThreshold: parsed.data.highRiskThreshold ?? workspace.highRiskThreshold,
          rtoAlertThreshold: parsed.data.rtoAlertThreshold ?? workspace.rtoAlertThreshold,
          highCodVerifyAmount: parsed.data.highCodVerifyAmount ?? workspace.highCodVerifyAmount,
        },
        ledger
      );

      await store.recordAuditLog({
        tenantId,
        workspaceId: workspace.id,
        actorUserId: req.authUser?.user.id || null,
        actorLabel: req.authUser?.user.email || `api_key:${req.apiKeyCtx?.keyId || 'key'}`,
        actorRole: req.tenantCtx?.member.role || 'API_KEY',
        action: 'risk.check',
        resourceType: 'checkout',
        resourceId: parsed.data.orderId || parsed.data.customerId || 'guest',
        detail: `${result.decision} (heuristic score ${result.score}/100)`,
        ipHash: hashIp(req.ip),
        requestId: req.requestId || '',
      });

      res.json({ ok: true, ledgerOrdersEvaluated: ledger.length, ...result });
    }
  );

  app.get('/api/reviews', requireAuth, resolveTenantContext, async (req: AuthenticatedRequest, res: Response) => {
    const reviews = await store.listWorkspaceReviews(
      req.tenantCtx!.tenant.id,
      req.tenantCtx!.workspace.id
    );
    res.json({ reviews });
  });

  app.put(
    '/api/reviews/:customerId',
    requireAuth,
    resolveTenantContext,
    requireRole('OWNER', 'ADMIN', 'ANALYST'),
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = reviewUpsertSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid review payload.' });
        return;
      }
      const customerId = String(req.params.customerId || '').trim().slice(0, 64);
      if (!customerId) {
        res.status(400).json({ error: 'Customer ID is required.' });
        return;
      }
      const saved = await store.upsertWorkspaceReview(
        req.tenantCtx!.tenant.id,
        req.tenantCtx!.workspace.id,
        {
          customerId,
          decision: parsed.data.decision,
          notes: parsed.data.notes,
          riskScoreAtReview: parsed.data.riskScoreAtReview,
          updatedAt: new Date().toISOString(),
        }
      );
      res.json({ ok: true, review: saved });
    }
  );

  // =========================================================================
  // 9. Alerts & Audit Trail (Tenant-Isolated, Masked Logs)
  // =========================================================================
  app.get(
    '/api/alerts/email/status',
    requireAuth,
    resolveTenantContext,
    async (req: AuthenticatedRequest, res: Response) => {
      const recentDeliveries = await store.listEmailDeliveries(req.tenantCtx!.tenant.id, 50);
      res.json({
        ...getEmailTransportStatus(),
        recentDeliveries,
      });
    }
  );

  app.delete(
    '/api/alerts/email/log',
    requireAuth,
    resolveTenantContext,
    requireRole('OWNER', 'ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      await store.clearEmailDeliveries(req.tenantCtx!.tenant.id);
      await store.recordAuditLog({
        tenantId: req.tenantCtx!.tenant.id,
        workspaceId: req.tenantCtx!.workspace.id,
        actorUserId: req.authUser!.user.id,
        actorLabel: req.authUser!.user.email,
        actorRole: req.tenantCtx!.member.role,
        action: 'email.log.clear',
        resourceType: 'email_log',
        resourceId: req.tenantCtx!.tenant.id,
        detail: 'Cleared organization email delivery log',
        ipHash: hashIp(req.ip),
        requestId: req.requestId || '',
      });
      res.json({ cleared: true });
    }
  );

  app.post(
    '/api/alerts/email',
    emailLimiter,
    requireAppCheckIfEnabled,
    requireAuth,
    resolveTenantContext,
    requireRole('OWNER', 'ADMIN', 'ANALYST'),
    requireEntitlement('emailAlerts'),
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = alertEmailSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid alert email payload.' });
        return;
      }

      const recipients = sanitizeEmailList(parsed.data.recipients);
      if (recipients.length === 0) {
        res.status(400).json({ error: 'Provide at least one valid recipient email address.' });
        return;
      }

      const tenantId = req.tenantCtx!.tenant.id;

      // Prevent open spam-relay abuse: restrict recipients to verified operator or tenant members/invitations.
      const [members, invitations] = await Promise.all([
        store.listTenantMembers(tenantId),
        store.listTenantInvitations(tenantId),
      ]);
      const allowedEmails = new Set<string>([
        req.authUser!.user.email.toLowerCase(),
        ...members.filter((m) => m.status === 'ACTIVE').map((m) => m.email.toLowerCase()),
        ...invitations
          .filter((i) => i.status === 'PENDING' || i.status === 'ACCEPTED')
          .map((i) => i.email.toLowerCase()),
      ]);
      const unauthorizedRecipients = recipients.filter((r) => !allowedEmails.has(r.toLowerCase()));
      if (unauthorizedRecipients.length > 0) {
        res.status(403).json({
          error:
            'Alert emails can only be sent to your verified email or active/invited team members of this organization.',
          code: 'RECIPIENT_NOT_ALLOWED',
        });
        return;
      }

      if (cfg.openAccessMode) {
        const dayAgoMs = Date.now() - 24 * 60 * 60 * 1000;
        const recentDeliveries = await store.listEmailDeliveries(tenantId, 100);
        const dailyRecipientsSent = recentDeliveries
          .filter((d) => {
            const ms = Date.parse(d.sentAt);
            return Number.isFinite(ms) && ms >= dayAgoMs;
          })
          .reduce((sum, d) => sum + Math.max(1, d.recipients.length), 0);
        if (dailyRecipientsSent + recipients.length > OPEN_ACCESS_RESOURCE_CAPS.maxEmailsPerDay) {
          res.status(429).json({
            error: `Daily alert email cap reached (${OPEN_ACCESS_RESOURCE_CAPS.maxEmailsPerDay}/day).`,
            code: 'DAILY_EMAIL_LIMIT_EXCEEDED',
            limit: OPEN_ACCESS_RESOURCE_CAPS.maxEmailsPerDay,
          });
          return;
        }
      }

      const quotaOk = await consumeQuotaOrReject(
        res,
        tenantId,
        'emailsSent',
        recipients.length,
        req.tenantCtx!.entitlements.limits.maxEmailsPerMonth,
        req.requestId
      );
      if (!quotaOk) return;

      const deliveryDraft = await dispatchAlertEmail({
        tenantId,
        recipients,
        subject: parsed.data.subject || parsed.data.title,
        title: parsed.data.title,
        message: parsed.data.message,
        severity: parsed.data.severity as EmailSeverity,
        category: parsed.data.category,
        storeName: parsed.data.storeName || req.tenantCtx!.workspace.name,
        triggeredBy: parsed.data.triggeredBy || req.authUser!.user.email,
        metricsSummary: parsed.data.metricsSummary,
      });

      const delivery = await store.recordEmailDelivery(deliveryDraft);
      await store.recordAuditLog({
        tenantId,
        workspaceId: req.tenantCtx!.workspace.id,
        actorUserId: req.authUser!.user.id,
        actorLabel: req.authUser!.user.email,
        actorRole: req.tenantCtx!.member.role,
        action: 'alert.email.dispatch',
        resourceType: 'email_delivery',
        resourceId: delivery.deliveryId,
        detail: `${delivery.delivered ? 'Delivered' : 'Logged'} to ${recipients.length} recipient(s)`,
        ipHash: hashIp(req.ip),
        requestId: req.requestId || '',
      });

      res.json({ ok: true, delivery });
    }
  );

  app.get('/api/audit', requireAuth, resolveTenantContext, async (req: AuthenticatedRequest, res: Response) => {
    const logs = await store.listAuditLogs(req.tenantCtx!.tenant.id, 200);
    res.json({ logs });
  });

  // =========================================================================
  // 10. Subscription Billing, Verification, Cancellation & Razorpay Webhooks
  // =========================================================================
  app.get(
    '/api/billing/entitlements',
    requireAuth,
    resolveTenantContext,
    async (req: AuthenticatedRequest, res: Response) => {
      const tenantId = req.tenantCtx!.tenant.id;
      const { subscription, entitlements } = await store.getSubscriptionAndEntitlements(tenantId);
      const usage = await store.getMonthlyUsage(tenantId);
      res.json({
        planId: entitlements.planId,
        limits: entitlements.limits,
        status: entitlements.status,
        daysLeft: entitlements.daysLeft,
        isGracePeriod: entitlements.isGracePeriod,
        cancelAtPeriodEnd: entitlements.cancelAtPeriodEnd,
        currentPeriodStart: entitlements.currentPeriodStart,
        currentPeriodEnd: entitlements.currentPeriodEnd,
        gracePeriodEndsAt: entitlements.gracePeriodEndsAt,
        scheduledPlanId: entitlements.scheduledPlanId,
        billingCycle: subscription.billingCycle,
        usage,
      });
    }
  );

  app.get('/api/billing/status', requireAuth, resolveTenantContext, async (req: AuthenticatedRequest, res: Response) => {
    const tenant = req.tenantCtx!.tenant;
    const tenantId = tenant.id;
    const { subscription, entitlements } = await store.getSubscriptionAndEntitlements(tenantId);
    const usage = await store.getMonthlyUsage(tenantId);
    const invoices = await store.listInvoices(tenantId);
    res.json({
      subscription,
      entitlements,
      usage,
      invoices,
      billingProfile: {
        legalName: tenant.legalName || tenant.name,
        billingEmail: tenant.billingEmail,
        billingAddress: tenant.billingAddress,
        billingStateCode: tenant.billingStateCode,
        billingStateName: tenant.billingStateName,
        gstin: tenant.gstin,
        pan: tenant.pan,
      },
      taxConfig: {
        gstRatePercent: cfg.billingTax.gstRatePercent,
        sellerStateCode: cfg.billingTax.sellerStateCode,
        sacCode: cfg.billingTax.sacCode,
        invoicePrefix: cfg.billingTax.invoicePrefix,
      },
      razorpayConfigured: !cfg.openAccessMode && isRazorpayLiveConfigured(),
      sandboxAllowed: !cfg.openAccessMode && isSandboxModeAllowed(cfg),
      openAccessMode: cfg.openAccessMode,
      billingEnabled: !cfg.openAccessMode,
    });
  });

  app.get(
    '/api/billing/profile',
    requireAuth,
    resolveTenantContext,
    async (req: AuthenticatedRequest, res: Response) => {
      const tenant = req.tenantCtx!.tenant;
      res.json({
        profile: {
          legalName: tenant.legalName || tenant.name,
          billingEmail: tenant.billingEmail,
          billingAddress: tenant.billingAddress,
          billingStateCode: tenant.billingStateCode,
          billingStateName: tenant.billingStateName,
          gstin: tenant.gstin,
          pan: tenant.pan,
        },
        states: INDIAN_STATES_LIST,
        taxConfig: {
          gstRatePercent: cfg.billingTax.gstRatePercent,
          sellerStateCode: cfg.billingTax.sellerStateCode,
          sacCode: cfg.billingTax.sacCode,
          invoicePrefix: cfg.billingTax.invoicePrefix,
        },
      });
    }
  );

  app.put(
    '/api/billing/profile',
    requireAuth,
    resolveTenantContext,
    requireRole('OWNER', 'ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = billingProfileUpdateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid billing profile.' });
        return;
      }

      const stateInfo = normalizeStateCode(parsed.data.billingStateCode);
      if (!stateInfo) {
        res.status(400).json({ error: 'Select a valid Indian GST state code.' });
        return;
      }

      const gstinCheck = validateIndianGstin(parsed.data.gstin);
      if (!gstinCheck.valid) {
        res.status(400).json({ error: gstinCheck.error || 'Invalid GSTIN format or checksum.' });
        return;
      }
      if (gstinCheck.normalized && gstinCheck.stateCode !== stateInfo.code) {
        res.status(400).json({
          error: `GSTIN state code (${gstinCheck.stateCode}) must match selected billing state (${stateInfo.code} - ${stateInfo.name}).`,
        });
        return;
      }

      const panCheck = validateIndianPan(parsed.data.pan);
      if (!panCheck.valid) {
        res.status(400).json({ error: panCheck.error || 'Invalid PAN format.' });
        return;
      }

      const updated = await store.updateTenant(req.tenantCtx!.tenant.id, {
        legalName: parsed.data.legalName,
        billingEmail: parsed.data.billingEmail.toLowerCase(),
        billingAddress: parsed.data.billingAddress,
        billingStateCode: stateInfo.code,
        billingStateName: stateInfo.name,
        gstin: gstinCheck.normalized,
        pan: panCheck.normalized,
      });

      if (!updated) {
        res.status(404).json({ error: 'Organization not found.' });
        return;
      }

      await store.recordAuditLog({
        tenantId: updated.id,
        workspaceId: req.tenantCtx!.workspace.id,
        actorUserId: req.authUser!.user.id,
        actorLabel: req.authUser!.user.email,
        actorRole: req.tenantCtx!.member.role,
        action: 'billing.profile.update',
        resourceType: 'tenant',
        resourceId: updated.id,
        detail: `Updated GST billing profile (${stateInfo.code}${gstinCheck.normalized ? ' · GSTIN provided' : ' · B2C'})`,
        ipHash: hashIp(req.ip),
        requestId: req.requestId || '',
      });

      res.json({
        ok: true,
        profile: {
          legalName: updated.legalName || updated.name,
          billingEmail: updated.billingEmail,
          billingAddress: updated.billingAddress,
          billingStateCode: updated.billingStateCode,
          billingStateName: updated.billingStateName,
          gstin: updated.gstin,
          pan: updated.pan,
        },
      });
    }
  );

  app.get(
    '/api/billing/invoices/:invoiceId/pdf',
    requireAuth,
    resolveTenantContext,
    async (req: AuthenticatedRequest, res: Response) => {
      const invoiceId = String(req.params.invoiceId || '').trim();
      if (!invoiceId) {
        res.status(400).json({ error: 'Invoice ID is required.' });
        return;
      }
      const pdfResult = await store.getInvoicePdfBuffer(req.tenantCtx!.tenant.id, invoiceId);
      if (!pdfResult) {
        res.status(404).json({ error: 'Invoice PDF not found or belongs to another organization.' });
        return;
      }
      const safeName = pdfResult.invoice.invoiceNumber.replace(/[^A-Za-z0-9_-]/g, '_');
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}.pdf"`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(pdfResult.pdfBuffer);
    }
  );

  const rejectIfBillingDisabled = (res: Response, requestId?: string): boolean => {
    if (!cfg.openAccessMode) return false;
    res.status(410).json({
      error: 'Billing and paid subscriptions are disabled; RTOIQ is running in free open-access mode.',
      code: 'BILLING_DISABLED',
      requestId,
    });
    return true;
  };

  // ---- 14-day free trial (no card, no automatic payment, nothing deleted at expiry) ----
  // Organisation identity. A storefront counts only when the merchant PROVED control of it: a Shopify/WooCommerce
  // integration whose token completed an authenticated sync (lastSyncedAt is cleared whenever host or credentials
  // change, so proof cannot be moved to another host). Courier integrations never count (shared vendor hosts).
  // A typed GSTIN cannot be proven without an external GST verification service, so it is only a soft claim.
  const collectTrialIdentity = async (tenant: TenantRecord) => {
    const gst = tenant.gstin ? validateIndianGstin(tenant.gstin) : null;
    const verifiedStoreHosts = new Set<string>();
    const workspaces = await store.listWorkspaces(tenant.id);
    for (const ws of workspaces) {
      const integrations = await store.listIntegrations(tenant.id, ws.id);
      for (const integ of integrations) {
        if (integ.provider !== 'shopify' && integ.provider !== 'woocommerce') continue;
        if (integ.status !== 'ACTIVE' || !integ.lastSyncedAt) continue;
        const host = normaliseStoreHost(integ.storeHost);
        if (host) verifiedStoreHosts.add(host);
      }
    }
    return {
      gstin: gst && gst.valid ? gst.normalized : '',
      verifiedStoreHosts: Array.from(verifiedStoreHosts),
    };
  };

  app.get('/api/billing/trial', requireAuth, resolveTenantContext, async (req: AuthenticatedRequest, res: Response) => {
    const tenant = req.tenantCtx!.tenant;
    const { subscription, entitlements } = await store.getSubscriptionAndEntitlements(tenant.id);
    const startedAt = subscription.noticesSent[TRIAL_STARTED_NOTICE_KEY] || null;
    const active = subscription.status === 'TRIALING' && entitlements.planId !== 'FREE';
    const identity = await collectTrialIdentity(tenant);
    const hasOrgIdentity = identity.verifiedStoreHosts.length > 0;
    const onFreePlan = subscription.planId === 'FREE' && !active;
    res.json({
      trialsEnabled: !cfg.openAccessMode && isTrialClaimKeyConfigured(),
      trialDays: TRIAL_DAYS,
      trialPlanId: TRIAL_PLAN_ID,
      used: Boolean(startedAt),
      active,
      startedAt,
      endsAt: startedAt ? subscription.currentPeriodEnd : null,
      daysLeft: active ? entitlements.daysLeft : 0,
      eligible: !cfg.openAccessMode && !startedAt && onFreePlan && hasOrgIdentity,
      needsOrganisationIdentity: !cfg.openAccessMode && !startedAt && onFreePlan && !hasOrgIdentity,
    });
  });

  app.post(
    '/api/billing/trial/start',
    requireAuth,
    resolveTenantContext,
    requireRole('OWNER'),
    async (req: AuthenticatedRequest, res: Response) => {
      if (cfg.openAccessMode) {
        res.status(409).json({
          error: 'Free trials are not used while RTOIQ runs in open-access mode.',
          code: 'TRIAL_NOT_APPLICABLE',
          requestId: req.requestId,
        });
        return;
      }
      const tenant = req.tenantCtx!.tenant;
      const actor = req.authUser!.user;
      const { subscription } = await store.getSubscriptionAndEntitlements(tenant.id);

      if (subscription.status === 'TRIALING') {
        res.status(409).json({ error: 'A trial is already running for this organisation.', code: 'TRIAL_ACTIVE', requestId: req.requestId });
        return;
      }
      if (subscription.noticesSent[TRIAL_STARTED_NOTICE_KEY]) {
        res.status(409).json({ error: 'This organisation has already used its free trial.', code: 'TRIAL_ALREADY_USED', requestId: req.requestId });
        return;
      }
      if (subscription.planId !== 'FREE') {
        res.status(409).json({ error: 'This organisation is already on a paid plan.', code: 'TRIAL_NOT_ELIGIBLE', requestId: req.requestId });
        return;
      }

      const identity = await collectTrialIdentity(tenant);
      if (identity.verifiedStoreHosts.length === 0) {
        res.status(422).json({
          error:
            'To start the trial, connect your Shopify or WooCommerce store and run one successful sync. This proves the store is yours and prevents repeat trials.',
          code: 'STOREFRONT_VERIFICATION_REQUIRED',
          requestId: req.requestId,
        });
        return;
      }

      let claimGroups: string[][];
      let softClaimGroups: string[][];
      try {
        claimGroups = [
          trialClaimVariants('tenant', tenant.id),
          trialClaimVariants('owner', actor.firebaseUid),
          ...identity.verifiedStoreHosts.map((h) => trialClaimVariants('store', h)),
        ];
        softClaimGroups = identity.gstin ? [trialClaimVariants('gstin', identity.gstin)] : [];
      } catch (err) {
        if (err instanceof TrialClaimKeyError) {
          logStructured('error', 'billing.trial.key_missing', { requestId: req.requestId });
          res.status(503).json({
            error: 'Free trials are temporarily unavailable. Please contact support.',
            code: 'TRIAL_UNAVAILABLE',
            requestId: req.requestId,
          });
          return;
        }
        throw err;
      }

      const window = buildTrialWindow();
      // One atomic step: identity claims + one-trial marker + TRIALING subscription commit together or not at all.
      const outcome = await store.startTrial({
        tenantId: tenant.id,
        claimGroups,
        softClaimGroups,
        planId: TRIAL_PLAN_ID,
        startIso: window.startIso,
        endIso: window.endIso,
      });
      if (outcome.status !== 'STARTED') {
        const rejection: Record<string, { code: string; error: string }> = {
          ALREADY_ACTIVE: { code: 'TRIAL_ACTIVE', error: 'A trial is already running for this organisation.' },
          ALREADY_USED: { code: 'TRIAL_ALREADY_USED', error: 'This organisation has already used its free trial.' },
          NOT_ELIGIBLE: { code: 'TRIAL_NOT_ELIGIBLE', error: 'This organisation is already on a paid plan.' },
          CLAIM_CONFLICT: {
            code: 'TRIAL_ALREADY_USED',
            error:
              'A free trial has already been used for this organisation, store or owner account. Choose a paid plan to continue.',
          },
        };
        const r = rejection[outcome.status];
        res.status(409).json({ error: r.error, code: r.code, requestId: req.requestId });
        return;
      }
      const updated = outcome.subscription;
      // The trial is already committed; a failed audit write must not turn a started trial into an error.
      try {
        await store.recordAuditLog({
          tenantId: tenant.id,
          workspaceId: null,
          actorUserId: actor.id,
          actorLabel: actor.email,
          actorRole: 'OWNER',
          action: 'billing.trial.started',
          resourceType: 'subscription',
          resourceId: updated.id,
          detail: `14-day ${TRIAL_PLAN_ID} trial started; ends ${window.endIso}`,
          ipHash: '',
          requestId: req.requestId || '',
        });
      } catch (auditErr) {
        logStructured('warn', 'billing.trial.audit_failed', {
          requestId: req.requestId,
          error: auditErr instanceof Error ? auditErr.message : String(auditErr),
        });
      }
      const { subscription: nextSub, entitlements } = await store.getSubscriptionAndEntitlements(tenant.id);
      res.status(201).json({
        ok: true,
        subscription: nextSub,
        entitlements,
        trial: { startedAt: window.startIso, endsAt: window.endIso, days: TRIAL_DAYS, planId: TRIAL_PLAN_ID },
      });
    }
  );

  app.post(
    '/api/billing/checkout',
    requireAuth,
    resolveTenantContext,
    requireRole('OWNER', 'ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      if (rejectIfBillingDisabled(res, req.requestId)) return;
      const parsed = billingCheckoutSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid checkout request.' });
        return;
      }

      try {
        const order = await createSubscriptionCheckoutOrder({
          tenantId: req.tenantCtx!.tenant.id,
          tenantName: req.tenantCtx!.tenant.name,
          billingEmail: req.tenantCtx!.tenant.billingEmail || req.authUser!.user.email,
          planId: normalizePlanId(parsed.data.planId),
          billingCycle: parsed.data.billingCycle,
          currency: parsed.data.currency,
          idempotencyKey: parsed.data.idempotencyKey,
        });
        const sandboxSignature =
          order.mode === 'sandbox' && isSandboxModeAllowed(cfg)
            ? signSandboxOrderToken(
                req.tenantCtx!.tenant.id,
                order.subscriptionId || order.orderId,
                order.planId,
                order.billingCycle
              )
            : undefined;
        res.json({
          ok: true,
          checkout: order,
          ...(sandboxSignature ? { sandboxSignature } : {}),
        });
      } catch (err) {
        res.status(503).json({
          error: err instanceof Error ? err.message : 'Unable to initiate checkout.',
        });
      }
    }
  );

  app.post(
    '/api/billing/verify',
    requireAuth,
    resolveTenantContext,
    requireRole('OWNER', 'ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      if (rejectIfBillingDisabled(res, req.requestId)) return;
      const parsed = billingVerifySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid payment verification payload.' });
        return;
      }
      if (!parsed.data.razorpaySubscriptionId && !parsed.data.razorpayOrderId) {
        res.status(400).json({ error: 'razorpaySubscriptionId or razorpayOrderId is required.' });
        return;
      }
      try {
        const result = await verifyAndActivateCheckout({
          tenantId: req.tenantCtx!.tenant.id,
          actorUserId: req.authUser!.user.id,
          actorLabel: req.authUser!.user.email,
          requestId: req.requestId,
          planId: normalizePlanId(parsed.data.planId),
          billingCycle: parsed.data.billingCycle,
          currency: parsed.data.currency,
          razorpayOrderId: parsed.data.razorpayOrderId,
          razorpaySubscriptionId: parsed.data.razorpaySubscriptionId,
          razorpayPaymentId: parsed.data.razorpayPaymentId,
          razorpaySignature: parsed.data.razorpaySignature,
        });
        const refreshed = await store.getSubscriptionAndEntitlements(req.tenantCtx!.tenant.id);
        res.json({
          ok: true,
          subscription: result.subscription,
          entitlements: refreshed.entitlements,
          invoice: result.invoice,
        });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Payment signature verification failed.';
        const status = message.includes('Cross-tenant') ? 403 : 400;
        res.status(status).json({ error: message });
      }
    }
  );

  app.post(
    '/api/billing/cancel',
    requireAuth,
    resolveTenantContext,
    requireRole('OWNER', 'ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      if (rejectIfBillingDisabled(res, req.requestId)) return;
      const parsed = billingCancelSchema.safeParse(req.body || {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid cancellation request.' });
        return;
      }
      const subscription = await cancelTenantSubscription({
        tenantId: req.tenantCtx!.tenant.id,
        immediate: parsed.data.immediate,
        actorUserId: req.authUser!.user.id,
        actorLabel: req.authUser!.user.email,
        requestId: req.requestId,
      });
      const { entitlements } = await store.getSubscriptionAndEntitlements(req.tenantCtx!.tenant.id);
      res.json({ ok: true, subscription, entitlements });
    }
  );

  app.post(
    '/api/billing/resume',
    requireAuth,
    resolveTenantContext,
    requireRole('OWNER', 'ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      if (rejectIfBillingDisabled(res, req.requestId)) return;
      try {
        const subscription = await resumeTenantSubscription({
          tenantId: req.tenantCtx!.tenant.id,
          actorUserId: req.authUser!.user.id,
          actorLabel: req.authUser!.user.email,
          requestId: req.requestId,
        });
        const { entitlements } = await store.getSubscriptionAndEntitlements(req.tenantCtx!.tenant.id);
        res.json({ ok: true, subscription, entitlements });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Unable to resume subscription.',
        });
      }
    }
  );

  app.post(
    '/api/billing/change-plan',
    requireAuth,
    resolveTenantContext,
    requireRole('OWNER', 'ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      if (rejectIfBillingDisabled(res, req.requestId)) return;
      const parsed = billingChangePlanSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid plan change payload.' });
        return;
      }
      try {
        const result = await changeTenantSubscriptionPlan({
          tenantId: req.tenantCtx!.tenant.id,
          tenantName: req.tenantCtx!.tenant.name,
          billingEmail: req.tenantCtx!.tenant.billingEmail || req.authUser!.user.email,
          targetPlanId: parsed.data.planId,
          billingCycle: parsed.data.billingCycle,
          currency: parsed.data.currency,
          actorUserId: req.authUser!.user.id,
          actorLabel: req.authUser!.user.email,
          requestId: req.requestId,
          idempotencyKey: parsed.data.idempotencyKey,
        });
        const { entitlements } = await store.getSubscriptionAndEntitlements(req.tenantCtx!.tenant.id);
        res.json({ ok: true, ...result, entitlements });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Unable to change subscription plan.',
        });
      }
    }
  );

  app.post('/api/billing/webhook', webhookLimiter, async (req: AuthenticatedRequest, res: Response) => {
    if (rejectIfBillingDisabled(res, req.requestId)) return;
    const result = await processRazorpayWebhook({
      rawBody: req.rawBody,
      signatureHeader: req.header('X-Razorpay-Signature'),
      eventIdHeader: req.header('X-Razorpay-Event-Id'),
      payload:
        req.body && typeof req.body === 'object'
          ? (req.body as Record<string, unknown>)
          : {},
    });
    res.status(result.status).json(result.body);
  });

  // =========================================================================
  // 11. Global Safe Error Handler (PII-scrubbed Sentry + Request ID)
  // =========================================================================
  app.use((err: unknown, req: AuthenticatedRequest, res: Response, _next: NextFunction) => {
    if (err instanceof Error && err.message.startsWith('CORS origin denied')) {
      res.status(403).json({ error: err.message, requestId: req.requestId });
      return;
    }
    reportServerException(err, {
      requestId: req.requestId,
      method: req.method,
      path: req.path,
      tenantId: req.tenantCtx?.tenant.id,
    });
    if (isDatabaseUnavailableError(err)) {
      res.status(503).json({
        error: 'Database service temporarily unavailable. Please try again shortly.',
        code: 'DATABASE_UNAVAILABLE',
        requestId: req.requestId,
      });
      return;
    }
    if (isFirebaseServiceUnavailableError(err)) {
      res.status(503).json({
        error: 'Authentication service temporarily unavailable. Please try again shortly.',
        code: 'FIREBASE_UNAVAILABLE',
        requestId: req.requestId,
      });
      return;
    }
    res.status(500).json({
      error: 'An unexpected server error occurred. Please retry or reference the requestId.',
      requestId: req.requestId,
    });
  });

  return app;
}
