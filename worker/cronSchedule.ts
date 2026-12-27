/**
 * Which /api/cron/* routes a Cloudflare Cron Trigger run should call.
 *
 * One trigger fires every 5 minutes (see wrangler.jsonc). Every run drains the
 * store-webhook queue (Shopify, WooCommerce, Shiprocket, Delhivery). The two
 * daily jobs run on the run that lands at their time (UTC), so the Worker needs
 * one Cron Trigger instead of three.
 */
export const WEBHOOK_WORKER_CRON = '*/5 * * * *';

const DAILY_ROUTES: Array<{ hour: number; minute: number; route: string }> = [
  { hour: 2, minute: 0, route: '/api/cron/retention-purge' },
  { hour: 2, minute: 30, route: '/api/cron/billing-maintenance' },
];

export function cronRoutesFor(cron: string, scheduledTime: number): string[] {
  if (cron !== WEBHOOK_WORKER_CRON) return [];
  const at = new Date(scheduledTime);
  const routes = ['/api/cron/webhook-worker'];
  for (const job of DAILY_ROUTES) {
    if (at.getUTCHours() === job.hour && at.getUTCMinutes() === job.minute) routes.push(job.route);
  }
  return routes;
}
