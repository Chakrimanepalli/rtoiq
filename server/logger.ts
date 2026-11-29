import crypto from 'node:crypto';
import * as Sentry from '@sentry/node';
import { getServerConfig } from './env.ts';
import { maskEmail } from './crypto.ts';

let sentryInitialized = false;

const SENSITIVE_KEY_RE =
  /(password|secret|token|authorization|apikey|api_key|privatekey|private_key|signature|phone|address|mobile|razorpay_signature|credentials|ciphertext|encrypted|payloadencrypted|cookie|appcheck|app_check|customername|customer_name|buyer|shippingaddress|shipping_address)/i;

export function scrubPiiAndSecrets(input: unknown, depth = 0): unknown {
  if (depth > 5 || input === null || input === undefined) return input;
  if (typeof input === 'string') {
    if (/^AIza[0-9A-Za-z_-]{20,}$/.test(input.trim())) {
      return '[REDACTED_API_KEY]';
    }
    if (/^rzp_(?:live|test)_[A-Za-z0-9]+$/.test(input.trim())) {
      return '[REDACTED_RAZORPAY_KEY]';
    }
    if (/^(?:rtoiq_live_|shpat_)[A-Za-z0-9_-]{12,}$/.test(input.trim())) {
      return '[REDACTED_SECRET_TOKEN]';
    }
    if (/^v[12]:[A-Za-z0-9_-]+:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+/.test(input.trim())) {
      return '[REDACTED_CIPHERTEXT]';
    }

    let out = input;
    out = out.replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]');
    out = out.replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_API_KEY]');
    out = out.replace(/rzp_(?:live|test)_[A-Za-z0-9]+/g, '[REDACTED_RAZORPAY_KEY]');
    out = out.replace(/rtoiq_live_[A-Za-z0-9_-]{8,}/g, '[REDACTED_TENANT_KEY]');
    out = out.replace(/shpat_[A-Za-z0-9_-]{8,}/g, '[REDACTED_SHOPIFY_TOKEN]');
    out = out.replace(
      /\bv[12]:[A-Za-z0-9_-]+:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+\b/g,
      '[REDACTED_CIPHERTEXT]'
    );
    out = out.replace(
      /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
      (matched) => maskEmail(matched)
    );
    out = out.replace(/(?:\+?91[\s-]?)?[6-9]\d{9}\b/g, '[REDACTED_PHONE]');
    return out;
  }
  if (Array.isArray(input)) {
    return input.slice(0, 25).map((item) => scrubPiiAndSecrets(item, depth + 1));
  }
  if (typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(input as Record<string, unknown>)) {
      if (SENSITIVE_KEY_RE.test(key)) {
        out[key] = '[REDACTED]';
      } else if (key.toLowerCase().includes('email') && typeof val === 'string') {
        out[key] = maskEmail(val);
      } else {
        out[key] = scrubPiiAndSecrets(val, depth + 1);
      }
    }
    return out;
  }
  return input;
}

export function initMonitoring(): void {
  if (sentryInitialized) return;
  const cfg = getServerConfig();
  if (!cfg.sentryDsn) return;

  try {
    Sentry.init({
      dsn: cfg.sentryDsn,
      environment: cfg.appEnv,
      tracesSampleRate: cfg.isProd ? 0.1 : 0,
      beforeSend(event) {
        if (event.request?.headers) {
          delete event.request.headers.authorization;
          delete event.request.headers['x-api-key'];
          delete event.request.headers['x-tenant-api-key'];
          delete event.request.headers.cookie;
        }
        if (event.user) {
          event.user = { id: event.user.id };
        }
        return event;
      },
    });
    sentryInitialized = true;
  } catch (err) {
    logStructured('warn', 'monitoring.init_failed', {
      reason: err instanceof Error ? err.message : 'Sentry initialization failed',
    });
  }
}

export type LogLevel = 'info' | 'warn' | 'error';

export function logStructured(
  level: LogLevel,
  event: string,
  meta: Record<string, unknown> = {}
): void {
  if (process.env.NODE_ENV === 'test' && level === 'info') {
    return;
  }
  const payload = {
    ts: new Date().toISOString(),
    level,
    event,
    ...(scrubPiiAndSecrets(meta) as Record<string, unknown>),
  };
  const line = JSON.stringify(payload);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
}

export function reportServerException(
  err: unknown,
  context: Record<string, unknown> = {}
): void {
  const safeCtx = scrubPiiAndSecrets(context) as Record<string, unknown>;
  logStructured('error', 'server.exception', {
    message: err instanceof Error ? err.message : String(err),
    ...safeCtx,
  });
  if (sentryInitialized) {
    Sentry.captureException(err, { extra: safeCtx });
  }
}

export function generateRequestId(): string {
  return `req_${crypto.randomBytes(8).toString('hex')}`;
}
