import { getServerConfig } from './env.ts';
import { MemorySaasDataStore, type SaasDataStore } from './storeMemory.ts';
import { PostgresSaasDataStore } from './storePg.ts';

export class DatabaseUnavailableError extends Error {
  readonly code = 'DATABASE_UNAVAILABLE';
  readonly status = 503;

  constructor(message = 'Database service is unavailable.') {
    super(message);
    this.name = 'DatabaseUnavailableError';
  }
}

const DB_ERROR_CODES = new Set([
  'DATABASE_UNAVAILABLE',
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOTFOUND',
  'EPIPE',
  'ERR_INVALID_URL',
  '08000',
  '08001',
  '08003',
  '08004',
  '08006',
  '08007',
  '08P01',
  '28000',
  '28P01',
  '3D000',
  '53300',
  '57P01',
  '57P02',
  '57P03',
]);

export function isDatabaseUnavailableError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof DatabaseUnavailableError) return true;
  if (typeof err === 'object') {
    const code = String((err as { code?: unknown }).code || '').trim();
    if (code && DB_ERROR_CODES.has(code)) return true;
  }
  const msg = err instanceof Error ? err.message : String(err);
  return /DATABASE_URL is required|Database service is (?:not configured|unavailable)|connection terminated|timeout exceeded when trying to connect|connect ECONNREFUSED|getaddrinfo|password authentication failed|database .* does not exist|sorry, too many clients|the database system is starting up|server closed the connection unexpectedly/i.test(
    msg
  );
}

export function createUnavailableDataStoreProxy(
  reason = 'Database service is not configured or unavailable.'
): SaasDataStore {
  const unavailableTarget = {
    driver: 'postgres' as const,
    getPgPool: () => null,
    ping: async () => {
      throw new DatabaseUnavailableError(reason);
    },
  };
  return new Proxy(unavailableTarget as unknown as SaasDataStore, {
    get(target, prop, receiver) {
      if (prop in target) {
        return Reflect.get(target, prop, receiver);
      }
      if (prop === 'then') return undefined;
      return async () => {
        throw new DatabaseUnavailableError(reason);
      };
    },
  });
}

let activeStore: SaasDataStore | null = null;
let memorySingleton: MemorySaasDataStore | null = null;

export function getDataStore(): SaasDataStore {
  const cfg = getServerConfig();

  if (activeStore) {
    if (cfg.isProd && activeStore.driver !== 'postgres') {
      throw new DatabaseUnavailableError(
        'DATABASE_URL is required in production. In-memory fallback is disabled.'
      );
    }
    return activeStore;
  }

  if (cfg.databaseUrl && !cfg.isTest) {
    try {
      activeStore = new PostgresSaasDataStore(cfg.databaseUrl, cfg.databaseSsl, cfg.systemDatabaseUrl || undefined);
      return activeStore;
    } catch {
      throw new DatabaseUnavailableError('Failed to initialize PostgreSQL connection pool.');
    }
  }

  if (cfg.isProd) {
    throw new DatabaseUnavailableError(
      'DATABASE_URL is required in production. In-memory fallback is disabled.'
    );
  }

  memorySingleton = new MemorySaasDataStore();
  activeStore = memorySingleton;
  return activeStore;
}

export function resetMemoryStoreForTests(): MemorySaasDataStore {
  if (!memorySingleton) {
    memorySingleton = new MemorySaasDataStore();
  }
  memorySingleton.reset();
  activeStore = memorySingleton;
  return memorySingleton;
}
