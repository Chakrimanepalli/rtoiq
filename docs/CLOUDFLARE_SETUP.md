# Hosting RTOIQ on Cloudflare Workers (free plan)

RTOIQ runs on Cloudflare Workers with Static Assets: `dist/` is served as static
files, and `/api/*` plus `/.well-known/*` run the same Express app as Vercel
(`worker/index.ts`). `wrangler.jsonc` replaces `vercel.json`:

| Vercel | Cloudflare |
| --- | --- |
| `api/index.ts` function | `worker/index.ts` (Express via `cloudflare:node`) |
| rewrites, `cleanUrls` | `assets.not_found_handling` / `html_handling` |
| `headers` | `public/_headers` (static pages) + helmet (API) |
| `crons` | `triggers.crons` (same two schedules, same `/api/cron/*` routes) |

## 1. Connect the repo (Workers Builds)

1. Cloudflare dashboard → Workers & Pages → Create → Import a repository → pick `rtoiq`.
2. Build command: `npm run build`. Deploy command: `npx wrangler deploy`.
   Non-production branch deploy command: `npx wrangler versions upload`.
3. Production branch: `main`.

## 2. Copy settings from Vercel (names only, values from Vercel's dashboard)

**Build variables** (Settings → Build → Variables and secrets; Vite bakes these in at build time):
`VITE_PUBLIC_DEMO`, `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`,
`VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID`,
`VITE_FIREBASE_FIRESTORE_DATABASE_ID`, `VITE_FIREBASE_APP_CHECK_SITE_KEY`, `VITE_FIREBASE_APP_CHECK_ENTERPRISE`,
`VITE_GOOGLE_TAG_ID`.

**Runtime variables** (Settings → Variables and secrets; use type *Secret* for keys and passwords):
every other variable set in Vercel, for example `APP_ENV`, `NODE_ENV`, `RTOIQ_OPEN_ACCESS`,
`PUBLIC_APP_URL`, `CORS_ALLOWED_ORIGINS`, `DATABASE_URL`, `DATABASE_SSL`, `ENCRYPTION_KEY` (and the
other `ENCRYPTION_*`), `CRON_SECRET`, `SECURITY_CONTACT_EMAIL`, `FIREBASE_PROJECT_ID`,
`FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, `REQUIRE_APP_CHECK`, `RAZORPAY_*`, `SELLER_*`,
`GST_RATE_PERCENT`, `INVOICE_PREFIX`, `REQUIRE_WEBHOOK_SECRETS`, `RESEND_API_KEY`, `ALERT_FROM_EMAIL`,
`SMTP_*`, connector tokens (`SHOPIFY_*`, `WOOCOMMERCE_*`, `SHIPROCKET_WEBHOOK_TOKEN`, `DELHIVERY_WEBHOOK_TOKEN`).
`RTOIQ_RUNTIME=cloudflare` is already set in `wrangler.jsonc`. Leave `PORT`, `REDIS_URL`,
`WEBHOOK_WORKER_*` unset.

## 3. Test on the preview address

1. After the first build, open `https://rtoiq.<your-subdomain>.workers.dev`.
2. While testing, add that address to `CORS_ALLOWED_ORIGINS`, to Firebase Auth → Settings →
   Authorized domains, and to the App Check / reCAPTCHA key's domains, or sign-in will fail there.
3. Check: homepage, `/api/health`, sign in, upload a sample CSV, open a report.
4. Logs: Worker → Observability. Cron runs: Worker → Settings → Trigger events.

## 4. Point rtoiq.com at Cloudflare (last step)

Workers custom domains need the domain's DNS on Cloudflare.
1. If rtoiq.com's DNS is not on Cloudflare yet: Add a domain (Free plan), check every imported
   record (mail MX/TXT especially), then change the nameservers at the registrar.
2. Worker → Settings → Domains & Routes → Add → Custom domain → `rtoiq.com` (and `www.rtoiq.com`).
3. Set `PUBLIC_APP_URL` / `CORS_ALLOWED_ORIGINS` back to the real domain.
4. Update webhook URLs only if they used a Vercel address (Razorpay, Shopify, couriers).
5. Keep the Vercel project until rtoiq.com has worked on Cloudflare for a few days.

## Limits and notes

- Free plan: 100,000 requests/day, 10 ms CPU per request, 3 MB compressed Worker (this one is about 2.5 MB).
  Very large CSV uploads or invoice PDFs may hit the CPU limit; Workers Paid ($5/month) raises it.
- Database: each query opens its own connection on Workers (`maxUses: 1`). For faster queries,
  Cloudflare Hyperdrive (free tier) can sit in front of Supabase later.
- Realtime uses the in-memory bus (as on Vercel), not Postgres LISTEN.
- Firestore erasure uses the Firestore REST API on Workers (the gRPC client cannot run there).
- Vercel Web Analytics does not work off Vercel; Google tag still does.
- Local run: `npm run cf:dev` (put test values in `.dev.vars`, which is git-ignored).
