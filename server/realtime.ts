import { EventEmitter } from 'node:events';
import { Client, type Pool } from 'pg';
import { logStructured } from './logger.ts';
import type { StoredWebhookEvent } from './types.ts';

export interface TenantRealtimeMessage {
  tenantId: string;
  event: StoredWebhookEvent;
}

export type TenantRealtimeListener = (msg: TenantRealtimeMessage) => void;

export interface RealtimeEventBus {
  readonly driver: 'postgres_listen' | 'memory';
  publishTenantEvent(tenantId: string, event: StoredWebhookEvent): Promise<void>;
  subscribe(listener: TenantRealtimeListener): () => void;
  close(): Promise<void>;
}

const PG_NOTIFY_CHANNEL = 'rtoiq_tenant_events';

/**
 * Shared in-process pub/sub bus (supports multi-instance Express app fan-out tests and single-node mode).
 */
export function createMemoryRealtimeBus(): RealtimeEventBus {
  const emitter = new EventEmitter();
  emitter.setMaxListeners(100);
  return {
    driver: 'memory',
    async publishTenantEvent(tenantId: string, event: StoredWebhookEvent) {
      emitter.emit('tenant_event', { tenantId, event } satisfies TenantRealtimeMessage);
    },
    subscribe(listener: TenantRealtimeListener) {
      emitter.on('tenant_event', listener);
      return () => {
        emitter.off('tenant_event', listener);
      };
    },
    async close() {
      emitter.removeAllListeners();
    },
  };
}

/**
 * Cross-instance PostgreSQL LISTEN/NOTIFY fan-out bus.
 * Every container instance holds one dedicated LISTEN connection and publishes via pg_notify.
 */
export function createPostgresRealtimeBus(
  pool: Pool,
  databaseUrl: string,
  ssl: boolean
): RealtimeEventBus {
  const emitter = new EventEmitter();
  emitter.setMaxListeners(200);
  let listenClient: Client | null = null;
  let closed = false;
  let reconnectTimer: NodeJS.Timeout | null = null;

  const connectListener = async () => {
    if (closed) return;
    try {
      const client = new Client({
        connectionString: databaseUrl,
        ssl: ssl ? { rejectUnauthorized: false } : undefined,
      });
      client.on('notification', (msg) => {
        if (msg.channel !== PG_NOTIFY_CHANNEL || !msg.payload) return;
        try {
          const parsed = JSON.parse(msg.payload) as TenantRealtimeMessage;
          if (parsed?.tenantId && parsed?.event) {
            emitter.emit('tenant_event', parsed);
          }
        } catch {
          // Ignore malformed notification payload
        }
      });
      client.on('error', (err) => {
        logStructured('warn', 'realtime.pg_listen_error', {
          error: err.message,
        });
        try {
          void client.end();
        } catch {
          // ignore
        }
        listenClient = null;
        if (!closed && !reconnectTimer) {
          reconnectTimer = setTimeout(() => {
            reconnectTimer = null;
            void connectListener();
          }, 2000);
        }
      });
      await client.connect();
      await client.query(`LISTEN ${PG_NOTIFY_CHANNEL}`);
      listenClient = client;
    } catch (err) {
      logStructured('warn', 'realtime.pg_connect_failed', {
        error: err instanceof Error ? err.message : String(err),
      });
      if (!closed && !reconnectTimer) {
        reconnectTimer = setTimeout(() => {
          reconnectTimer = null;
          void connectListener();
        }, 3000);
      }
    }
  };

  void connectListener();

  return {
    driver: 'postgres_listen',
    async publishTenantEvent(tenantId: string, event: StoredWebhookEvent) {
      const payload = JSON.stringify({ tenantId, event } satisfies TenantRealtimeMessage);
      try {
        await pool.query('SELECT pg_notify($1, $2)', [PG_NOTIFY_CHANNEL, payload]);
      } catch (err) {
        logStructured('warn', 'realtime.pg_notify_failed', {
          error: err instanceof Error ? err.message : String(err),
        });
        // Local fallback emit so the originating instance still receives its event
        emitter.emit('tenant_event', { tenantId, event } satisfies TenantRealtimeMessage);
      }
    },
    subscribe(listener: TenantRealtimeListener) {
      emitter.on('tenant_event', listener);
      return () => {
        emitter.off('tenant_event', listener);
      };
    },
    async close() {
      closed = true;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (listenClient) {
        await listenClient.end().catch(() => undefined);
        listenClient = null;
      }
      emitter.removeAllListeners();
    },
  };
}
