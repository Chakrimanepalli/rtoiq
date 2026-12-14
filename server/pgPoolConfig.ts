import type { PoolConfig } from 'pg';

/**
 * True when the URL points at a transaction-mode pooler (Supabase Supavisor on
 * port 6543, or any URL flagged pgbouncer=true). Session-level settings such as
 * a startup `statement_timeout` are not supported there.
 */
export function isTransactionPoolerUrl(databaseUrl: string): boolean {
  try {
    const url = new URL(databaseUrl);
    if (url.port === '6543') return true;
    return url.searchParams.get('pgbouncer') === 'true';
  } catch {
    return false;
  }
}

function positiveInt(raw: string | undefined): number | null {
  if (!raw) return null;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * Pool settings that work both on a long-running server and on Vercel serverless
 * functions behind the Supabase transaction pooler.
 */
export function buildPgPoolConfig(
  databaseUrl: string,
  sslEnabled: boolean,
  env: NodeJS.ProcessEnv = process.env
): PoolConfig {
  const cloudflare = env.RTOIQ_RUNTIME === 'cloudflare';
  const serverless = Boolean(env.VERCEL || env.AWS_LAMBDA_FUNCTION_NAME || cloudflare);
  const pooled = isTransactionPoolerUrl(databaseUrl);
  const timeoutMs = positiveInt(env.PG_STATEMENT_TIMEOUT_MS) ?? 15_000;

  const config: PoolConfig = {
    connectionString: databaseUrl,
    ssl: sslEnabled ? { rejectUnauthorized: false } : undefined,
    // Each serverless instance keeps its own pool; keep it small so many
    // instances do not exhaust the pooler's client limit.
    max: positiveInt(env.PG_POOL_MAX) ?? (serverless ? 3 : 15),
    idleTimeoutMillis: serverless ? 10_000 : 30_000,
    connectionTimeoutMillis: 8_000,
  };

  if (cloudflare) {
    // Workers cannot reuse a socket opened during another request, so each
    // client is closed after one use instead of going back to the pool.
    config.maxUses = 1;
  }

  if (pooled) {
    // Transaction pooler: no session settings. Bound the wait on the client side.
    config.query_timeout = timeoutMs + 5_000;
  } else {
    config.statement_timeout = timeoutMs;
  }
  return config;
}
