# 60-Day Execution Plan — RTO Leakage Audit

Goal: **3 merchants who pay** for an RTO Leakage Audit by Day 60, at ₹0 cash spend. Day 1 is the day you send the first outreach batch; fill the `date` column in `60_day_tracker.csv` from that day.

## Targets (all from real merchants; nothing counts until it happens)
| Target | Number |
|---|---|
| Merchant interviews | 20 |
| Interviewees who name RTO/courier loss as a top-three pain, unprompted | ≥ 10 of 20 |
| Usable anonymised datasets | 5 |
| Datasets with usable attempt timestamps **and** charges (needed to keep NDR review in the offer) | ≥ 3 of 5 |
| Pilot audits delivered | 3 |
| Paying merchants | 3 |
| Merchants acting on a finding within 2 weeks | ≥ 1 |
| Pilots with a genuine recurring need for a monthly service | target 2 of 3 (do not push) |

## Phases
| Days | Focus | Daily rhythm |
|---|---|---|
| 1–3 | Build and score 60 prospects; prepare messages. If the audit tool is approved, it is built in parallel on synthetic data. | 2–3 h prospecting |
| 4–28 | Outreach and interviews. 10 new personal messages a day, follow-ups on day 3 and 7, 1–2 interviews a day once booked. Request datasets from qualified, interested merchants. | 1 h messages, 1 h calls, 30 min tracker |
| 15–50 | Audits. Validate each file the day it arrives; deliver within 5 working days of advance + usable data. Walkthrough call for each report. | 2–4 h analysis per audit |
| 51–60 | Collect payments, ask what action was taken, ask for referrals, decide. | |

## Funnel arithmetic (assumptions, to be replaced with your real numbers)
If ~10–15% of personalised messages get a reply and about half of replies agree to a call, 20 interviews need roughly 300 messages. That is 10–15 messages a day for 20–25 days. Adjust on Day 14 using real response rate.

## Weekly review
Every 7 days, fill `weekly_review_template.md` (copy it per week) from `merchant_tracker.csv`, `payment_tracker.csv` and `revenue_tracker.csv`.

## Day-60 decision rule
- **3+ paying merchants** and ≥10/20 pain validation → CONTINUE the audit service; consider monthly reports only for merchants with a recurring need.
- **Fewer than 3 paying merchants** → STOP or MAJOR PIVOT. Do not respond by building more features.
- Pain validated but no one pays → test price/offer change or a different segment once, then decide.

## Not in scope for 60 days
Hosted SaaS launch, dashboards, integrations, AI prediction, customer risk scores, COD blocking.
