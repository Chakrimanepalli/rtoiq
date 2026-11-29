# Free beta launch checklist (Vercel)

Do these in order. Stop and fix if any step fails.

## A. On your computer (needs Node 22+)
```
npm ci
npm run lint        # type check, must print no errors
npm test            # all tests must pass
npm run build       # must finish and create dist/
npm run audit:prod  # no HIGH findings in production packages
```

## B. Database (Supabase / Neon)
Run every file in `supabase/migrations/` in name order. The last one is `202611290001_security_hardening.sql`.
Check: in Supabase -> Table editor, every table in `public` shows "RLS enabled".

## C. Firebase
1. Authentication -> Sign-in method: enable Google (and Email if you use it).
2. Authentication -> Settings -> Authorized domains: add your Vercel domain.
3. Deploy `firestore.rules` (Firestore -> Rules -> paste -> Publish).
4. Google Cloud Console -> APIs & Services -> Credentials -> your Browser key -> restrict to your domain (HTTP referrers).

## D. Vercel environment variables
Follow `VERCEL_SETUP.md` section 1. For a free beta use `RTOIQ_OPEN_ACCESS=true`.
Generate secrets with `openssl rand -hex 32` (use a different value for ENCRYPTION_KEY and CRON_SECRET).
First beta tip: if App Check is not set up yet, leave `REQUIRE_APP_CHECK=false` and turn it on later.

## E. After deploy: automatic checks
```
BASE_URL=https://YOUR-APP.vercel.app npm run smoke
```
Every line must say PASS.

## F. Manual checks (10 minutes, most important)
Use two different Google accounts in two browsers (or one normal + one private window).
1. Account A: upload the sample CSV. Note the order count and one order ID.
2. Account B: sign in. It must show NO orders, reviews, notifications or team members from A.
3. Account B: upload a different CSV. Account A must still show only its own data (refresh both).
4. Account A: sign out, then sign in as B in the same window. No A data may appear.
5. Account A: copy a request in browser DevTools -> Network, change the `X-Tenant-Id` header to a made-up id, resend. Must return 403.
6. Account B: delete the account (Settings). Account A must be unaffected.
7. Upload a file with 30,000 rows. The app must stop at its limit and say so, not crash.
8. Open the site on a phone. Landing page, sign in and dashboard must be usable.
9. Check Terms, Privacy and Contact pages open and show real details.

## G. Watch costs for the first week
Set usage/billing alerts on Vercel, Supabase and Firebase. Check them daily.

## Build log notes (Vercel)
- `ERESOLVE overriding peer dependency`: fixed. The unused `eslint` and `@firebase/eslint-plugin-security-rules` packages (they wanted TypeScript < 6.1) were removed. Nothing ran them; type checking is `npm run lint` (tsc).
- `npm ci` failing with "package.json and package-lock.json are not in sync": fixed. The lock file was regenerated.
- `Some chunks are larger than 500 kB`: fixed. Firebase, React, charts and PDF libraries are now separate cached chunks (`vite.config.ts`). The analytics web worker (about 840 kB) runs off the main thread, so the warning limit is 900 kB.
- `EBADENGINE`: only shows locally if your Node is not 24.x. Vercel and CI use Node 24.
- `install-scripts ... not yet covered by allowScripts`: harmless npm notice.
- `TS2688 Cannot find type definition file`: tsconfig points at `node_modules/@types` and `@types/node` is a dependency, so Vercel's function compile finds it.
- `.vercelignore` keeps test data, docs and Docker files out of the deployment.

## Uploads
Only signed-in accounts can upload CSVs, drag-and-drop files, paste orders or add single orders. This is enforced in `src/utils/uploadAccess.ts` (used by `requireSignedInToUpload` and the import confirm step in `App.tsx`) and now applies even when `VITE_PUBLIC_DEMO=true`. Anonymous visitors can still explore the built-in sample data and the messy-data demo. On the server every write route requires a valid Firebase token (`server/uploadAuth.test.ts`), and Firestore rules require `ownerId == auth.uid`.
