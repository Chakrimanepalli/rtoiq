/**
 * Decides when the browser may push the risk index to the server.
 *
 * The server allows a limited number of syncs per window (syncLimiter), so the
 * client must not send one on every edit. Rules:
 *  - skip when the data is identical to what the server already has;
 *  - at most one attempt per `minIntervalMs`;
 *  - after a 429, wait for the server's Retry-After before trying again.
 */
export interface SyncGate {
  needsSync(fingerprint: string): boolean;
  msUntilAllowed(now: number): number;
  markAttempt(now: number): void;
  markSynced(fingerprint: string): void;
  backoff(now: number, waitMs: number): void;
}

export function createSyncGate(minIntervalMs = 60_000): SyncGate {
  let lastSynced: string | null = null;
  let nextAllowedAt = 0;
  return {
    needsSync: (fingerprint) => fingerprint !== lastSynced,
    msUntilAllowed: (now) => Math.max(0, nextAllowedAt - now),
    markAttempt: (now) => {
      nextAllowedAt = Math.max(nextAllowedAt, now + minIntervalMs);
    },
    markSynced: (fingerprint) => {
      lastSynced = fingerprint;
    },
    backoff: (now, waitMs) => {
      nextAllowedAt = Math.max(nextAllowedAt, now + Math.max(1_000, waitMs));
    },
  };
}

/** Parse a Retry-After header (seconds or HTTP date) into milliseconds. */
export function retryAfterMs(header: string | null, now = Date.now(), fallbackMs = 60_000): number {
  if (!header) return fallbackMs;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const at = Date.parse(header);
  return Number.isFinite(at) ? Math.max(0, at - now) : fallbackMs;
}

/** Small, fast, non-cryptographic hash (FNV-1a) used to detect unchanged payloads. */
export function fingerprint(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${text.length}:${(h >>> 0).toString(36)}`;
}
