import { describe, expect, it } from 'vitest';
import { createSyncGate, fingerprint, retryAfterMs } from './syncGate';

describe('createSyncGate', () => {
  it('skips identical data and allows changed data', () => {
    const gate = createSyncGate(60_000);
    expect(gate.needsSync('a')).toBe(true);
    gate.markSynced('a');
    expect(gate.needsSync('a')).toBe(false);
    expect(gate.needsSync('b')).toBe(true);
  });

  it('allows at most one attempt per interval', () => {
    const gate = createSyncGate(60_000);
    expect(gate.msUntilAllowed(0)).toBe(0);
    gate.markAttempt(1_000);
    expect(gate.msUntilAllowed(1_000)).toBe(60_000);
    expect(gate.msUntilAllowed(31_000)).toBe(30_000);
    expect(gate.msUntilAllowed(61_000)).toBe(0);
  });

  it('respects a longer server backoff after 429', () => {
    const gate = createSyncGate(60_000);
    gate.markAttempt(0);
    gate.backoff(0, 300_000);
    expect(gate.msUntilAllowed(100_000)).toBe(200_000);
    // A shorter backoff never shortens an existing wait.
    gate.backoff(100_000, 5_000);
    expect(gate.msUntilAllowed(100_000)).toBe(200_000);
  });
});

describe('retryAfterMs', () => {
  it('parses seconds, HTTP dates and falls back', () => {
    expect(retryAfterMs('120')).toBe(120_000);
    expect(retryAfterMs(new Date(10_000 + 30_000).toUTCString(), 10_000)).toBe(30_000);
    expect(retryAfterMs(null)).toBe(60_000);
    expect(retryAfterMs('soon')).toBe(60_000);
  });
});

describe('fingerprint', () => {
  it('is stable and changes with content', () => {
    expect(fingerprint('orders')).toBe(fingerprint('orders'));
    expect(fingerprint('orders')).not.toBe(fingerprint('orderz'));
  });
});
