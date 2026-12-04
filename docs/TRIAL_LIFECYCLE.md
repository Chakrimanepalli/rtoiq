# RTOIQ 14-Day Free Trial: Lifecycle

Status: implemented, **not yet executed under vitest/CI** (see `docs/audit/PRELAUNCH_REMEDIATION_REPORT.md`). Logic was exercised with a plain-Node script against the in-memory store only.

## Rules
| Rule | Implementation |
|---|---|
| 14 calendar days, UTC | `buildTrialWindow()` in `server/trial.ts`; start and end stored as UTC ISO in `subscriptions.current_period_start/end` |
| No credit card, no auto-charge | Trial row has status `TRIALING`, no provider subscription id. Nothing renews; no Razorpay call is made |
| Full core feature access | Trial plan is `PRO` (`TRIAL_PLAN_ID`) |
| One trial per organisation | Marker `notices_sent.trial_started` **plus** `trial_claims` table of HMAC-hashed keys. **Hard claims** (block the start if held by another tenant): tenant id, owner Firebase uid, and each *proven* storefront host. **Soft claim** (recorded if free, never blocks): GSTIN, because a typed GSTIN cannot be proven and is public, so treating it as a block would let anyone lock a real organisation out of its trial. Marker, claims and the TRIALING subscription are written in **one database transaction** (`store.startTrial`) |
| Not email-only | Start requires a **proven storefront**: an ACTIVE Shopify or WooCommerce integration whose token completed an authenticated sync (`lastSyncedAt` set). That timestamp is cleared whenever the store host or credentials are changed, so proof cannot be carried to another host. Courier integrations never count. Email and a typed GSTIN are never sufficient |
| Server-side enforcement | `computeEntitlementsSnapshot` treats `TRIALING` as FREE once `current_period_end <= now`, regardless of client or cron timing |
| No duplicate activation | 409 if already trialing, already used, on a paid plan. The tenant's subscription row is locked (`SELECT ... FOR UPDATE`) inside the start transaction, so concurrent requests serialise and exactly one wins |
| Reminders | Day 7, 12, 14 (sent at 6d, 11d, 13d elapsed), each once, via `notices_sent` idempotency; only the latest due reminder is emailed if the job was down |
| Day 15 downgrade | `runBillingMaintenance` moves to `FREE/EXPIRED` and sends one "trial ended" email. Lazy downgrade on any read covers cron outages |
| No data deletion at expiry | No delete path is touched. Free-plan limits apply to new activity; existing data remains and is exportable. Retention per `DATA_RETENTION.md` |
| Clear upgrade | Billing panel shows days left and "Manage Plans & Upgrade"; the ended email links to billing |

## API
- `GET /api/billing/trial`: eligibility, days left, whether org identity is missing.
- `POST /api/billing/trial/start`: OWNER only. 201 on success; 409 `TRIAL_ACTIVE | TRIAL_ALREADY_USED | TRIAL_NOT_ELIGIBLE | TRIAL_NOT_APPLICABLE`; 422 `ORGANISATION_IDENTITY_REQUIRED`.
- Disabled while `RTOIQ_OPEN_ACCESS=true` (open-access has no billing).

## Data
- Migration `202612040001_trial_claims.sql`: `trial_claims(claim_key PK, tenant_id, claimed_at)`. No FK so a deleted tenant cannot re-trial. RLS on, no policies, anon/authenticated revoked. Only hashes stored.
- Legal: retaining hashed claim keys after account deletion is an anti-abuse retention; list it in the Privacy Policy and get counsel's view.

## Known limitations (honest)
- GSTIN is format/checksum validated only and is **not** an identity gate (soft claim). Verifying it against the GST portal needs a paid GSP API (needs your approval).
- Storefront proof means "a working API token for that store was presented". Someone holding a store's valid token is, in practice, its operator, but this is not a legal ownership check.
- A new store + new Google account + new tenant bypasses the check. That is accepted residual abuse for a free trial.
- Trial starts are also written to `trial_events` (no PII, no FK) so KPI cohorts survive organisation deletion; `trial_claims` and `trial_events` rows are retained after deletion (disclose in the privacy policy).
- Failed-payment and checkout flows for trial → paid use the existing checkout; they were not changed and were not run here.

## Manual test script (staging)
1. New account, no connected store → Start trial → expect 422 `STOREFRONT_VERIFICATION_REQUIRED`. Saving a GSTIN alone must not change this.
2. Connect a Shopify/WooCommerce **test** store, run one successful sync → Start → expect PRO, 14 days left.
3. Start again → 409. Second account proving the same store → 409. Second account that only typed the same GSTIN but proves its own store → 201.
4. Set `current_period_end` to 6 days ahead on the staging row, run `/api/cron/billing-maintenance` with the secret → day-7 email once; run again → none.
5. Set `current_period_end` in the past → open dashboard (lazy downgrade to FREE) and run cron → one "ended" email; confirm orders still visible/exportable.
6. Upgrade through checkout from FREE after expiry → ACTIVE paid.


## Atomic start (review of commit 4d6af73, finding 3)
`POST /api/billing/trial/start` calls `store.startTrial()` once. In Postgres (`server/trialStartPg.ts`) the steps run in a single transaction: lock subscription row, check eligibility, reserve claims (sorted insert so concurrent starts cannot deadlock), switch to TRIALING and write the marker. Any rejection or error rolls everything back, so a failed start can never leave claims reserved or a marker burned. One automatic retry covers deadlock (`40P01`) and serialisation (`40001`) errors. The audit-log write happens after commit and is best-effort. The memory store (tests/dev) restores a snapshot on error.

## Key (`TRIAL_CLAIM_HMAC_KEY`) and rotation (finding 4)
- Required (>= 32 chars) when `RTOIQ_OPEN_ACCESS=false`; production startup fails without it; at runtime a missing key returns 503 `TRIAL_UNAVAILABLE` and `GET /api/billing/trial` reports `trialsEnabled:false`. There is no hardcoded fallback.
- New claims are written with the current key. Lookups check the current key, every key in `TRIAL_CLAIM_HMAC_KEY_PREVIOUS`, and `ENCRYPTION_KEY` / `ENCRYPTION_KEY_PREVIOUS` (what `4d6af73` used), so earlier claims keep blocking repeat trials.
- **Rotate:** (1) generate K2 with `openssl rand -hex 32`; (2) set `TRIAL_CLAIM_HMAC_KEY=K2` and `TRIAL_CLAIM_HMAC_KEY_PREVIOUS=K1[,older...]`; (3) redeploy and run one test start in staging. (4) Keep K1 listed as long as claims written under it should count. Claims are one-way hashes, so they cannot be re-hashed to K2; **removing a previous key silently reopens trials for every identity claimed under it.** Never delete a key you have used.
- If the key is lost, claims written under it can no longer match; treat that as a reset of the abuse-prevention history and decide deliberately.

## Releasing a claim (support/operator)
A claim can be wrong (e.g. a store that changed hands). To release it after verifying the real owner: run `TRIAL_CLAIM_HMAC_KEY=... node --experimental-strip-types scripts/dev/hashTrialClaim.mts store <store-host>`, then in the Supabase SQL editor `DELETE FROM public.trial_claims WHERE claim_key IN (<printed hashes>)`. Record who/when/why in your request register.

## Payments during a trial
`payment.failed`, `subscription.pending`, `subscription.halted`, `subscription.cancelled/completed` webhooks arriving while a tenant is TRIALING are recorded but leave the trial untouched (no grace window, no early downgrade). A successful payment (`authenticated`, `charged`, `captured`, `order.paid`) replaces the trial as before. Non-trial subscriptions are unchanged.

## Email failures
Trial reminder and ended emails release their idempotency marker when the provider reports a failed delivery (or the send throws), so the next maintenance run retries; an unconfigured provider is not retried. One tenant's error no longer stops the run (`summary.trial.errors`). Other billing notices keep their original at-most-once behaviour.

## Verification status
See `docs/audit/COMMIT_REVIEW_4d6af73.md` for the exact commands run and results.
