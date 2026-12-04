# RTOIQ — Known Limitations (as of 2026-12-04)

Read with `FINAL_PRELAUNCH_AUDIT.md`. Each item says what is true, who it affects and what to do. "Accepted" means a deliberate trade-off for a controlled beta.

## Verification gaps (things not proven)
| # | Limitation | Impact | Action |
|---|---|---|---|
| V1 | `npm ci`, lint, vitest, build and smoke were **never run** on this branch (no npm registry in the audit sandbox) | Breakages in lint/build/new tests undetected | Run CI before merge (gate) |
| V1b | CI never got past the Gitleaks step: a token-permission error on PRs (fixed in `ci.yml`) and a real `generic-api-key` hit on test fixtures (fixed + `.gitleaksignore`, see audit F15). Neither fix has run on GitHub yet | CI red or unproven | Re-run CI; check Gitleaks passes and that `npm ci`/lint/test/build actually execute |
| V2 | HTTP routes, auth/OWNER checks, billing UI, `/api/health/ready` 503 and cron authentication were not exercised | Route-level regressions possible | Staging plan T1–T14, L1–L2 |
| V3 | Real Razorpay (test or live), real email delivery, Vercel crons and the GitHub worker workflow were not run | Integration behaviour unproven | Staging plan B*, L*, W* |
| V4 | Cross-tenant tests were run at **DB** level only | A missing `tenantId` filter in app code would not be caught | Staging T12; code-review rule |
| V5 | Postgres claim query for webhooks was read, not run with concurrent workers | Concurrency edge cases untested | Staging W7, W8 |

## Product and abuse limitations
| # | Limitation | Impact | Status |
|---|---|---|---|
| A1 | GSTIN is format/checksum-validated only; never checked against the GST portal. It is a **soft** claim and cannot block anyone | Cannot use GSTIN to prevent repeat trials | Accepted; real verification needs a paid GSP API (needs your approval) |
| A2 | "Proven storefront" = a working API token completed a sync. It proves control, not legal ownership | Someone with a store's token could use it | Accepted |
| A3 | Anyone can create new Google accounts, new tenants and free dev stores to get repeat trials | Some free-trial abuse is possible | Accepted for beta; watch `kpi_trial_funnel` and claims |
| A4 | Dropping `TRIAL_CLAIM_HMAC_KEY_PREVIOUS` (or losing the key) reopens trials for older claims | Repeat trials | Procedure in `TRIAL_LIFECYCLE.md`; no re-keying job |
| A5 | The trial gives full PRO access to merchants with at most one proven store; no per-trial usage cap beyond plan limits | Cost exposure if abused | Monitor usage KPI |
| A6 | Deleted organisations are counted as `deleted_before_outcome` — their trial result is unknown | Slight uncertainty in conversion rate | Reported as its own bucket |

## Operations limitations
| # | Limitation | Impact | Mitigation |
|---|---|---|---|
| O1 | Webhook worker is triggered by GitHub Actions every 5 minutes (best effort, may be delayed/skipped) and by an in-process loop only on long-running hosts | Events can wait minutes; GitHub may pause schedules on inactive repos | Paid scheduler or always-on worker before volume grows |
| O2 | Sequential processing: capacity is roughly (events per second) × (budget seconds) per trigger | Backlog under bursts | Tune `WEBHOOK_WORKER_BATCH_LIMIT`/`BUDGET_MS`; measure in W4 |
| O3 | A process crash mid-job does not advance the retry counter | A crash-inducing payload could repeat | Dead-letter alerting (beta plan) |
| O4 | No automatic alert on dead-letter growth, failed emails or cron failure | Silent failures | Uptime monitor on `/api/health`, Sentry, weekly review |
| O5 | `assertProductionStartupConfig` runs in tests; at runtime a missing variable is named in startup logs, makes `/api/health/ready` return 503 and makes cron routes return 503, rather than refusing to boot | App could serve traffic while misconfigured | External uptime monitor; Docker health check marks container unhealthy |
| O6 | Vercel Hobby cron/function limits | Billing reminders and worker may be limited | Check plan; upgrade if needed |
| O7 | Backups: provider-level backups/PITR depend on your Supabase plan; the in-app backup feature was not exercised; restore was proven only with `pg_dump`/`pg_restore` | Recovery objectives unproven | Staging D1 and a documented restore drill |
| O8 | Runtime DB role is the owner (RLS bypassed); isolation depends on application scoping | See audit F10 | Code review; consider a non-owner API role later |

## Data and legal limitations
| # | Limitation | Impact | Action |
|---|---|---|---|
| L1 | `src/legal/*.md` are **drafts** (visible banner). RTOIQ must **not** be described as legally compliant with DPDP, GDPR, GST or any other regime until counsel signs off | Legal exposure | Counsel review (`LEGAL_REVIEW_CHECKLIST.md`) |
| L2 | `trial_claims` (hashed owner/store/GSTIN keys) and `trial_events` are retained after an organisation is deleted, for abuse prevention and KPI integrity | Must be disclosed; no automatic expiry | Counsel to set the retention period, then add a purge job |
| L3 | Buyer data access/deletion is a **manual SOP** | Slow or error-prone at volume | Exercise it in staging; automate only if request volume demands |
| L4 | Password policy and MFA enrolment rules live in the Firebase console, not in the repo | Unverified here | Check console settings |
| L5 | Subprocessor list, DPA and breach-response timelines depend on counsel's decisions and your actual vendors | Documents may not match reality | Review against the vendor list |

## Out of scope by instruction
No feature expansion, redesign, production deployment, production migration or environment change was made. Marketing claims, pricing, SEO pages and the dashboard UI were not reviewed.
