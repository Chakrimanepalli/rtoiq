# Merchant Qualification Rubric

Use this to decide who gets outreach time. Score each prospect twice: **Estimated** (from public signals, before contact) and **Confirmed** (from the merchant, after the interview). Only Confirmed scores count toward the 60-day targets. A public estimate is never treated as verified merchant data.

## Scoring (0–3 per criterion, weighted)

| # | Criterion | Weight | 0 | 1 | 2 | 3 |
|---|---|---|---|---|---|---|
| 1 | Monthly shipments | ×2 | < 300 | 300–999 | 1,000–5,000 | > 5,000 (fit, but may already have analysts) |
| 2 | COD share | ×2 | < 20% | 20–39% | 40–60% | > 60% |
| 3 | Couriers / aggregators | ×2 | 1, no plan to change | 1 aggregator routing to several couriers | 2 | 3+ |
| 4 | RTO pain (in their own words) | ×3 | None mentioned | Mentions, no number | Names a rough number or a specific incident | Has tracked cost or chased a courier dispute |
| 5 | Access to courier reports | ×2 | Cannot export | Can export, unsure of fields | Has CSV with status + courier + pincode | Also has charges and attempt dates |
| 6 | Decision-maker reachable | ×1 | Unknown | Gatekeeper only | Ops head | Founder / owner |
| 7 | Willing to share anonymised data | ×2 | No | Maybe later | Yes, after reading the data notice | Yes, already asked how |
| 8 | Willing to pay | ×3 | Wants free only | Open to "after seeing value" | Accepts ₹2,999 range | Agrees to advance |

Maximum = 51. Exclude any prospect scoring 0 on criterion 3 or 5 (no comparison is possible).

| Total | Action |
|---|---|
| 36–51 | Priority: request interview this week |
| 24–35 | Interview if capacity allows |
| < 24 | Park; note why |

## Fit filters (all should be true before outreach)
- Own-brand D2C (not a marketplace-only reseller).
- Fashion, footwear or accessories first.
- Ships within India, COD offered.
- No in-house data analyst visible (small team, founder-run).

## Recording
Write the Estimated total in `merchant_tracker.csv` `notes` as `est=NN`, and the Confirmed total after interview as `conf=NN`, with which criteria were confirmed by the merchant.
