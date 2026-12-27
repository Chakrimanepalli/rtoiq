import { describe, expect, it } from 'vitest';
import { cronRoutesFor, WEBHOOK_WORKER_CRON } from './cronSchedule.ts';

const at = (iso: string) => Date.parse(iso);

describe('Cloudflare cron schedule', () => {
  it('drains the webhook queue on every 5-minute run', () => {
    expect(cronRoutesFor(WEBHOOK_WORKER_CRON, at('2026-12-27T14:55:00Z'))).toEqual([
      '/api/cron/webhook-worker',
    ]);
  });

  it('adds the daily jobs at 02:00 and 02:30 UTC only', () => {
    expect(cronRoutesFor(WEBHOOK_WORKER_CRON, at('2026-12-27T02:00:00Z'))).toEqual([
      '/api/cron/webhook-worker',
      '/api/cron/retention-purge',
    ]);
    expect(cronRoutesFor(WEBHOOK_WORKER_CRON, at('2026-12-27T02:30:00Z'))).toEqual([
      '/api/cron/webhook-worker',
      '/api/cron/billing-maintenance',
    ]);
    expect(cronRoutesFor(WEBHOOK_WORKER_CRON, at('2026-12-27T02:05:00Z'))).toHaveLength(1);
  });

  it('ignores unknown schedules', () => {
    expect(cronRoutesFor('0 2 * * *', at('2026-12-27T02:00:00Z'))).toEqual([]);
  });

  it('matches the trigger in wrangler.jsonc', async () => {
    const { readFileSync } = await import('node:fs');
    const text = readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8');
    const crons = JSON.parse(text.match(/"crons":\s*(\[[^\]]*\])/)![1]);
    expect(crons).toEqual([WEBHOOK_WORKER_CRON]);
  });
});
