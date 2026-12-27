/**
 * Cloudflare Workers entry for RTOIQ.
 *
 * Static files (dist/) are served by Workers Static Assets (see wrangler.jsonc).
 * Requests for /api/* and /.well-known/* reach this Worker, which runs the same
 * Express app that Vercel runs from api/index.ts, through Cloudflare's Node.js
 * HTTP server support (cloudflare:node).
 *
 * One Cron Trigger (every 5 minutes) replaces Vercel Cron and the old GitHub
 * Actions webhook job: each run calls /api/cron/webhook-worker, plus the daily
 * jobs at their time (worker/cronSchedule.ts), with the CRON_SECRET bearer
 * token, so the auth and logging path is the same as on Vercel.
 */
import { httpServerHandler } from 'cloudflare:node';
import { createApiApp } from '../server/app.ts';
import { cronRoutesFor } from './cronSchedule.ts';

const PORT = 8787;

// Workers forbid random values and timers at global scope, so the Express app
// is created on the first request instead of at import time.
let started = false;
function ensureStarted() {
  if (started) return;
  createApiApp().listen(PORT);
  started = true;
}

const server = httpServerHandler({ port: PORT });
const handler = {
  fetch(request: Request, env: unknown, ctx: unknown) {
    ensureStarted();
    return server.fetch(request, env, ctx);
  },
};

export default {
  fetch: handler.fetch,
  async scheduled(
    controller: { cron: string; scheduledTime: number },
    _env: unknown,
    ctx: { waitUntil(p: Promise<unknown>): void }
  ) {
    for (const route of cronRoutesFor(controller.cron, controller.scheduledTime)) {
      const req = new Request(`https://worker.internal${route}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${process.env.CRON_SECRET || ''}` },
      });
      ctx.waitUntil(
        handler.fetch(req, _env, ctx).then(async (res: Response) => {
          if (!res.ok) console.warn(`cron ${route} returned ${res.status}`);
        })
      );
    }
  },
};
