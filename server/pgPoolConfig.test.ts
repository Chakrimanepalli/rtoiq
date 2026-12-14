import { describe, expect, it } from 'vitest';
import { buildPgPoolConfig, isTransactionPoolerUrl } from './pgPoolConfig.ts';

const POOLER = 'postgresql://postgres.ref:pw@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres';
const DIRECT = 'postgresql://postgres:pw@db.ref.supabase.co:5432/postgres';

describe('isTransactionPoolerUrl', () => {
  it('detects Supabase transaction pooler (6543) and pgbouncer flag', () => {
    expect(isTransactionPoolerUrl(POOLER)).toBe(true);
    expect(isTransactionPoolerUrl(`${DIRECT}?pgbouncer=true`)).toBe(true);
    expect(isTransactionPoolerUrl(DIRECT)).toBe(false);
    expect(isTransactionPoolerUrl('not a url')).toBe(false);
  });
});

describe('buildPgPoolConfig', () => {
  it('omits session statement_timeout behind the transaction pooler', () => {
    const cfg = buildPgPoolConfig(POOLER, true, { VERCEL: '1' });
    expect(cfg.statement_timeout).toBeUndefined();
    expect(cfg.query_timeout).toBe(20_000);
    expect(cfg.max).toBe(3);
    expect(cfg.ssl).toEqual({ rejectUnauthorized: false });
  });

  it('keeps statement_timeout and a larger pool on a long-running server', () => {
    const cfg = buildPgPoolConfig(DIRECT, false, {});
    expect(cfg.statement_timeout).toBe(15_000);
    expect(cfg.query_timeout).toBeUndefined();
    expect(cfg.max).toBe(15);
    expect(cfg.ssl).toBeUndefined();
  });

  it('honours valid PG_POOL_MAX / PG_STATEMENT_TIMEOUT_MS and ignores bad values', () => {
    expect(buildPgPoolConfig(DIRECT, false, { PG_POOL_MAX: '5', PG_STATEMENT_TIMEOUT_MS: '9000' })).toMatchObject({
      max: 5,
      statement_timeout: 9000,
    });
    expect(buildPgPoolConfig(DIRECT, false, { PG_POOL_MAX: '-2', PG_STATEMENT_TIMEOUT_MS: 'abc' })).toMatchObject({
      max: 15,
      statement_timeout: 15_000,
    });
  });
  it('closes each client after one use on Cloudflare Workers', () => {
    const cfg = buildPgPoolConfig('postgresql://u:p@db.example.com:5432/postgres', true, {
      RTOIQ_RUNTIME: 'cloudflare',
    } as NodeJS.ProcessEnv);
    expect(cfg.maxUses).toBe(1);
    expect(cfg.max).toBe(3);
  });
});
