# RTOIQ — Six-Month Controlled Beta Plan

**Scope rule:** monitoring and feedback only. **No new features** for six months unless a defect, a security issue or a legal requirement forces a change. Everything below is operational. Dates assume launch day = D0; adjust when you actually launch.

## 1. Cohort and guard rails
- Invite-only, started in waves (suggested: 10 → 25 → 50 → open), moving to the next wave only after two clean weeks.
- 14-day PRO trial, no card, auto-downgrade to FREE, no data deletion at expiry.
- Stop rules (pause new invitations immediately): any confirmed cross-tenant data exposure; a billing error that charges a merchant incorrectly; webhook dead-letters growing for 24 h; a security incident.

## 2. Weekly operating rhythm
| Day | Task | Where |
|---|---|---|
| Mon | Open `kpi_trial_funnel`, `kpi_subscription_status`, `kpi_tenant_usage_monthly`, `kpi_order_outcomes_by_tenant` (Supabase SQL editor, owner role only); record the numbers in a sheet | `docs/KPI_DASHBOARD_REQUIREMENTS.md` |
| Mon | Health: `/api/health/ready` 200 over the past 7 days; scheduled-job run history (GitHub Actions, Vercel); email delivery failures | |
| Wed | Dead-letter list and failed webhook events; clear or fix root causes | `/api/integrations/dead-letter` |
| Wed | Support inbox and feedback calls (2 merchants/week) | |
| Fri | Review audit log for unusual activity (role changes, exports, deletions); review trial-claim conflicts (blocked repeat trials) | |

## 3. KPIs and thresholds
| KPI | Source | Healthy | Investigate if |
|---|---|---|---|
| Trial activations per week | `kpi_trial_funnel.trials_activated` | steady or rising | drop > 30 % week on week |
| Trial → paid conversion | `converted_to_paid / trials_activated` for cohorts ≥ 15 days old | set your own target after wave 1 (no benchmark is assumed here) | falls for 3 weeks |
| Trials ended unconverted | `expired_unconverted` | — | high with low usage → onboarding problem |
| Deleted before outcome | `deleted_before_outcome` | small | rising → why are merchants deleting? |
| Activation depth | `kpi_tenant_usage_monthly` (orders analysed per tenant) | most trialists analyse orders in week 1 | many with zero usage |
| Failed payments in trial or at upgrade | payment events | 0 unexplained | any |
| Webhook backlog and dead-letters | webhook events table | backlog clears each run; 0 dead-letters | any new dead-letter |
| Support requests per active merchant | support inbox | — | repeated themes |
| **Not measured yet (no data captured):** risk-flag overrides, COD confirmation outcomes, false-positive rate | see KPI requirements | decide whether to start capturing from month 2 (a data decision, not a feature expansion) | |

## 4. Feedback collection
- Day-3 and day-10 check-ins by email (templates in your own words; no automation required).
- Exit question for every non-converting merchant: one free-text reason.
- Keep a single sheet: date, merchant, theme, severity, action, owner. Review monthly and classify as **defect / docs / later-idea**; ideas wait until month 6.

## 5. Monthly milestones
| Month | Goal | Exit check |
|---|---|---|
| 0 (pre-launch) | Staging plan complete, CI green, counsel engaged, monitors in place | Final audit conditions all ticked |
| 1 | Waves 1–2; verify trial emails land (not spam) and cron runs | Zero Sev-1; conversion data from first cohorts |
| 2 | Review dead-letters, rate limits and abuse patterns; tune limits only | Written tuning notes |
| 3 | Counsel-reviewed legal documents published; retention period for trial records decided and a purge job scheduled | Legal sign-off recorded |
| 4 | Restore drill: restore latest backup to a scratch DB and sign in | Timed, documented |
| 5 | Secret rotation drill (`CRON_SECRET`, `ENCRYPTION_KEY` per `SECRET_ROTATION.md`; **keep** old HMAC key as `PREVIOUS`) | Passed with no downtime |
| 6 | Decision review: convert beta learnings into a roadmap, decide pricing and whether to expand | Written go/no-go |

## 6. Incident handling
Follow `docs/INCIDENT_RESPONSE.md`. Keep a log of every incident (time, impact, cause, fix). Personal-data incidents: involve counsel immediately; do not state legal conclusions publicly.

## 7. What is explicitly deferred
Automated buyer-data requests, GSTIN verification via a GSP API, a non-owner database role, a dedicated queue/worker service, re-keying job for trial claims, and anything on the product roadmap.
