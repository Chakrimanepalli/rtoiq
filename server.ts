import express from 'express';
import path from 'node:path';
import { createApiApp, IS_PROD, PORT } from './server/app.ts';
import { getServerConfig } from './server/env.ts';
import { runBillingMaintenance } from './server/jobs/billingMaintenance.ts';
import { runDataRetentionPurge } from './server/jobs/dataRetentionPurge.ts';
import {
  startWebhookWorkerLoop,
  stopWebhookWorkerLoop,
} from './server/jobs/webhookWorker.ts';
import { logStructured } from './server/logger.ts';
import type { RealtimeEventBus } from './server/realtime.ts';

async function startServer() {
  const app = createApiApp();
  const realtimeBus = (app.locals.realtimeBus as RealtimeEventBus | undefined) || null;
  const workerEnabled = process.env.WEBHOOK_WORKER_ENABLED !== 'false';

  if (workerEnabled) {
    startWebhookWorkerLoop(realtimeBus);
  }

  // Daily retention purge (plus billing maintenance when commercial billing is enabled)
  const maintenanceInterval = setInterval(() => {
    if (!getServerConfig().openAccessMode) {
      void runBillingMaintenance().catch((err: unknown) => {
        logStructured('warn', 'cron.billing_maintenance_error', {
          error: err instanceof Error ? err.message : String(err),
        });
      });
    }
    void runDataRetentionPurge().catch((err) => {
      logStructured('warn', 'cron.retention_purge_error', {
        error: err instanceof Error ? err.message : String(err),
      });
    });
  }, 6 * 60 * 60 * 1000);
  maintenanceInterval.unref?.();

  // Dev vs Production frontend serving
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `RTOIQ server listening on http://0.0.0.0:${PORT} (${IS_PROD ? 'prod' : 'dev'}, worker=${
        workerEnabled ? 'on' : 'off'
      })`
    );
  });

  const shutdown = async (signal: string) => {
    logStructured('info', 'server.shutdown', { signal });
    stopWebhookWorkerLoop();
    clearInterval(maintenanceInterval);
    const closeRealtime = app.locals.closeRealtime as (() => Promise<void>) | undefined;
    if (closeRealtime) {
      await closeRealtime().catch(() => undefined);
    }
    server.close(() => {
      process.exit(0);
    });
  };

  process.once('SIGTERM', () => void shutdown('SIGTERM'));
  process.once('SIGINT', () => void shutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

