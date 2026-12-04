import { describe, expect, it } from 'vitest';
import { getTrialRetentionConfig } from './trialRetention.ts';

describe('trial retention config', () => {
  it('is disabled by default (nothing is ever purged unless opted in)', () => {
    const c = getTrialRetentionConfig({} as NodeJS.ProcessEnv);
    expect(c.claimRetentionDays).toBeNull();
    expect(c.eventRetentionDays).toBeNull();
    expect(c.warnings).toEqual([]);
  });
  it('accepts values at or above the floors', () => {
    const c = getTrialRetentionConfig({ TRIAL_CLAIM_RETENTION_DAYS: '730', TRIAL_EVENT_RETENTION_DAYS: '1095' } as unknown as NodeJS.ProcessEnv);
    expect(c.claimRetentionDays).toBe(730);
    expect(c.eventRetentionDays).toBe(1095);
  });
  it('ignores values below the floor, non-integers and zero, with a warning', () => {
    const c = getTrialRetentionConfig({ TRIAL_CLAIM_RETENTION_DAYS: '30', TRIAL_EVENT_RETENTION_DAYS: 'abc' } as unknown as NodeJS.ProcessEnv);
    expect(c.claimRetentionDays).toBeNull();
    expect(c.eventRetentionDays).toBeNull();
    expect(c.warnings).toHaveLength(2);
    expect(getTrialRetentionConfig({ TRIAL_CLAIM_RETENTION_DAYS: '0' } as unknown as NodeJS.ProcessEnv).claimRetentionDays).toBeNull();
  });
  it('dry run is off by default and only true for an explicit truthy value', () => {
    expect(getTrialRetentionConfig({} as unknown as NodeJS.ProcessEnv).dryRun).toBe(false);
    expect(getTrialRetentionConfig({ TRIAL_RETENTION_DRY_RUN: 'true' } as unknown as NodeJS.ProcessEnv).dryRun).toBe(true);
    expect(getTrialRetentionConfig({ TRIAL_RETENTION_DRY_RUN: 'no' } as unknown as NodeJS.ProcessEnv).dryRun).toBe(false);
  });
});
