# Tests to run

## 1. Before deploying (on your computer, Node 24)
Run in the project folder. Every command must finish without errors.

```
npm ci
npm run lint        # TypeScript type check
npm test            # 133 tests, all must pass
npm run build       # creates dist/, no "(!)" warnings
npm run audit:prod  # must say "found 0 vulnerabilities"
```

Just the sign-in / upload tests:
```
npx vitest run src/utils/uploadAccess.test.ts server/uploadAuth.test.ts server/security.auth-rbac.test.ts
```

## 2. After deploying to Vercel (automatic)
```
BASE_URL=https://YOUR-APP.vercel.app npm run smoke
```
(PowerShell: `$env:BASE_URL="https://YOUR-APP.vercel.app"; npm run smoke`)

Every line must say PASS. It checks, among others, that anonymous and
forged-token POSTs to /api/backups, /api/risk/sync-index, /api/alerts/email,
/api/integrations/*/sync and /api/tenants are rejected with 401/403.

## 3. Manual checks (10 minutes)
Signed out (private window):
1. Click "Upload CSV", drag a CSV onto the intake panel, paste rows, and add a single order.
   Each must show "Please sign in to upload..." and open the sign-in box. No data is added.
2. "Load sample data" and the messy-data demo still work without signing in.

Two Google accounts (A and B, two browsers):
3. A uploads `test-data/refund_orders_5000.csv`. Note the order count.
4. B signs in: sees none of A's orders, reviews, notifications or team.
5. A opens an import preview, then signs out before confirming: the preview closes and nothing is imported.
6. In DevTools -> Network, resend one of A's API requests with a made-up `X-Tenant-Id`: must return 403.
7. Open the site on a phone: landing page, sign-in and dashboard are usable.
