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

export class TrialClaimKeyError extends Error {
  readonly code = 'TRIAL_CLAIM_KEY_MISSING';
  constructor(message: string) {
    super(message);
    this.name = 'TrialClaimKeyError';
  }
}

export const TRIAL_CLAIM_KEY_MIN_LENGTH = 32;

export type TrialClaimKind = 'tenant' | 'owner' | 'gstin' | 'store';

/**
 * Keys used to pseudonymise trial claims (see docs/TRIAL_LIFECYCLE.md, "Key rotation").
 *  - current:  TRIAL_CLAIM_HMAC_KEY (required, no fallback). New claims are written with it.
 *  - previous: TRIAL_CLAIM_HMAC_KEY_PREVIOUS (comma separated, optional). Lookup only.
 *  - legacy:   ENCRYPTION_KEY (and ENCRYPTION_KEY_PREVIOUS), lookup only. Claims written before the dedicated key existed
 *              used it; keeping it as a lookup key means those claims still block repeat trials.
 * Nothing here ever has a hardcoded default.
 */
export function getTrialClaimKeyring(env: NodeJS.ProcessEnv = process.env): {
  current: string;
  lookupOnly: string[];
} {
  const current = String(env.TRIAL_CLAIM_HMAC_KEY || '').trim();
  if (current.length < TRIAL_CLAIM_KEY_MIN_LENGTH) {
    throw new TrialClaimKeyError(
      `TRIAL_CLAIM_HMAC_KEY must be set to a random secret of at least ${TRIAL_CLAIM_KEY_MIN_LENGTH} characters.`
    );
  }
  const lookupOnly = [
    ...String(env.TRIAL_CLAIM_HMAC_KEY_PREVIOUS || '')
      .split(',')
      .map((k) => k.trim())
      .filter((k) => k.length >= TRIAL_CLAIM_KEY_MIN_LENGTH),
    String(env.ENCRYPTION_KEY || '').trim(),
    String(env.ENCRYPTION_KEY_PREVIOUS || '').trim(),
  ].filter((k, i, all) => k && k !== current && all.indexOf(k) === i);
  return { current, lookupOnly };
}

export function isTrialClaimKeyConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  try {
    getTrialClaimKeyring(env);
    return true;
  } catch {
    return false;
  }
}

function hmacClaim(key: string, kind: TrialClaimKind, value: string): string {
  return createHmac('sha256', key).update(`${kind}:${String(value).trim().toLowerCase()}`).digest('hex');
}

/**
 * Pseudonymised, one-way claim keys for the abuse-prevention table.
 * Raw GSTIN / store host / account id are never stored there.
 * Returns [hash under the current key, ...hashes under lookup-only keys]: store the first,
 * treat a match on any of them as "already claimed".
 */
export function trialClaimVariants(kind: TrialClaimKind, value: string, env: NodeJS.ProcessEnv = process.env): string[] {
  const { current, lookupOnly } = getTrialClaimKeyring(env);
  return [current, ...lookupOnly].map((k) => hmacClaim(k, kind, value));
}

/** Hash under the current key only. */
export function hashTrialClaimKey(kind: TrialClaimKind, value: string, env: NodeJS.ProcessEnv = process.env): string {
  return trialClaimVariants(kind, value, env)[0];
}

export function normaliseStoreHost(raw: string): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/^www\./, '');
}

/** Everything a store needs to start a trial atomically (claims + marker + subscription in one unit). */
export interface TrialStartInput {
  tenantId: string;
  /**
   * Hard claims: one group per proven identity (tenant, owner account, verified storefront host).
   * First entry of each group is stored; every entry is checked, and a match held by another tenant rejects the start.
   */
  claimGroups: string[][];
  /**
   * Soft claims: identifiers that cannot be proven (a typed GSTIN). Recorded when free, never block a start,
   * so nobody can lock another organisation out of its trial by typing its (public) GSTIN.
   */
  softClaimGroups?: string[][];
  planId: SaasPlanId;
  startIso: string;
  endIso: string;
}

export type TrialStartRejection = 'ALREADY_ACTIVE' | 'ALREADY_USED' | 'NOT_ELIGIBLE' | 'CLAIM_CONFLICT';

export class TrialStartRejected extends Error {
  reason: TrialStartRejection;
  constructor(reason: TrialStartRejection) {
    super(`Trial start rejected: ${reason}`);
    this.name = 'TrialStartRejected';
    this.reason = reason;
  }
}

export type TrialStartOutcome<TSub> =
  | { status: 'STARTED'; subscription: TSub }
  | { status: TrialStartRejection };
