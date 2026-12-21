/**
 * Proves one merchant (tenant) cannot read or change another merchant's data.
 *
 * 1. Every SQL statement in storePg.ts that touches a tenant-owned table must
 *    filter by tenant_id, unless it is on the reviewed allow-list below.
 * 2. Every /api route must resolve the caller's organisation (resolveTenantContext)
 *    or be on the reviewed list of routes that are public, account-level or
 *    authenticated another way.
 * 3. End to end: merchant A, signed in, tries every route that takes an id
 *    against merchant B's records and gets nothing back and changes nothing.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApiApp } from './app.ts';
import { setTokenVerifierForTest, type VerifiedTokenPayload } from './auth.ts';
import { getDataStore, resetMemoryStoreForTests } from './store.ts';

// A fresh random key per run: nothing secret-looking is committed.
const TEST_KEY = crypto.randomBytes(32).toString('hex');

const TENANT_TABLES = [
  'tenants',
  'tenant_members',
  'tenant_invitations',
  'workspaces',
  'workspace_members',
  'customers',
  'customer_risk_profiles',
  'orders',
  'reviews',
  'notifications',
  'integrations',
  'webhook_events',
  'subscriptions',
  'subscription_entitlements',
  'payment_events',
  'invoices',
  'usage_records',
  'backups',
  'audit_logs',
  'email_deliveries',
  'risk_index_orders',
  'tenant_api_keys',
  'billing_checkout_sessions',
  'stream_tickets',
  'trial_claims',
];

/**
 * Statements reviewed by hand that legitimately have no tenant_id filter.
 * Each entry matches the start of the statement (whitespace collapsed).
 */
const SQL_ALLOW_LIST: Array<{ starts: string; reason: string }> = [
  { starts: 'UPDATE public.tenants SET deleted_at = NOW(), deletion_scheduled_for', reason: 'account deletion, by the tenant id from the caller\'s own membership' },
  { starts: "UPDATE public.tenant_members SET status = 'REVOKED', deleted_at = NOW() WHERE user_id = $1", reason: 'account deletion, revokes only the deleting user\'s own memberships' },
  { starts: 'SELECT id FROM public.tenants WHERE deleted_at IS NOT NULL', reason: 'retention purge cron, behind CRON_SECRET' },
  { starts: 'DELETE FROM public.tenants WHERE id = $1', reason: 'retention purge cron, ids from the query above' },
  { starts: 'SELECT * FROM public.tenants WHERE id = $1', reason: 'tenants are keyed by id; callers pass the id from a verified membership' },
  { starts: 'SELECT * FROM public.tenants WHERE slug = $1', reason: 'webhook URL lookup; the webhook must still pass the tenant\'s own signature check' },
  { starts: 'INSERT INTO public.tenants', reason: 'creates a new tenant owned by the caller' },
  { starts: 'UPDATE public.tenants SET name = COALESCE', reason: 'tenants are keyed by id; id comes from the caller\'s membership' },
  { starts: 'SELECT * FROM public.tenant_invitations WHERE token_hash = $1', reason: 'invitation accept; the signed-in email must match the invited email' },
  { starts: "UPDATE public.tenant_invitations SET status = 'EXPIRED' WHERE id = $1", reason: 'invitation id from the token lookup above' },
  { starts: "UPDATE public.tenant_invitations SET status = 'ACCEPTED', accepted_at = NOW() WHERE id = $1", reason: 'invitation id from the token lookup above' },
  { starts: 'UPDATE public.tenant_api_keys SET last_used_at = NOW() WHERE id = $1', reason: 'key id from the hashed key lookup' },
  { starts: 'WITH next_jobs AS ( SELECT id FROM public.webhook_events', reason: 'webhook worker cron; each event keeps its own tenant_id' },
  { starts: 'DELETE FROM public.stream_tickets WHERE expires_at <= NOW()', reason: 'expired ticket cleanup' },
  { starts: 'SELECT * FROM public.subscriptions WHERE ($1 <> \'\' AND provider_subscription_id = $1)', reason: 'Razorpay webhook, after signature check' },
  { starts: 'SELECT * FROM public.billing_checkout_sessions WHERE provider_subscription_id = $1', reason: 'Razorpay webhook, after signature check' },
  { starts: "UPDATE public.billing_checkout_sessions SET status = 'COMPLETED' WHERE id = $1", reason: 'session id from the lookup above' },
  { starts: 'SELECT * FROM public.payment_events WHERE provider_event_id = $1', reason: 'Razorpay webhook idempotency check' },
];

/** Routes that do not use resolveTenantContext, and why that is safe. */
const ROUTE_ALLOW_LIST: Record<string, string> = {
  'GET /api/health': 'public health check, no data',
  'GET /api/billing/plans': 'public price list',
  'POST /api/auth/session': 'creates or loads the caller\'s own user',
  'POST /api/auth/logout': 'caller\'s own session',
  'POST /api/auth/revoke-sessions': 'caller\'s own session',
  'POST /api/auth/consent': 'caller\'s own consent record',
  'GET /api/account/export': 'exports only organisations the caller belongs to',
  'DELETE /api/account': 'caller\'s own account',
  'GET /api/tenants': 'lists only the caller\'s memberships',
  'POST /api/tenants': 'creates a tenant owned by the caller',
  'POST /api/team/invitations/accept': 'token plus matching email',
  'GET /api/integrations/stream': 'checks stream ticket or membership inside the handler',
  'POST /api/risk/check': 'tenant API key or membership via resolveCheckoutRiskAuth',
  'POST /api/billing/webhook': 'Razorpay signature',
  'POST /api/webhooks/t/:tenantSlug/:source/:topic': 'per-tenant webhook signature',
  'POST /api/webhooks/t/:tenantSlug/:source': 'per-tenant webhook signature',
  'POST /api/webhooks/:source/:topic': 'rejected without a tenant slug',
};

function normalise(sql: string): string {
  return sql.replace(/\s+/g, ' ').trim();
}

describe('Tenant isolation: one merchant cannot reach another merchant\'s data', () => {
  it('every storePg SQL statement on a tenant table filters by tenant_id or is reviewed', () => {
    const src = fs.readFileSync(path.resolve(process.cwd(), 'server/storePg.ts'), 'utf8');
    const statements = [...src.matchAll(/\.query(?:<[^>]*>)?\(\s*(`[^`]*`|'[^']*'|"[^"]*")/g)].map((m) =>
      normalise(m[1].slice(1, -1))
    );
    expect(statements.length).toBeGreaterThan(100);

    const unreviewed: string[] = [];
    const usedAllowEntries = new Set<string>();
    for (const sql of statements) {
      const touchesTenantTable = TENANT_TABLES.some((t) => new RegExp(`public\\.${t}\\b`).test(sql));
      if (!touchesTenantTable || /\btenant_id\b/.test(sql)) continue;
      const allowed = SQL_ALLOW_LIST.find((a) => sql.startsWith(normalise(a.starts)));
      if (allowed) {
        usedAllowEntries.add(allowed.starts);
        continue;
      }
      unreviewed.push(sql.slice(0, 160));
    }

    expect(unreviewed, 'New SQL on a tenant table without a tenant_id filter. Add the filter, or review it and add it to SQL_ALLOW_LIST with a reason.').toEqual([]);
    // Keep the allow-list honest: drop entries whose statement no longer exists.
    const stale = SQL_ALLOW_LIST.filter((a) => !usedAllowEntries.has(a.starts)).map((a) => a.starts);
    expect(stale).toEqual([]);
  });

  it('every /api route resolves the caller\'s organisation or is reviewed', () => {
    const src = fs.readFileSync(path.resolve(process.cwd(), 'server/app.ts'), 'utf8');
    const routes = [...src.matchAll(/app\.(get|post|put|patch|delete)\(\s*'(\/api\/[^']+)'([\s\S]{0,600}?)async \(/g)];
    expect(routes.length).toBeGreaterThan(50);

    const unreviewed: string[] = [];
    for (const [, method, routePath, middleware] of routes) {
      if (routePath.startsWith('/api/cron/')) {
        expect(middleware, `${routePath} must require CRON_SECRET`).toContain('requireCronSecret');
        continue;
      }
      if (middleware.includes('resolveTenantContext')) continue;
      const key = `${method.toUpperCase()} ${routePath}`;
      if (!ROUTE_ALLOW_LIST[key]) unreviewed.push(key);
    }
    expect(unreviewed, 'New /api route without resolveTenantContext. Add it, or review the route and add it to ROUTE_ALLOW_LIST with a reason.').toEqual([]);
  });

  describe('end to end with two merchants', () => {
    beforeEach(() => {
      process.env.ENCRYPTION_KEY = TEST_KEY;
      resetMemoryStoreForTests();
      const nowSec = Math.floor(Date.now() / 1000);
      const token = (uid: string, email: string): VerifiedTokenPayload => ({
        uid,
        email,
        emailVerified: true,
        displayName: uid,
        authTimeSeconds: nowSec,
        mfaVerified: true,
      });
      const tokens: Record<string, VerifiedTokenPayload> = {
        tok_a: token('uid_iso_a', 'owner@store-a.in'),
        tok_b: token('uid_iso_b', 'owner@store-b.in'),
      };
      setTokenVerifierForTest(async (t) => {
        const hit = tokens[t];
        if (!hit) throw new Error('Invalid Firebase ID token.');
        return hit;
      });
    });

    afterEach(() => {
      setTokenVerifierForTest(null);
    });

    it('merchant A cannot read, change or delete merchant B\'s records by id', async () => {
      const app = createApiApp();
      const store = getDataStore();
      const A = (r: request.Test) => r.set('Authorization', 'Bearer tok_a');
      const B = (r: request.Test) => r.set('Authorization', 'Bearer tok_b');

      const sessA = await A(request(app).post('/api/auth/session')).expect(200);
      const sessB = await B(request(app).post('/api/auth/session')).expect(200);
      const tenantA = sessA.body.tenant.id as string;
      const tenantB = sessB.body.tenant.id as string;
      const slugB = sessB.body.tenant.slug as string;
      expect(tenantA).not.toBe(tenantB);
      for (const tenantId of [tenantA, tenantB]) {
        await store.activateSubscriptionPlan({ tenantId, planId: 'BUSINESS', billingCycle: 'MONTHLY', status: 'ACTIVE' });
      }

      // Merchant B creates one of everything.
      const wsB = (await B(request(app).get('/api/workspaces')).expect(200)).body.workspaces[0].id as string;
      const backupB = (
        await B(request(app).post('/api/backups'))
          .send({ payload: { orders: [{ orderId: 'B-SECRET-1', phone: '9811111111' }], reviews: {}, notifications: [] } })
          .expect(201)
      ).body.backup.id as string;
      const keyB = (await B(request(app).post('/api/api-keys')).send({ name: 'B checkout' }).expect(201)).body;
      const keyBId = (keyB.apiKey?.id || keyB.id) as string;
      const inviteB = (
        await B(request(app).post('/api/team/invitations')).send({ email: 'analyst@store-b.in', role: 'ANALYST' }).expect(201)
      ).body.invitation.id as string;
      await B(request(app).put('/api/reviews/CUST-B-1'))
        .send({ decision: 'watchlist', notes: 'B private note', riskScoreAtReview: 80 })
        .expect(200);
      await B(request(app).post('/api/risk/sync-index'))
        .send({ orders: [{ orderId: 'B-SECRET-2', customerId: 'CUST-B-1', phone: '9822222222', pincode: '400001', paymentMode: 'COD', orderValue: 900, orderStatus: 'RTO' }] })
        .expect(200);
      await request(app)
        .post(`/api/webhooks/t/${slugB}/shopify/orders`)
        .send({ id: 77001, order_number: 7701, total_price: '999.00', gateway: 'Cash on Delivery (COD)', customer: { id: 9, phone: '+919833333333' }, shipping_address: { address1: 'B Road', zip: '400001' } })
        .expect(200);
      const eventB = (await B(request(app).get('/api/integrations/events')).expect(200)).body.events[0].id as string;
      const membersB = (await B(request(app).get('/api/team/members')).expect(200)).body.members;
      const ownerMemberB = (membersB.find((m: { role: string }) => m.role === 'OWNER') || membersB[0]).id as string;

      // Merchant A cannot point at B's organisation or workspace.
      await A(request(app).get('/api/backups')).set('X-Tenant-Id', tenantB).expect(403);
      await A(request(app).get('/api/reviews')).set('X-Workspace-Id', wsB).expect(404);

      // Reading B's records by id returns nothing.
      const readBackup = await A(request(app).get(`/api/backups/${backupB}`));
      expect(readBackup.status).toBe(404);
      expect(JSON.stringify(readBackup.body)).not.toContain('B-SECRET-1');

      // Changing or deleting B's records by id does nothing.
      expect((await A(request(app).patch(`/api/workspaces/${wsB}`)).send({ name: 'Taken over' })).status).toBeGreaterThanOrEqual(400);
      expect((await A(request(app).delete(`/api/workspaces/${wsB}`))).status).toBeGreaterThanOrEqual(400);
      expect((await A(request(app).delete(`/api/backups/${backupB}`))).status).toBeGreaterThanOrEqual(400);
      expect((await A(request(app).post(`/api/backups/${backupB}/restore`))).status).toBeGreaterThanOrEqual(400);
      expect((await A(request(app).delete(`/api/api-keys/${keyBId}`))).status).toBeGreaterThanOrEqual(400);
      expect((await A(request(app).delete(`/api/team/invitations/${inviteB}`))).status).toBeGreaterThanOrEqual(400);
      expect((await A(request(app).patch(`/api/team/members/${ownerMemberB}`)).send({ role: 'VIEWER' })).status).toBeGreaterThanOrEqual(400);
      expect((await A(request(app).delete(`/api/team/members/${ownerMemberB}`))).status).toBeGreaterThanOrEqual(400);
      expect((await A(request(app).post(`/api/integrations/events/${eventB}/retry`))).status).toBeGreaterThanOrEqual(400);
      expect((await A(request(app).post(`/api/integrations/events/${eventB}/replay`))).status).toBeGreaterThanOrEqual(400);

      // A's own lists and export contain nothing of B's.
      const aViews = await Promise.all([
        A(request(app).get('/api/workspaces')),
        A(request(app).get('/api/backups')),
        A(request(app).get('/api/api-keys')),
        A(request(app).get('/api/team/members')),
        A(request(app).get('/api/team/invitations')),
        A(request(app).get('/api/reviews')),
        A(request(app).get('/api/integrations/events')),
        A(request(app).get('/api/audit')),
        A(request(app).get('/api/account/export')).buffer(true).parse((res, cb) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => cb(null, Buffer.concat(chunks)));
        }),
      ]);
      const leakMarkers = [tenantB, wsB, backupB, keyBId, inviteB, eventB, 'B-SECRET-1', 'B-SECRET-2', 'CUST-B-1', 'B private note', 'store-b.in', '9822222222'];
      for (const view of aViews) {
        expect(view.status).toBe(200);
        const text = Buffer.isBuffer(view.body) ? view.body.toString('latin1') : JSON.stringify(view.body);
        for (const marker of leakMarkers) expect(text, `A's view leaked ${marker}`).not.toContain(marker);
      }

      // A's checkout API key only scores against A's own orders.
      const keyA = (await A(request(app).post('/api/api-keys')).send({ name: 'A checkout' }).expect(201)).body;
      const check = await request(app)
        .post('/api/risk/check')
        .set('X-Tenant-Api-Key', keyA.plaintextKey)
        .send({ customerId: 'CUST-B-1', phone: '9822222222', paymentMode: 'COD', orderValue: 900 })
        .expect(200);
      expect(check.body.matchedCustomerOrders).toBe(0);

      // Everything of B's is still there and unchanged.
      expect((await B(request(app).get(`/api/backups/${backupB}`)).expect(200)).body).toBeTruthy();
      const bWorkspaces = (await B(request(app).get('/api/workspaces')).expect(200)).body.workspaces;
      expect(bWorkspaces.map((w: { id: string; name: string }) => w.id)).toContain(wsB);
      expect(bWorkspaces.map((w: { name: string }) => w.name)).not.toContain('Taken over');
      const bKeys = (await B(request(app).get('/api/api-keys')).expect(200)).body.apiKeys;
      expect(bKeys.map((k: { id: string }) => k.id)).toContain(keyBId);
      const bInvites = (await B(request(app).get('/api/team/invitations')).expect(200)).body;
      expect(JSON.stringify(bInvites)).toContain(inviteB);
      const bMembers = (await B(request(app).get('/api/team/members')).expect(200)).body.members;
      expect(bMembers.find((m: { id: string }) => m.id === ownerMemberB).role).toBe('OWNER');
      const bReviews = (await B(request(app).get('/api/reviews')).expect(200)).body;
      expect(JSON.stringify(bReviews)).toContain('B private note');
    });
  });
});
