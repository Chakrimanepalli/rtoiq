# RTOIQ QA audit

Synthetic data only. Production Firebase was not deployed or modified. The live site at https://refund-analyser.vercel.app/ is the previous build and does not include these fixes until this branch is merged and deployed.

## Verdict

**NOT READY FOR PRODUCTION** as a signed-in Firebase product. The public demo (files stay in the browser, `VITE_PUBLIC_DEMO` not set to `false`) is safe to deploy after this branch is merged, with the limits below.

Reasons that are fixed in this branch:

- Sales (GMV) now include every accepted order, including orders above ₹1 crore. Those orders are flagged on the dashboard and kept at the original amount in exports and cloud saves.
- Refunded order value uses one sum: every order with `refund_flag`, on the Order Summary and the Sales & Returns Summary.
- Returns & RTO value no longer adds cancelled orders.
- “COD RTO orders avoidable” counts real RTO orders only, and is no longer larger than the RTO count.
- The recent-sales percent ignores statistical outlier orders and says how many were left out of that percent. Those orders stay in GMV.
- Cloud save writes every order in batches of 500. It does not keep only 150 rows, does not cap values at ₹1 crore, and does not invent customer ids, dates, phones, addresses, or pincodes.
- The Firebase web API key is no longer in `firebase-applet-config.json`. Non-demo mode reads `VITE_FIREBASE_*` and does not start Firebase when those values are empty.
- `@grpc/grpc-js` is pinned to 1.14.7. That removed the Firebase high-severity audit findings (15 high to 11 high).

Reasons that still block a production launch:

- The previous API key was in git history. Rotate it in the Firebase console before setting `VITE_PUBLIC_DEMO=false`. This change cannot do that rotation.
- 11 high `npm audit` findings remain. They are `picomatch` ReDoS through Vite, Vitest, and the TypeScript ESLint toolchain. npm reports no patched `picomatch` release. Downgrading Vite from 8 to 6 is the only suggested “fix” and would not remove an unfixed `picomatch`.
- Of 50 ground-truth “serial COD RTO” buyers, 8 have a repeated refusal in the file (3 or more RTOs, or at least 60% of 3 or more COD orders). The other 42 have 0–2 RTOs. Flagging every buyer with one refusal also flags 328 normal buyers on the clean 10k file, so the rule stays strict.
- On the messy 10k file, 100 order ids have two valid but different rows. The earliest valid row is kept so the book is complete, and the dashboard states the conflict count. 47 of those earliest rows are the altered copy. There is no field in the file that identifies the original row, and latest-date is not used.

## (A) QA table

| Test ID | Module | Scenario | Expected | Actual | Result | Evidence | Severity | Fix |
|---|---|---|---|---|---|---|---|---|
| S1-GMV | Sales | Orders above ₹1 crore | Included in GMV at full value and flagged | Adversarial GMV ₹14,00,25,356 matches the oracle | PASS | `replay_final` adversarial `gmv` | Critical | `orderGmvValue` never zeroes a valid amount |
| S1-REFUND | Sales | Refund total | Same sum on both panels | Clean refund ₹11,26,329 matches the oracle | PASS | clean replay `refund` | Critical | Analyst cohort uses every `refund_flag` |
| S1-CLOUD | Persistence | 600 orders including ₹11 crore | All rows, original value, no invented ids | Unit test of `prepareCloudOrderSync` | PASS | `qaAudit.regression.test.ts` | Critical | Batches of 500, no `Math.min` |
| S1-KEY | Security | Repo must not contain the live web API key | Empty config, env only | `firebase-applet-config.json` apiKey is `""`; `dist/` has no `AIza` | PASS | key grep after build | High | Env-only Firebase init |
| S2-RTO | Savings | Avoidable RTO count | Not larger than actual RTO | Clean 1,060 avoidable vs 1,799 RTO | PASS | clean replay | High | Count is RTO status only; cutoff uses the rule score |
| S2-LABEL | Risk | Heuristic score | Not shown as a probability | Export column `rto_heuristic_score`; UI says heuristic score | PASS | export test | High | Labels only; the number is still a rank |
| S2-SERIAL | Risk | Serial COD RTO segment | Buyers with repeated refusals flagged; families not | 8/50 serial, 3/60 family phones, 2/98 shared addresses | PASS for the rule; the other 42 serial labels have no repeated refusal | clean replay segments | High | Left strict on purpose |
| S3-DUP | Import | Conflicting order ids | One deterministic row per id, conflict reported, invalid row cannot block a valid one | Earliest valid row kept; conflicts counted; negative first row does not block `D1` | PASS | regression test and messy `rowsAccepted` 9,967 | High | Default policy `keep_first` |
| S3-CANCEL | Sales | Returns & RTO | Excludes cancelled value | Footer uses returns + RTO only | PASS | cohort component | Medium | Cancelled is its own line |
| S3-TREND | Profit | Outlier trend | One crore order must not print “Up 286%” | Adversarial trend −2.61% with 59 outliers excluded from the percent | PASS | adversarial replay `trendNet` | Medium | IQR fence, disclosed |
| S4-PIN | Pincodes | 2, 9, and 10 orders | Not called high-RTO | Alert and count require 30 orders | PASS | regression test | Medium | `MIN_PINCODE_SAMPLE` |
| S4-PDF | Export | Top customers | Says top N of total | Caption `top {n} of {total}` | PASS | `buildRiskSummaryPdfTableSpec` | Low | Caption added |
| S4-CASE | Export | Original text | Address case kept; flags `yes`/`no` | Regression export contains `Lake Road` and `yes` | PASS | regression test | Medium | Address no longer lowercased on import |
| S4-AUDIT | Import | Blank phone and address | Counted in the dialog | Messy file 17 blank phones, 16 blank addresses | PASS | messy replay | Low | Report fields |
| L-AUDIT | Security | `npm audit` | No high findings | 11 high, all `picomatch` toolchain, no patched release | FAIL | `npm audit` after grpc override | High | grpc pinned; picomatch has no fix |
| L-RULES | Security | Firestore rules emulator | Rules executed in the emulator | Static `firestore.rules.test.ts` passed. Emulator execution was not completed in this run | BLOCKED | vitest rules file | Medium | Rules updated so order value has no ₹1 crore cap and blank customer id / pincode are allowed |
| K-PERF | Pipeline | 1k / 10k / 50k / 100k / 500k | Measured timings | 10k import+score is about 0.4s. Larger sizes were not run in this pass | BLOCKED | replay `ms` for 10k only | Low | Not a launch blocker for 10k |

## (B) Bugs

### Critical

- **GMV dropped orders above ₹1 crore.** `parseStrictOrderValue` set `excludedFromGmv`, and every total used that as zero. Fixed in `riskEngine.ts`, `salesMetrics.ts`, charts, and the cohort panel. Orders stay flagged via `highValueFlag`.
- **Cloud save kept 150 orders and capped value at 1e7.** `App.tsx` `syncOrdersToFirestore`. Fixed by `prepareCloudOrderSync` in `persistence.ts`.

### High

- **Refund panel used a smaller sum than Order Summary.** `AnalystCohortMatrix` ignored refunds on RTO and cancelled orders. It now uses the same refund sum as `analyseOrders`.
- **Avoidable RTO added returns.** `preventedRtoOrdersCount` added return orders and had a fallback that counted every RTO. It is now the count of policy-matched orders whose status is RTO.
- **Live Firebase API key in the repo.** Removed from `firebase-applet-config.json`. Rotate the old key before any non-demo launch.
- **Conflicting duplicates either kept a silent wrong row or dropped both.** Default is now earliest valid row, with the conflict listed and a dashboard notice.

### Medium

- **Returns & RTO included cancelled orders.** The KPI and the cohort footer no longer add cancelled value.
- **Trend swung on outlier rows.** The percent uses orders at or under Q3+3×IQR and states how many were excluded.
- **Tiny pincodes were called high-RTO.** Alerts, the high-RTO count, and the blocklist require 30 orders.
- **Exports lowercased addresses and wrote true/false.** Addresses keep their case. Flags export as `yes` / `no`. Formula cells still get a leading quote.

### Low

- **PDF top 15 had no “of N” label.** The PDF heading now includes it.
- **Blank phone and address had no audit count.** The import dialog prints both.

## (C) Files

- `src/utils/riskEngine.ts` — GMV definition, calibrated score as the default, tie-break by refund value, pincode sample constant, duplicate policy.
- `src/utils/salesMetrics.ts` — shared money, avoidable RTO, robust trend.
- `src/utils/importPipeline.ts` — validate before claiming an order id, earliest-valid conflicts, blank phone/address counts, quarantine reason counts, original address case.
- `src/utils/persistence.ts` — full cloud sync plan and local save without a silent 15,000-row skip.
- `src/utils/exportReports.ts` — yes/no flags, heuristic score column, PDF caption, pincode sample on blocklists.
- `src/utils/datasetAlerts.ts` — high-RTO alerts require 30 orders.
- `src/firebase.ts`, `firebase-applet-config.json`, `.env.example` — no committed API key.
- `firestore.rules` — order value is not capped at ₹1 crore; blank customer id and pincode are allowed.
- `src/App.tsx` and the sales, cohort, review, and import components — labels and the conflict notice.
- `package.json` — `@grpc/grpc-js` override 1.14.7.
- Tests: `src/utils/qaAudit.regression.test.ts` plus updates to the phase 0, phase 1, phase 3, phase 10, and cleaning tests so they expect the new rules instead of the old defects.

## (D) Counts

| Check | Baseline (before edits) | After |
|---|---|---|
| Vitest | 7 files, 34 tests, all passed | 8 files, 42 tests, all passed |
| `tsc --noEmit` | passed | passed |
| eslint | passed | passed |
| `vite build` | passed | passed |
| Clean 10k vs oracle totals | matched, except the panel bugs above | matched on every compared total (orders, GMV, refunds, RTO, COD, prepaid) |
| Adversarial GMV | ₹3,00,25,356 | ₹14,00,25,356 (matches oracle) |
| npm audit high | 15 | 11, no patched picomatch |
| Firestore emulator | not run | BLOCKED |

## (E) What is still not a production sign-off

Do not turn off public demo mode until the old Firebase key is rotated and `VITE_FIREBASE_*` is set in the host, not in git. Do not describe the RTO heuristic score as a probability. Do not expect every “serial COD RTO” label in the synthetic ground truth to be flagged: most of those buyers do not have a repeated refusal in the orders.
