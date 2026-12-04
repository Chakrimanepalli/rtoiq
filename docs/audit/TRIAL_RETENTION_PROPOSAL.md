# Retention proposal: `trial_claims` and `trial_events`

Status: **proposal + opt-in code on `fix/staging-closure`. Defaults keep everything (no change to current behaviour).** Counsel must confirm the periods before enabling anything.

## Proposed periods
| Table | Contents | Proposed retention | Env var (floor) |
|---|---|---|---|
| `trial_claims` | HMAC-hashed keys (tenant id, owner uid, proven storefront host, GSTIN), tenant UUID, claim time | **24 months** after `claimed_at`, only for organisations that no longer exist. A live organisation keeps its claims. | `TRIAL_CLAIM_RETENTION_DAYS` (min 365) → set 730 |
| `trial_events` | tenant UUID, plan, start/end timestamps (no PII) | **36 months** raw, then purge. Export aggregate KPI rows first. | `TRIAL_EVENT_RETENTION_DAYS` (min 730) → set 1095 |

Values below the floors, zero or non-integers are ignored and logged (`trial.retention.config_ignored`); unset means keep forever.

## Implementation (safe, separate branch)
`server/trialRetention.ts` (parser), `purgeTrialRecords()` on the Postgres store, called from the existing nightly retention job; the in-memory store is a no-op. Deletes only: claims older than the window whose tenant row is gone; events older than the window. No production data was touched. Unit tests (`trialRetention.test.ts`) and a real-PostgreSQL check (`scripts/dev/pgRetentionCheck.mts`: disabled deletes nothing, orphan old claim purged, live-org old claim kept, recent claim kept, old event purged, recent event kept, idempotent second run) pass in CI (run 47388074212).

## Implications
- **Legal (DPDP):** hashed identifiers are pseudonymous personal data, so indefinite retention after deletion is hard to justify under storage limitation and purpose limitation; a fixed anti-abuse window is easier to defend. The Privacy Policy must state the purpose, hashing and period. `trial_events` has no direct identifier but links to a tenant UUID. Needs Indian counsel review (legal documents are still drafts).
- **Operational:** after the window the same store/GSTIN/owner can start another trial. Acceptable only if abuse is low; shorten nothing below 12 months. KPI cohorts older than the window disappear, so export aggregates before enabling `TRIAL_EVENT_RETENTION_DAYS`. The purge runs as the owner role; a restricted role would need grants/policies (see `RUNTIME_ROLE_DESIGN.md`).
- **Debugging/support:** "why was my trial refused" cannot be answered after the window; keep logs of refusals (no raw identifiers) for 90 days. Deleted tenants' claims cannot be inspected without the HMAC key.
- **Rollback:** unset the env vars; purged rows cannot be restored except from backups.

## Not done
No production env var was set and no production row was deleted.
