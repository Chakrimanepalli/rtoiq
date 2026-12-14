import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import { getServerConfig } from './env.ts';

// Created on first use: Cloudflare Workers forbid random values at import time.
let ephemeralDevKey: Buffer | null = null;
function getEphemeralDevKey(): Buffer {
  if (!ephemeralDevKey) ephemeralDevKey = crypto.randomBytes(32);
  return ephemeralDevKey;
}

function deriveAesKeyBuffer(raw: string, isProd: boolean): Buffer {
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex');
  }
  try {
    const b64 = Buffer.from(raw, 'base64');
    if (b64.length === 32) {
      return b64;
    }
  } catch {
    // Fall through to SHA-256 key derivation if a long secret string was supplied
  }
  if (raw.length < 32 && isProd) {
    throw new Error(
      'ENCRYPTION_KEY must be at least 32 characters (or 32-byte hex/base64) in production.'
    );
  }
  return crypto.createHash('sha256').update(raw, 'utf8').digest();
}

export function getActiveEncryptionKeyId(): string {
  const raw = String(process.env.ENCRYPTION_KEY_ID || 'k1').trim();
  const safe = raw.replace(/[^a-zA-Z0-9_-]/g, '');
  return safe || 'k1';
}

function buildEncryptionKeyring(): { activeKeyId: string; keys: Map<string, Buffer> } {
  const cfg = getServerConfig();
  const activeKeyId = getActiveEncryptionKeyId();
  const keys = new Map<string, Buffer>();
  const requirePersistentKey = cfg.isProd;

  const primaryRaw = cfg.encryptionKeyHexOrBase64;
  if (primaryRaw) {
    keys.set(activeKeyId, deriveAesKeyBuffer(primaryRaw, requirePersistentKey));
  } else if (requirePersistentKey) {
    throw new Error('ENCRYPTION_KEY is required in production for AES-256-GCM encryption.');
  } else {
    keys.set(activeKeyId, getEphemeralDevKey());
  }

  // Optional previous key(s) for zero-downtime key rotation
  const prevRaw = String(process.env.ENCRYPTION_KEY_PREVIOUS || '').trim();
  if (prevRaw) {
    const prevId = String(process.env.ENCRYPTION_KEY_PREVIOUS_ID || 'k1').trim() || 'k1';
    if (!keys.has(prevId)) {
      keys.set(prevId, deriveAesKeyBuffer(prevRaw, requirePersistentKey));
    }
  }

  const keyringJson = String(process.env.ENCRYPTION_KEYS_JSON || '').trim();
  if (keyringJson) {
    try {
      const parsed = JSON.parse(keyringJson) as Record<string, unknown>;
      for (const [kid, val] of Object.entries(parsed)) {
        if (typeof val === 'string' && val.trim() && !keys.has(kid)) {
          keys.set(kid, deriveAesKeyBuffer(val.trim(), requirePersistentKey));
        }
      }
    } catch {
      throw new Error('ENCRYPTION_KEYS_JSON must be valid JSON mapping key IDs to secrets.');
    }
  }

  return { activeKeyId, keys };
}

export function encryptSecret(plaintext: string): string {
  const { activeKeyId, keys } = buildEncryptionKeyring();
  const key = keys.get(activeKeyId);
  if (!key) {
    throw new Error(`Active encryption key "${activeKeyId}" is not available.`);
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v2:${activeKeyId}:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function getCiphertextKeyId(ciphertext: string): string | null {
  if (!ciphertext) return null;
  const parts = ciphertext.split(':');
  if (parts.length === 5 && parts[0] === 'v2') {
    return parts[1];
  }
  if (parts.length === 4 && parts[0] === 'v1') {
    return 'k1';
  }
  return null;
}

export function needsReencryption(
  ciphertext: string,
  targetKeyId: string = getActiveEncryptionKeyId()
): boolean {
  if (!ciphertext) return false;
  const parts = ciphertext.split(':');
  if (parts.length === 5 && parts[0] === 'v2') {
    return parts[1] !== targetKeyId;
  }
  // Legacy v1 envelopes should be upgraded to v2:<targetKeyId>
  return true;
}

export function decryptSecret(ciphertext: string): string {
  if (!ciphertext) return '';
  const parts = ciphertext.split(':');
  const { activeKeyId, keys } = buildEncryptionKeyring();

  let keyId: string;
  let ivB64: string;
  let tagB64: string;
  let ctB64: string;

  if (parts.length === 5 && parts[0] === 'v2') {
    [, keyId, ivB64, tagB64, ctB64] = parts;
  } else if (parts.length === 4 && parts[0] === 'v1') {
    keyId = keys.has('k1') ? 'k1' : activeKeyId;
    [, ivB64, tagB64, ctB64] = parts;
  } else {
    throw new Error('Unsupported or corrupted encrypted secret envelope.');
  }

  const candidateKey = keys.get(keyId) || keys.get(activeKeyId);
  if (!candidateKey) {
    throw new Error(`Decryption key "${keyId}" is not configured.`);
  }

  const iv = Buffer.from(ivB64, 'base64');
  const tag = Buffer.from(tagB64, 'base64');
  const encrypted = Buffer.from(ctB64, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', candidateKey, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
}

export function maskSecret(secret: string): string {
  const s = String(secret || '').trim();
  if (!s) return '';
  if (s.length <= 4) return '****';
  return `${'*'.repeat(Math.min(12, s.length - 4))}${s.slice(-4)}`;
}

export function maskEmail(email: string): string {
  const clean = String(email || '').trim();
  const at = clean.indexOf('@');
  if (at <= 1) return '***';
  return `${clean[0]}***${clean.slice(at - 1)}`;
}

export function sha256Hex(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function hmacSha256Hex(rawBody: string | Buffer, secret: string): string {
  return crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
}

export function hmacSha256Base64(rawBody: string | Buffer, secret: string): string {
  return crypto.createHmac('sha256', secret).update(rawBody).digest('base64');
}

export function constantTimeEqual(a: string, b: string): boolean {
  const aBuf = Buffer.from(String(a || ''), 'utf8');
  const bBuf = Buffer.from(String(b || ''), 'utf8');
  if (aBuf.length !== bBuf.length) return false;
  return crypto.timingSafeEqual(aBuf, bBuf);
}

export function hashIp(ip: string | undefined): string {
  if (!ip) return '';
  return sha256Hex(`ip:${ip}`).slice(0, 16);
}

function isForbiddenIpv4Octets(a: number, b: number, c: number): boolean {
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) || // CGNAT 100.64.0.0/10
    (a === 169 && b === 254) || // Link-local / Cloud metadata
    (a === 172 && b >= 16 && b <= 31) || // RFC1918
    (a === 192 && b === 0 && c === 0) || // IETF Protocol Assignments
    (a === 192 && b === 0 && c === 2) || // TEST-NET-1
    (a === 192 && b === 88 && c === 99) || // 6to4 relay
    (a === 192 && b === 168) || // RFC1918
    (a === 198 && (b === 18 || b === 19)) || // Benchmarking
    (a === 198 && b === 51 && c === 100) || // TEST-NET-2
    (a === 203 && b === 0 && c === 113) || // TEST-NET-3
    a >= 224 // Multicast (224/4) & Reserved (240/4)
  );
}

function parseIpv6Hextets(rawIpv6: string): number[] | null {
  const withoutZone = rawIpv6.split('%')[0].toLowerCase();
  const halves = withoutZone.split('::');
  if (halves.length > 2) return null;

  const parseSide = (side: string): number[] | null => {
    if (!side) return [];
    const parts = side.split(':');
    const out: number[] = [];
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (part.includes('.')) {
        if (i !== parts.length - 1 || net.isIPv4(part) !== true) return null;
        const octets = part.split('.').map(Number);
        out.push((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
        out.push(parseInt(part, 16));
      }
    }
    return out;
  };

  const left = parseSide(halves[0]);
  const right = halves.length === 2 ? parseSide(halves[1]) : [];
  if (!left || !right) return null;

  if (halves.length === 1) {
    return left.length === 8 ? left : null;
  }
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...Array<number>(missing).fill(0), ...right];
}

/**
 * Returns true when an IPv4 or IPv6 literal belongs to private, loopback, link-local,
 * CGNAT, multicast, unspecified, documentation, or IPv4-mapped/NAT64 equivalent ranges.
 */
export function isForbiddenIpAddress(rawIp: string): boolean {
  const cleaned = String(rawIp || '')
    .trim()
    .replace(/^\[|\]$/g, '')
    .split('%')[0];
  if (!cleaned) return true;

  const kind = net.isIP(cleaned);
  if (kind === 4) {
    const [a, b, c] = cleaned.split('.').map(Number);
    return isForbiddenIpv4Octets(a, b, c);
  }
  if (kind !== 6) {
    return true;
  }

  const h = parseIpv6Hextets(cleaned);
  if (!h) return true;

  const allZero = h.every((v) => v === 0);
  if (allZero) return true; // :: unspecified

  const isLoopback = h.slice(0, 7).every((v) => v === 0) && h[7] === 1;
  if (isLoopback) return true; // ::1

  // IPv4-mapped (::ffff:a.b.c.d) or IPv4-compatible (::a.b.c.d)
  const isV4Mapped = h.slice(0, 5).every((v) => v === 0) && (h[5] === 0xffff || h[5] === 0);
  if (isV4Mapped) {
    const a = (h[6] >> 8) & 0xff;
    const b = h[6] & 0xff;
    const c = (h[7] >> 8) & 0xff;
    return isForbiddenIpv4Octets(a, b, c);
  }

  // IPv4-translated (::ffff:0:a.b.c.d)
  const isV4Translated =
    h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0xffff && h[5] === 0;
  if (isV4Translated) {
    const a = (h[6] >> 8) & 0xff;
    const b = h[6] & 0xff;
    const c = (h[7] >> 8) & 0xff;
    return isForbiddenIpv4Octets(a, b, c);
  }

  // NAT64 well-known (64:ff9b::/96) or local-use (64:ff9b:1::/48)
  if (h[0] === 0x0064 && h[1] === 0xff9b) {
    const a = (h[6] >> 8) & 0xff;
    const b = h[6] & 0xff;
    const c = (h[7] >> 8) & 0xff;
    if (h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0) {
      return isForbiddenIpv4Octets(a, b, c);
    }
    return true;
  }

  if ((h[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
  if ((h[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((h[0] & 0xffc0) === 0xfec0) return true; // fec0::/10 site-local
  if ((h[0] & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  if (h[0] === 0x0100 && h[1] === 0 && h[2] === 0 && h[3] === 0) return true; // 100::/64 discard
  if (h[0] === 0x2001 && h[1] === 0x0db8) return true; // Documentation
  if (h[0] === 0x2001 && h[1] === 0x0000) return true; // Teredo 2001::/32

  return false;
}

export type OutboundProviderType = 'shopify' | 'woocommerce';

/**
 * Syntactic SSRF guard for merchant store hostnames & URLs (Shopify / WooCommerce).
 * Rejects loopback, link-local metadata IPs, private IPv4/IPv6 ranges, non-HTTPS URLs,
 * and enforces strict `.myshopify.com` domains for Shopify connectors.
 */
export function validateOutboundIntegrationHost(
  rawUrlOrHost: string,
  options?: { allowHttpLocal?: boolean; provider?: OutboundProviderType }
): string {
  const trimmed = String(rawUrlOrHost || '').trim();
  if (!trimmed) {
    throw new Error('Store host or URL is required.');
  }
  const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new Error('Invalid integration host or URL format.');
  }

  if (parsed.protocol !== 'https:' && !(options?.allowHttpLocal && parsed.protocol === 'http:')) {
    throw new Error('External integration URLs must use HTTPS.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Integration URL must not contain embedded credentials.');
  }
  if (!options?.allowHttpLocal && parsed.port && parsed.port !== '443') {
    throw new Error('Custom ports are not allowed for external integrations.');
  }

  const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  const forbiddenHosts = new Set([
    'localhost',
    '127.0.0.1',
    '0.0.0.0',
    '::1',
    '::',
    'metadata.google.internal',
    'metadata',
  ]);
  if (
    !host ||
    forbiddenHosts.has(host) ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost') ||
    host.endsWith('.arpa')
  ) {
    throw new Error('Private or loopback integration hosts are blocked.');
  }

  const unbracketed = host.replace(/^\[|\]$/g, '');
  if (net.isIP(unbracketed) !== 0) {
    if (isForbiddenIpAddress(unbracketed)) {
      throw new Error('Private or link-local IP addresses are blocked for outbound integrations.');
    }
    if (options?.provider === 'woocommerce' || options?.provider === 'shopify') {
      throw new Error('Integration store host must be a valid public domain name, not a raw IP.');
    }
  }

  if (!host.includes('.')) {
    throw new Error('Integration host must be a valid fully qualified public domain.');
  }

  if (options?.provider === 'shopify') {
    if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.myshopify\.com$/.test(host)) {
      throw new Error('Shopify store host must be a valid *.myshopify.com domain.');
    }
  }

  return parsed.origin;
}

export type DnsLookupFn = (
  hostname: string
) => Promise<Array<{ address: string; family?: number }>>;

const defaultDnsLookup: DnsLookupFn = async (hostname: string) =>
  dns.lookup(hostname, { all: true, verbatim: true });

/**
 * Full async SSRF guard: validates URL + resolves all DNS A/AAAA records via node:dns/promises
 * and rejects if any resolved address is private, loopback, link-local, CGNAT, multicast,
 * unspecified, or IPv4-mapped IPv6 equivalent.
 */
export async function resolveAndValidateOutboundHost(
  rawUrlOrHost: string,
  options?: {
    allowHttpLocal?: boolean;
    provider?: OutboundProviderType;
    lookupFn?: DnsLookupFn;
  }
): Promise<{ origin: string; hostname: string; resolvedAddresses: string[] }> {
  const origin = validateOutboundIntegrationHost(rawUrlOrHost, options);
  const parsed = new URL(origin);
  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');

  if (net.isIP(hostname) !== 0) {
    if (isForbiddenIpAddress(hostname)) {
      throw new Error('Resolved IP address is blocked for outbound integrations.');
    }
    return { origin, hostname, resolvedAddresses: [hostname] };
  }

  const lookupFn = options?.lookupFn || defaultDnsLookup;
  let records: Array<{ address: string; family?: number }>;
  try {
    records = await lookupFn(hostname);
  } catch {
    throw new Error('Unable to resolve store domain DNS records.');
  }

  if (!Array.isArray(records) || records.length === 0) {
    throw new Error('Store domain did not resolve to any IP address.');
  }

  const resolvedAddresses: string[] = [];
  for (const record of records) {
    const addr = String(record?.address || '').trim();
    if (!addr || isForbiddenIpAddress(addr)) {
      throw new Error('Store domain resolves to a private, loopback, link-local, or restricted IP address.');
    }
    resolvedAddresses.push(addr);
  }

  return { origin, hostname, resolvedAddresses };
}

export async function readResponseTextWithLimit(
  response: globalThis.Response,
  maxBytes: number = 2 * 1024 * 1024
): Promise<string> {
  const contentLength = Number(response.headers.get('content-length') || 0);
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new Error(`Upstream response exceeded maximum allowed size (${maxBytes} bytes).`);
  }
  if (!response.body) {
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new Error(`Upstream response exceeded maximum allowed size (${maxBytes} bytes).`);
    }
    return text;
  }

  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error(`Upstream response exceeded maximum allowed size (${maxBytes} bytes).`);
      }
      chunks.push(Buffer.from(value));
    }
  }
  return Buffer.concat(chunks, totalBytes).toString('utf8');
}
