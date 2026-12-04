import { createHmac } from 'node:crypto';
import type { SaasPlanId } from './plansCatalog.ts';

/** Business rules for the free trial (see docs/TRIAL_LIFECYCLE.md). */
export const TRIAL_DAYS = 14;
export const TRIAL_PLAN_ID: SaasPlanId = 'PRO';
/** Marker stored in subscriptions.notices_sent; its value is the trial start (ISO, UTC). */
export const TRIAL_STARTED_NOTICE_KEY = 'trial_started';
export const TRIAL_ENDED_NOTICE_KEY = 'trial_ended';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Day N begins N-1 days after the start. The trial ends 14 days after the start
 * (the start of day 15), when the workspace moves to Free.
 */
export const TRIAL_REMINDERS = [
  { day: 7, key: 'trial_reminder_d7', offsetMs: 6 * DAY_MS },
  { day: 12, key: 'trial_reminder_d12', offsetMs: 11 * DAY_MS },
  { day: 14, key: 'trial_reminder_d14', offsetMs: 13 * DAY_MS },
] as const;

export type TrialReminder = (typeof TRIAL_REMINDERS)[number];

export function buildTrialWindow(nowMs: number = Date.now()): { startIso: string; endIso: string } {
  return {
    startIso: new Date(nowMs).toISOString(),
    endIso: new Date(nowMs + TRIAL_DAYS * DAY_MS).toISOString(),
  };
}

/** Reminders whose time has arrived while the trial is still running, oldest first. */
export function dueTrialReminders(
  sub: { currentPeriodStart: string; currentPeriodEnd: string },
  nowMs: number = Date.now()
): TrialReminder[] {
  const startMs = Date.parse(sub.currentPeriodStart);
  const endMs = Date.parse(sub.currentPeriodEnd);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || nowMs >= endMs) return [];
  return TRIAL_REMINDERS.filter((r) => nowMs >= startMs + r.offsetMs);
}

/** True when a non-trial row still shows the trial that just ended (used to send the "ended" email once). */
export function isEndedTrialRow(sub: {
  status: string;
  planId: string;
  currentPeriodEnd: string;
  noticesSent: Record<string, string>;
}): boolean {
  if (sub.status !== 'EXPIRED' || sub.planId !== 'FREE') return false;
  const startedMs = Date.parse(sub.noticesSent?.[TRIAL_STARTED_NOTICE_KEY] || '');
  const endMs = Date.parse(sub.currentPeriodEnd);
  if (!Number.isFinite(startedMs) || !Number.isFinite(endMs)) return false;
  return Math.abs(endMs - (startedMs + TRIAL_DAYS * DAY_MS)) < 5 * 60 * 1000;
}

/**
 * Pseudonymised, one-way key for the abuse-prevention table.
 * Raw GSTIN / store host / account id are never stored there.
 */
export function hashTrialClaimKey(kind: 'tenant' | 'owner' | 'gstin' | 'store', value: string): string {
  const pepper = process.env.ENCRYPTION_KEY || 'rtoiq-trial-claims';
  return createHmac('sha256', pepper).update(`${kind}:${String(value).trim().toLowerCase()}`).digest('hex');
}

export function normaliseStoreHost(raw: string): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/^www\./, '');
}
