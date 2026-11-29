import type { IncrementResponse, Store } from 'express-rate-limit';
import net from 'node:net';
import tls from 'node:tls';
import { URL } from 'node:url';
import type { Pool } from 'pg';
import { getServerConfig } from './env.ts';
import { logStructured } from './logger.ts';

export interface RateLimitBucketDriver {
  readonly driverName: 'redis' | 'postgres' | 'memory';
  increment(key: string, windowMs: number): Promise<IncrementResponse>;
  decrement(key: string): Promise<void>;
  resetKey(key: string): Promise<void>;
}

/**
 * Shared in-process rate-limit driver (used for local dev & multi-instance Vitest simulations).
 */
export class MemoryRateLimitDriver implements RateLimitBucketDriver {
  readonly driverName = 'memory' as const;
  private readonly buckets = new Map<string, { hits: number; resetAtMs: number }>();

  async increment(key: string, windowMs: number): Promise<IncrementResponse> {
    const now = Date.now();
    const existing = this.buckets.get(key);
    if (!existing || existing.resetAtMs <= now) {
      const next = { hits: 1, resetAtMs: now + Math.max(1000, windowMs) };
      this.buckets.set(key, next);
      return { totalHits: next.hits, resetTime: new Date(next.resetAtMs) };
    }
    existing.hits += 1;
    return { totalHits: existing.hits, resetTime: new Date(existing.resetAtMs) };
  }

  async decrement(key: string): Promise<void> {
    const existing = this.buckets.get(key);
    if (existing && existing.hits > 0) {
      existing.hits -= 1;
    }
  }

  async resetKey(key: string): Promise<void> {
    this.buckets.delete(key);
  }
}

/**
 * PostgreSQL-backed cross-instance atomic rate-limit driver.
 */
export class PostgresRateLimitDriver implements RateLimitBucketDriver {
  readonly driverName = 'postgres' as const;
  private readonly pool: Pool;

  constructor(pool: Pool) {
    this.pool = pool;
  }

  async increment(key: string, windowMs: number): Promise<IncrementResponse> {
    const { rows } = await this.pool.query(
      'SELECT hits, reset_epoch_ms FROM public.consume_rate_limit_bucket($1, $2)',
      [key, Math.max(1000, windowMs)]
    );
    const row = rows[0] as { hits?: number; reset_epoch_ms?: string | number } | undefined;
    const totalHits = Number(row?.hits ?? 1);
    const resetMs = Number(row?.reset_epoch_ms ?? Date.now() + windowMs);
    return {
      totalHits,
      resetTime: new Date(resetMs),
    };
  }

  async decrement(key: string): Promise<void> {
    await this.pool.query(
      'UPDATE public.rate_limit_buckets SET hits = GREATEST(0, hits - 1) WHERE bucket_key = $1',
      [key]
    );
  }

  async resetKey(key: string): Promise<void> {
    await this.pool.query('DELETE FROM public.rate_limit_buckets WHERE bucket_key = $1', [key]);
  }
}

/**
 * Lightweight zero-dependency RESP2 Redis driver supporting redis:// and rediss://.
 * Falls back safely to the fallback driver if Redis is temporarily unreachable.
 */
export class RedisRateLimitDriver implements RateLimitBucketDriver {
  readonly driverName = 'redis' as const;
  private readonly parsedUrl: URL;
  private readonly fallback: RateLimitBucketDriver;

  constructor(redisUrl: string, fallback: RateLimitBucketDriver) {
    this.parsedUrl = new URL(redisUrl);
    this.fallback = fallback;
  }

  private encodeRespCommand(args: string[]): string {
    let out = `*${args.length}\r\n`;
    for (const arg of args) {
      const buf = Buffer.from(arg, 'utf8');
      out += `$${buf.length}\r\n${arg}\r\n`;
    }
    return out;
  }

  private async runPipeline(commands: string[][]): Promise<Array<string | number | null>> {
    const host = this.parsedUrl.hostname || '127.0.0.1';
    const port = Number(this.parsedUrl.port || (this.parsedUrl.protocol === 'rediss:' ? 6380 : 6379));
    const password = decodeURIComponent(this.parsedUrl.password || '');
    const username = decodeURIComponent(this.parsedUrl.username || '');
    const dbIndex = this.parsedUrl.pathname && this.parsedUrl.pathname !== '/'
      ? Number(this.parsedUrl.pathname.slice(1))
      : 0;

    const allCmds: string[][] = [];
    if (password) {
      allCmds.push(username ? ['AUTH', username, password] : ['AUTH', password]);
    }
    if (Number.isInteger(dbIndex) && dbIndex > 0) {
      allCmds.push(['SELECT', String(dbIndex)]);
    }
    const authOffset = allCmds.length;
    allCmds.push(...commands);

    return new Promise((resolve, reject) => {
      const isTls = this.parsedUrl.protocol === 'rediss:';
      const socket = isTls
        ? tls.connect({ host, port, servername: host })
        : net.connect({ host, port });

      socket.setTimeout(1200);
      let buffer = '';
      const results: Array<string | number | null> = [];

      const onError = (err: Error) => {
        socket.destroy();
        reject(err);
      };

      socket.once('error', onError);
      socket.once('timeout', () => onError(new Error('Redis command timeout')));
      socket.once('connect', () => {
        socket.write(allCmds.map((c) => this.encodeRespCommand(c)).join(''));
      });

      socket.on('data', (chunk: Buffer) => {
        buffer += chunk.toString('utf8');
        while (results.length < allCmds.length) {
          const lineEnd = buffer.indexOf('\r\n');
          if (lineEnd === -1) break;
          const prefix = buffer[0];
          const line = buffer.slice(1, lineEnd);
          if (prefix === '+' || prefix === '-' || prefix === ':') {
            if (prefix === '-') {
              socket.destroy();
              reject(new Error(line));
              return;
            }
            results.push(prefix === ':' ? Number(line) : line);
            buffer = buffer.slice(lineEnd + 2);
          } else if (prefix === '$') {
            const len = Number(line);
            if (len === -1) {
              results.push(null);
              buffer = buffer.slice(lineEnd + 2);
            } else {
              const totalNeeded = lineEnd + 2 + len + 2;
              if (buffer.length < totalNeeded) break;
              results.push(buffer.slice(lineEnd + 2, lineEnd + 2 + len));
              buffer = buffer.slice(totalNeeded);
            }
          } else {
            socket.destroy();
            reject(new Error(`Unsupported Redis response prefix: ${prefix}`));
            return;
          }
        }
        if (results.length >= allCmds.length) {
          socket.end();
          resolve(results.slice(authOffset));
        }
      });
    });
  }

  async increment(key: string, windowMs: number): Promise<IncrementResponse> {
    try {
      const safeKey = `rl:${key}`;
      const [hitsRaw, ttlRaw] = await this.runPipeline([
        ['INCR', safeKey],
        ['PTTL', safeKey],
      ]);
      const totalHits = Number(hitsRaw ?? 1);
      let pttl = Number(ttlRaw ?? -1);
      if (pttl < 0 || totalHits === 1) {
        pttl = Math.max(1000, windowMs);
        await this.runPipeline([['PEXPIRE', safeKey, String(pttl)]]);
      }
      return {
        totalHits,
        resetTime: new Date(Date.now() + pttl),
      };
    } catch (err) {
      logStructured('warn', 'ratelimit.redis_fallback', {
        error: err instanceof Error ? err.message : String(err),
      });
      return this.fallback.increment(key, windowMs);
    }
  }

  async decrement(key: string): Promise<void> {
    try {
      await this.runPipeline([['DECR', `rl:${key}`]]);
    } catch {
      await this.fallback.decrement(key);
    }
  }

  async resetKey(key: string): Promise<void> {
    try {
      await this.runPipeline([['DEL', `rl:${key}`]]);
    } catch {
      await this.fallback.resetKey(key);
    }
  }
}

export function createExpressRateLimitStore(
  driver: RateLimitBucketDriver,
  prefix: string,
  windowMs: number
): Store {
  return {
    localKeys: false,
    prefix,
    async increment(key: string): Promise<IncrementResponse> {
      return driver.increment(`${prefix}:${key}`, windowMs);
    },
    async decrement(key: string): Promise<void> {
      return driver.decrement(`${prefix}:${key}`);
    },
    async resetKey(key: string): Promise<void> {
      return driver.resetKey(`${prefix}:${key}`);
    },
  };
}

let customSharedDriverForTest: RateLimitBucketDriver | null = null;

export function setRateLimitDriverForTest(driver: RateLimitBucketDriver | null): void {
  customSharedDriverForTest = driver;
}

export function resolveRateLimitDriver(pgPool?: Pool | null): RateLimitBucketDriver {
  if (customSharedDriverForTest) return customSharedDriverForTest;

  const cfg = getServerConfig();
  const redisUrl = String(process.env.REDIS_URL || '').trim();
  if (cfg.isProd && !pgPool && !redisUrl) {
    throw new Error(
      'Shared rate limiter (Postgres pool via DATABASE_URL or REDIS_URL) is required in production.'
    );
  }

  const memFallback = new MemoryRateLimitDriver();
  const baseDriver: RateLimitBucketDriver = pgPool
    ? new PostgresRateLimitDriver(pgPool)
    : memFallback;

  if (redisUrl) {
    return new RedisRateLimitDriver(redisUrl, baseDriver);
  }
  return baseDriver;
}
