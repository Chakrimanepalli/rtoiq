#!/usr/bin/env node
// Post-deploy smoke + security test. No dependencies, needs Node 18+.
// Usage: BASE_URL=https://your-app.vercel.app npm run smoke
const BASE = (process.env.BASE_URL || process.argv[2] || '').replace(/\/+$/, '');
if (!BASE) {
  console.error('Set BASE_URL, e.g. BASE_URL=https://your-app.vercel.app npm run smoke');
  process.exit(2);
}

let failed = 0;
const results = [];
async function check(name, fn) {
  try {
    const msg = await fn();
    if (msg === true || msg === undefined) {
      results.push(['PASS', name]);
    } else {
      failed += 1;
      results.push(['FAIL', `${name} -> ${msg}`]);
    }
  } catch (err) {
    failed += 1;
    results.push(['FAIL', `${name} -> ${err instanceof Error ? err.message : err}`]);
  }
}
const get = (path, init = {}) => fetch(BASE + path, { redirect: 'manual', ...init });
const expectStatus = (res, ...codes) =>
  codes.includes(res.status) ? true : `expected ${codes.join('/')} got ${res.status}`;

await check('Home page loads (200, HTML)', async () => {
  const res = await get('/');
  if (res.status !== 200) return `got ${res.status}`;
  return (res.headers.get('content-type') || '').includes('text/html') || 'not HTML';
});

await check('Health endpoint is up', async () => expectStatus(await get('/api/health'), 200));

await check('Security headers present on home page', async () => {
  const h = (await get('/')).headers;
  const missing = ['content-security-policy', 'x-content-type-options', 'strict-transport-security'].filter(
    (k) => !h.get(k)
  );
  return missing.length === 0 || `missing: ${missing.join(', ')}`;
});

await check('API responses are not cacheable', async () => {
  const cc = (await get('/api/health')).headers.get('cache-control') || '';
  return /no-store/i.test(cc) || `cache-control was "${cc}"`;
});

// Every one of these must refuse an anonymous caller.
for (const [method, path] of [
  ['GET', '/api/tenants'],
  ['GET', '/api/workspaces'],
  ['GET', '/api/team/members'],
  ['GET', '/api/reviews'],
  ['GET', '/api/backups'],
  ['GET', '/api/audit'],
  ['GET', '/api/account/export'],
  ['GET', '/api/billing/status'],
  ['GET', '/api/integrations/events'],
  ['GET', '/api/integrations/stream'],
  ['POST', '/api/auth/session'],
  ['DELETE', '/api/account'],
]) {
  await check(`Anonymous ${method} ${path} is rejected`, async () => {
    const res = await get(path, { method });
    // 401 = not logged in. 403 is also fine. Anything 2xx would be a data leak.
    return expectStatus(res, 401, 403);
  });
}

// Upload / write endpoints must refuse anyone who is not signed in.
for (const path of [
  '/api/backups',
  '/api/risk/sync-index',
  '/api/alerts/email',
  '/api/integrations/shopify/sync',
  '/api/integrations/woocommerce/sync',
  '/api/tenants',
]) {
  await check(`Anonymous upload/write POST ${path} is rejected`, async () => {
    const res = await get(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ orders: [{ orderId: 'SMOKE-1', orderValue: 1 }] }),
    });
    return expectStatus(res, 401, 403);
  });
}

await check('Forged Bearer token cannot upload', async () =>
  expectStatus(
    await get('/api/risk/sync-index', {
      method: 'POST',
      headers: { 'content-type': 'application/json', Authorization: 'Bearer not-a-real-firebase-token' },
      body: '{}',
    }),
    401,
    403
  )
);

await check('Cron endpoint rejects missing secret', async () => {
  const res = await get('/api/cron/retention-purge');
  if (res.status === 503) return 'CRON_SECRET is not set on the server';
  return expectStatus(res, 401);
});

await check('Cron endpoint rejects a wrong secret', async () =>
  expectStatus(
    await get('/api/cron/webhook-worker', { headers: { Authorization: 'Bearer wrong-secret' } }),
    401
  )
);

await check('Fake webhook without a valid signature is rejected', async () => {
  const res = await get('/api/webhooks/t/does-not-exist/shopify/orders', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{"id":1}',
  });
  return res.status >= 400 && res.status < 500 ? true : `got ${res.status}`;
});

await check('CORS does not allow a random origin', async () => {
  const res = await get('/api/health', { headers: { Origin: 'https://evil.example' } });
  const allow = res.headers.get('access-control-allow-origin');
  return !allow || allow !== 'https://evil.example' || 'evil.example was allowed';
});

for (const path of ['/.env', '/server/app.ts', '/package.json', '/firestore.rules', '/.git/config']) {
  await check(`Source/secret file not exposed: ${path}`, async () => {
    const res = await get(path);
    const body = res.status === 200 ? await res.text() : '';
    const leaks = /DATABASE_URL=|ENCRYPTION_KEY=|BEGIN PRIVATE KEY|"dependencies"|createApiApp|\[core\]/.test(body);
    return !leaks || 'file contents are publicly readable';
  });
}

await check('security.txt is published', async () => expectStatus(await get('/.well-known/security.txt'), 200));

for (const [status, name] of results) console.log(`${status}  ${name}`);
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
