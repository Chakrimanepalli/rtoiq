import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  decryptSecret,
  encryptSecret,
  getCiphertextKeyId,
  needsReencryption,
} from './crypto.ts';
import { assertProductionStartupConfig, getServerConfig } from './env.ts';
import { validateEnvExampleFile } from '../scripts/checkEnv.ts';
import {
  getFirebaseConfigError,
  hasFirebaseConfig,
  resolveFirebaseConfigFromEnv,
} from '../src/firebase.ts';

describe('Phase 1: Secrets, Env Validation & Key-Versioned Encryption', () => {
  const savedEnv = { ...process.env };

  afterEach(() => {
    for (const key of Object.keys(process.env)) {
      if (!(key in savedEnv)) {
        delete process.env[key];
      }
    }
    Object.assign(process.env, savedEnv);
  });

  it('loads provisioned firebase-applet-config.json as fallback, prefers VITE_FIREBASE_* overrides, and refuses empty init', () => {
    const raw = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8')
    ) as {
      apiKey: string;
      projectId: string;
      appId: string;
      authDomain: string;
      firestoreDatabaseId: string;
    };
    expect(raw.apiKey.length).toBeGreaterThan(10);
    expect(raw.projectId.length).toBeGreaterThan(0);
    expect(raw.appId.length).toBeGreaterThan(0);
    expect(raw.authDomain.length).toBeGreaterThan(0);
    expect(raw.firestoreDatabaseId).toBe(
      'ai-studio-refundanalyser-7d238223-ee9f-4735-8207-9eb2abb26aab'
    );

    const fallbackCfg = resolveFirebaseConfigFromEnv(() => '');
    expect(hasFirebaseConfig(fallbackCfg)).toBe(true);
    expect(getFirebaseConfigError(false, fallbackCfg)).toBeNull();

    const emptyCfg = resolveFirebaseConfigFromEnv(() => '', {});
    expect(hasFirebaseConfig(emptyCfg)).toBe(false);
    expect(getFirebaseConfigError(false, emptyCfg)).toContain('VITE_FIREBASE_API_KEY');
    expect(getFirebaseConfigError(true, emptyCfg)).toBeNull();
  });

  it('validates .env.example declares all required production variables without secret leaks', () => {
    const res = validateEnvExampleFile(path.resolve(process.cwd(), '.env.example'));
    expect(res.ok).toBe(true);
    expect(res.missingKeys).toEqual([]);
    expect(res.secretLeakKeys).toEqual([]);
  });

  it('fails closed on production startup when required secrets are missing', () => {
    const cfg = getServerConfig();
    expect(() =>
      assertProductionStartupConfig({
        ...cfg,
        isProd: true,
        databaseUrl: '',
        encryptionKeyHexOrBase64: '',
      })
    ).toThrow(/Fail-closed production startup aborted/);
  });

  it('supports key-versioned encryption envelopes and dual-key rotation without downtime', () => {
    const k1 = '1111111111111111111111111111111111111111111111111111111111111111';
    const k2 = '2222222222222222222222222222222222222222222222222222222222222222';

    process.env.ENCRYPTION_KEY_ID = 'k1';
    process.env.ENCRYPTION_KEY = k1;
    delete process.env.ENCRYPTION_KEY_PREVIOUS;
    delete process.env.ENCRYPTION_KEYS_JSON;

    const ct1 = encryptSecret('shpat_merchant_secret_1');
    expect(ct1.startsWith('v2:k1:')).toBe(true);
    expect(getCiphertextKeyId(ct1)).toBe('k1');
    expect(needsReencryption(ct1, 'k1')).toBe(false);
    expect(needsReencryption(ct1, 'k2')).toBe(true);
    expect(decryptSecret(ct1)).toBe('shpat_merchant_secret_1');

    // Rotate active key to k2 while keeping k1 in previous key slot
    process.env.ENCRYPTION_KEY_ID = 'k2';
    process.env.ENCRYPTION_KEY = k2;
    process.env.ENCRYPTION_KEY_PREVIOUS_ID = 'k1';
    process.env.ENCRYPTION_KEY_PREVIOUS = k1;

    expect(decryptSecret(ct1)).toBe('shpat_merchant_secret_1');
    const ct2 = encryptSecret('shpat_merchant_secret_2');
    expect(ct2.startsWith('v2:k2:')).toBe(true);
    expect(decryptSecret(ct2)).toBe('shpat_merchant_secret_2');
  });
});
