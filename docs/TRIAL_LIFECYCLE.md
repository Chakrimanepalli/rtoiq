# RTOIQ 14-Day Free Trial: Lifecycle

Status: implemented, **not yet executed under vitest/CI** (see `docs/audit/PRELAUNCH_REMEDIATION_REPORT.md`). Logic was exercised with a plain-Node script against the in-memory store only.

## Rules
| Rule | Implementation |
|---|---|
| 14 calendar days, UTC | `buildTrialWindow()` in `server/trial.ts`; start and end stored as UTC ISO in `subscriptions.current_period_start/end` |
| No credit card, no auto-charge | Trial row has status `TRIALING`, no provider subscription id. Nothing renews; no Razorpay call is made |
| Full core feature access | Trial plan is `PRO` (`TRIAL_PLAN_ID`) |
| One trial per organisation | Marker `notices_sent.trial_started` (atomic) **plus** `trial_claims` table of HMAC-hashed keys: tenant id, owner Firebase uid, GSTIN, store host. Any key already held by a different tenant blocks the trial |
| Not email-only | Start requires a **valid GSTIN** in billing profile (format and checksum) or a **connected storefront**; email is never an identity key |
| Server-side enforcement | `computeEntitlementsSnapshot` treats `TRIALING` as FREE once `current_period_end <= now`, regardless of client or cron timing |
| No duplicate activation | 409 if already trialing, already used, on a paid plan; concurrent requests resolved by the atomic marker |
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
- GSTIN is format/checksum validated, **not** verified against the GST portal; a determined abuser can invent a valid-format GSTIN. Real verification needs a GSP API (paid, needs your approval).
- Store host is as typed by the merchant; ownership of the Shopify store is not proven.
- Different GSTIN plus different store plus different Google account bypasses the check. That is accepted residual abuse for a free trial.
- Failed-payment and checkout flows for trial → paid use the existing checkout; they were not changed and were not run here.

## Manual test script (staging)
1. New account, no GSTIN → Start trial → expect 422 message.
2. Save a valid GSTIN → Start → expect PRO, 14 days left.
3. Start again → 409. Second account with same GSTIN → 409.
4. Set `current_period_end` to 6 days ahead on the staging row, run `/api/cron/billing-maintenance` with the secret → day-7 email once; run again → none.
5. Set `current_period_end` in the past → open dashboard (lazy downgrade to FREE) and run cron → one "ended" email; confirm orders still visible/exportable.
6. Upgrade through checkout from FREE after expiry → ACTIVE paid.
