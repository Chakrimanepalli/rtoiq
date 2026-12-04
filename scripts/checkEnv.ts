import fs from 'node:fs';
import path from 'node:path';
import {
  assertProductionStartupConfig,
  getServerConfig,
  REQUIRED_PROD_CLIENT_ENV_VARS,
  REQUIRED_PROD_ENV_VARS,
} from '../server/env.ts';

const SECRET_VALUE_PATTERNS: RegExp[] = [
  /AIza[0-9A-Za-z\-_]{20,}/,
  /rzp_live_[0-9A-Za-z]+/,
  /sk_live_[0-9A-Za-z]+/,
  /shpat_[0-9A-Za-z_]{16,}/,
  /-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/,
];

export function parseEnvFileKeys(content: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim();
    map.set(key, value);
  }
  return map;
}

export function validateEnvExampleFile(
  filePath: string = path.resolve(process.cwd(), '.env.example')
): { ok: boolean; missingKeys: string[]; secretLeakKeys: string[] } {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Environment template not found: ${filePath}`);
  }
  const content = fs.readFileSync(filePath, 'utf8');
  const parsed = parseEnvFileKeys(content);

  const missingKeys = REQUIRED_PROD_ENV_VARS.filter((k) => !parsed.has(k));
  const secretLeakKeys: string[] = [];

  for (const [key, val] of parsed.entries()) {
    if (SECRET_VALUE_PATTERNS.some((re) => re.test(val))) {
      secretLeakKeys.push(key);
    }
  }

  return {
    ok: missingKeys.length === 0 && secretLeakKeys.length === 0,
    missingKeys,
    secretLeakKeys,
  };
}

export function validateLiveProductionEnv(): { ok: boolean; missing: string[] } {
  const cfg = getServerConfig();
  const missing: string[] = [];

  try {
    assertProductionStartupConfig({ ...cfg, isProd: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const match = msg.match(/Missing required environment variables:\s*(.+)$/);
    if (match?.[1]) {
      missing.push(
        ...match[1]
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      );
    }
  }
  if (!cfg.cronSecret && !missing.includes('CRON_SECRET')) {
    missing.push('CRON_SECRET');
  }

  let hasAppletConfig = false;
  try {
    const appletPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(appletPath)) {
      const parsed = JSON.parse(fs.readFileSync(appletPath, 'utf8')) as {
        apiKey?: string;
        projectId?: string;
        appId?: string;
      };
      hasAppletConfig = Boolean(parsed.apiKey && parsed.projectId && parsed.appId);
    }
  } catch {
    hasAppletConfig = false;
  }

  if (!cfg.openAccessMode || !hasAppletConfig) {
    for (const clientKey of REQUIRED_PROD_CLIENT_ENV_VARS) {
      if (cfg.openAccessMode && clientKey === 'VITE_PUBLIC_DEMO') continue;
      const val = String(process.env[clientKey] || '').trim();
      if (!val) {
        missing.push(clientKey);
      }
    }
  }

  if (String(process.env.VITE_PUBLIC_DEMO || '').trim().toLowerCase() === 'true') {
    missing.push('VITE_PUBLIC_DEMO (must be false in production)');
  }

  return {
    ok: missing.length === 0,
    missing: Array.from(new Set(missing)),
  };
}

function runCli() {
  const args = process.argv.slice(2);
  const exampleIdx = args.indexOf('--example');
  const strict = args.includes('--strict');

  if (exampleIdx !== -1) {
    const target = args[exampleIdx + 1] || '.env.example';
    const result = validateEnvExampleFile(path.resolve(process.cwd(), target));
    if (!result.ok) {
      console.error('Environment template validation failed:', JSON.stringify(result, null, 2));
      process.exit(1);
    }
    console.log(
      `Env template OK: ${target} declares all ${REQUIRED_PROD_ENV_VARS.length} required production keys with no leaked secrets.`
    );
  }

  const cfg = getServerConfig();
  if (strict || cfg.isProd) {
    const live = validateLiveProductionEnv();
    if (!live.ok) {
      console.error('Production env validation failed. Missing/invalid:', live.missing.join(', '));
      process.exit(1);
    }
    console.log('Live production environment validation passed.');
  }
}

const isEntrypoint =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);

if (isEntrypoint) {
  runCli();
}
