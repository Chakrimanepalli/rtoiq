# Six-Month KPI Dashboard Requirements

Views in `supabase/migrations/202612040002_kpi_views.sql` (operator-only, aggregate, no PII). Read them with the service/owner role in Supabase SQL editor or Metabase; they are revoked from anon/authenticated.

| KPI | Source | Status |
|---|---|---|
| Trial activations, weekly cohort | `kpi_trial_funnel` (built from `trial_events`; survives organisation deletion) | Available after migration `202612040003` |
| Trial → paid conversion | `kpi_trial_funnel.converted_to_paid` | Available |
| Active merchants / month | `kpi_tenant_usage_monthly` | Available |
| Subscription status mix | `kpi_subscription_status` | Available |
| Orders analysed / risk checks | `usage_records` via view | Available |
| Delivered / RTO / Returned, COD RTO | `kpi_order_outcomes_by_tenant` | Available **only if merchants import or sync real outcomes**; otherwise blank |
| Feature usage (alerts, backups, webhooks) | `usage_records` counters | Partial (counts only; no per-feature funnel) |
| Risk flags raised | not stored per order | **Needs data capture** (persist risk band/score per order or event) |
| Merchant overrides of a flag | not captured | **Needs data capture** (event on action: held / confirmed / overridden) |
| COD confirmation (WhatsApp/call) result | not captured | **Needs data capture** (CSV-export flow gives no feedback) |
| False-positive rate | needs flag + final outcome | **Not computable yet** |
| Support requests | not captured | **Needs a source** (support inbox tag or a support form table) |

## No RTO-reduction claims
Do not publish "RTOIQ reduces RTO by X%" until all of these hold:
1. A pre-RTOIQ baseline RTO rate per merchant (at least 60-90 days of history, imported at onboarding).
2. Reliable final delivery outcomes for flagged and unflagged orders.
3. A comparison that controls for seasonality and mix (same merchant before/after, or flagged-and-actioned vs flagged-and-ignored).
4. Minimum sample size per merchant (suggest 500+ COD orders) and reporting of confidence intervals.
Until then, describe results as "RTO rate observed" and "risk-flagged share", not as causal reduction.

## Suggested additive capture (post-launch, small)
- `risk_decisions(tenant_id, workspace_id, order_ref, risk_band, risk_score, scored_at, action, action_at, final_status, final_status_at)`.
- A one-click "Was this flag useful?" control for merchants.
- A support-request tag in your inbox; review monthly.

## Review cadence
Weekly: activations, active merchants, conversion. Monthly: outcome coverage %, RTO trend per merchant, feedback themes. Month 6: go/no-go for pricing and for any outcome claims.
