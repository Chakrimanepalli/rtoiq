// Retention for the two PII-free trial tables that deliberately outlive an organisation:
//  - trial_claims: HMAC-hashed anti-abuse keys (pseudonymous personal data under DPDP, hence not kept forever)
//  - trial_events: opaque tenant UUID + timestamps used for KPI cohorts
// Purging is OPT-IN: with no env var set nothing is ever deleted (current behaviour). Floors stop a typo from
// erasing anti-abuse history or KPI cohorts too early.
export const TRIAL_CLAIM_RETENTION_MIN_DAYS = 365;
export const TRIAL_EVENT_RETENTION_MIN_DAYS = 730;

export interface TrialRetentionConfig {
  claimRetentionDays: number | null;
  eventRetentionDays: number | null;
  /** TRIAL_RETENTION_DRY_RUN=true: count what would be deleted, delete nothing. */
  dryRun: boolean;
  /** Human-readable reasons for ignored values (for logs). */
  warnings: string[];
}

function parseDays(raw: string | undefined, min: number, name: string, warnings: string[]): number | null {
  const v = String(raw ?? '').trim();
  if (!v) return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) {
    warnings.push(`${name} ignored: not a positive integer`);
    return null;
  }
  if (n < min) {
    warnings.push(`${name} ignored: ${n} is below the minimum of ${min} days`);
    return null;
  }
  return n;
}

export function getTrialRetentionConfig(env: NodeJS.ProcessEnv = process.env): TrialRetentionConfig {
  const warnings: string[] = [];
  return {
    claimRetentionDays: parseDays(env.TRIAL_CLAIM_RETENTION_DAYS, TRIAL_CLAIM_RETENTION_MIN_DAYS, 'TRIAL_CLAIM_RETENTION_DAYS', warnings),
    eventRetentionDays: parseDays(env.TRIAL_EVENT_RETENTION_DAYS, TRIAL_EVENT_RETENTION_MIN_DAYS, 'TRIAL_EVENT_RETENTION_DAYS', warnings),
    dryRun: /^(1|true|yes)$/i.test(String(env.TRIAL_RETENTION_DRY_RUN ?? '').trim()),
    warnings,
  };
}
