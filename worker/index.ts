/**
 * Cloudflare Workers entry for RTOIQ.
 *
 * Static files (dist/) are served by Workers Static Assets (see wrangler.jsonc).
 * Requests for /api/* and /.well-known/* reach this Worker, which runs the same
 * Express app that Vercel runs from api/index.ts, through Cloudflare's Node.js
 * HTTP server support (cloudflare:node).
 *
 * Cron Triggers replace Vercel Cron: each schedule calls the matching
 * /api/cron/* route with the CRON_SECRET bearer token, so the auth and logging
 * path is the same as on Vercel.
 */
import { httpServerHandler } from 'cloudflare:node';
import { createApiApp } from '../server/app.ts';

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

const CRON_ROUTES: Record<string, string> = {
  '0 2 * * *': '/api/cron/retention-purge',
  '30 2 * * *': '/api/cron/billing-maintenance',
};

export default {
  fetch: handler.fetch,
  async scheduled(controller: { cron: string }, _env: unknown, ctx: { waitUntil(p: Promise<unknown>): void }) {
    const route = CRON_ROUTES[controller.cron];
    if (!route) return;
    const req = new Request(`https://worker.internal${route}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${process.env.CRON_SECRET || ''}` },
    });
    ctx.waitUntil(
      handler.fetch(req, _env, ctx).then(async (res: Response) => {
        if (!res.ok) console.warn(`cron ${route} returned ${res.status}`);
      })
    );
  },
};
