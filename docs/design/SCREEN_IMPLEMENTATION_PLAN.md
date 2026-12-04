# RTOIQ Screen Implementation Plan (Stage 2 proposal)

Complexity: **S** ≈ ½ day, **M** ≈ 1–2 days, **L** ≈ 3–5 days of focused work. Estimates assume one developer and include testing; they are rough.
Data: **Live** / **UI-only** / **Blocked** as defined in `INFORMATION_ARCHITECTURE.md`.

## Phase 0 — Foundations (no visual change intended)

| # | Work | Size | Risk |
|---|---|---|---|
| 0.1 | Extract shell (sidebar, top bar, mobile nav) and each tab body from `App.tsx` into `src/app/` screen components. Pure move, props/state unchanged. | L | High (7k-line file). Mitigation: move one tab per commit, run `npm run lint` + `npm test` after each. |
| 0.2 | History-API router (`/app/...`), tab state derived from URL, legacy default still Overview. | M | Medium: SPA rewrites must cover new paths (check `vercel.json`/server; raise before changing). |
| 0.3 | Tokens in `index.css` + `@theme`, Inter font swap. | S | Low |
| 0.4 | Shared primitives: Button, Input, Select, Card, KpiTile, Badge, Dialog, Drawer, Tooltip, Toast, EmptyState, Skeleton, ErrorState, DataTable (wraps existing sort/paging). | L | Low–medium |

## Phase 1 — Shell and navigation

| Screen | Content | Data | Size |
|---|---|---|---|
| App shell | Grouped sidebar, top bar with breadcrumb, date range + comparison, workspace switcher, mobile bottom nav + More sheet, sample-data banner | Live | M |

Date range/comparison: filters the already-loaded `orders` client-side by `orderDate` before analysis. Calculations themselves are not changed; only their input set is filtered. Comparison period runs the same functions on the previous equal-length window.

## Phase 2 — Core screens (all Live)

| Screen | Content | Size |
|---|---|---|
| **Overview** | KPIs: Total shipments (orders excl. cancelled), RTO rate, COD RTO rate, Delivery success rate, Estimated RTO leakage (RTO value, labelled estimate where assumptions apply); revenue/RTO trend; top 5 high-RTO pincodes (≥30 orders); courier card as empty state; recent activity (recent orders + alerts); recommended actions (from existing rules, e.g. high-risk COD orders pending). Existing "Estimated Savings" kept, moved to an Estimate-badged tile with its assumptions. | M |
| **Risk › Orders** | Risk distribution bar, filterable order table (risk level, payment, status, pincode, date), order detail drawer with `riskReasons`, prior orders/returns/RTOs. | M |
| **Risk › Customers** | Existing KPIs, customer table, profile drawer (reasons list, shared phone/address, history), `CustomerReviewModal`, linked-accounts graph (renamed "Linked accounts"), WhatsApp/ad-exclusion exports. | M |
| **RTO analytics** | Overview + trends (`WeeklyRtoTrendChart`), status distribution, COD vs prepaid split, reasons (existing return reasons), cost (existing cost assumptions in rules), cohort matrix and KPI command centre moved here from Overview. | L |
| **Pincodes** | Table with sample-size badge, sorting, filters (min orders, state if derivable — otherwise not), heatmap, blocklist CSV. Recommendations hidden below 30 orders. | M |
| **Orders (data)** | Existing import/intake, history, filters, table, delete, CSV. Restyle only. | M |

## Phase 3 — New or rewired screens

| Screen | Content | Data | Size |
|---|---|---|---|
| **Couriers** list/detail, courier × pincode | Designed fully, ships as an empty state explaining the missing courier column. Activating it needs: optional `courier` field in import mapping + `NormalizedOrder`, courier aggregation (mirroring `PincodeRiskMetric`). **Requires separate approval** (touches import and analysis code and its tests; no DB schema change if stored inside existing order payloads — to be verified). | Blocked | S now, M–L to activate |
| **Reports** | List of available exports (Orders CSV, Customers CSV, Summary PDF, Blocklist, WhatsApp, Ad exclusion) with date range, generation progress and success/error toasts. No stored report history (none exists server-side). | UI-only | M |
| **Billing** | Mount existing `BillingSettingsPanel` / `PlanLimitsModal` under Settings › Billing; show plan, trial days left, usage, invoices if the panel already fetches them. **No new payment flow, no logic change.** If the panel calls endpoints that are disabled in beta, show "Billing opens after the beta" instead. | UI-only | M |
| **Settings** split | Profile, Business (store rules), Team, Integrations, Notifications, Billing, Automation, Data & privacy — each existing block moved to its own sub-page. | UI-only | M |
| **Onboarding** | 7 skippable steps: business details, platform (Shopify/WooCommerce/Other), monthly shipments (ranges), COD % (slider), courier partners (multi-select, informational), data import (existing CSV import or sample data; live connectors link to existing modal), dashboard ready. Answers stored where existing workspace settings are stored (verify; else `localStorage`). No fake integrations. Replaces `OnboardingTutorialModal` as first-run; tour stays available from Help. | UI-only | M |
| **Auth pages** | `/login`, `/signup`, `/forgot-password`, `/verify-email` as full pages reusing the existing `AccountAuthModal` handlers (extract logic into a hook, keep modal for in-app prompts). Error messages mapped from Firebase codes. Reset *completion* stays on Firebase's action page. | UI-only | M |
| **Landing** | Hero, value proposition, dashboard preview (screenshot of sample data, labelled "Sample data"), risk / RTO / courier (marked "coming soon" until activated) / pincode sections, benefits, how it works, pricing (from `server/plansCatalog.ts` / `src/utils/plans.ts`, 14-day trial no card), FAQ (existing), footer. No logos, testimonials or stats. | UI-only | M |
| **Admin** | No platform admin exists; none built. Role gating of Team/Billing reviewed and tested. | — | S |

## Phase 4 — Verification

`npm run lint`, `npm test` (existing vitest suites incl. `riskEngine`, `salesMetrics`, `qaAudit.regression`, `masterRegression.phase10`), Playwright screenshots at 375 / 768 / 1280 / 1440 in light and dark, keyboard pass on each screen, role checks with viewer/analyst sessions. Failures documented, never skipped.

## Preservation table (nothing removed)

| Existing feature | Destination |
|---|---|
| Demo loaders (70 orders, messy CSV), tutorial | Overview empty state, onboarding step 6, Help |
| GMV, delivered, returns/RTO value, estimated savings KPIs | Overview |
| Sales revenue chart, order summary, top return reasons, recent orders | Overview / RTO reasons |
| MarketKpiCommandCenter, WeeklyRtoTrendChart, AnalystCohortMatrix | RTO analytics |
| Customer table, CustomerReviewModal, linked-accounts graph, WhatsApp/ad CSV | Risk › Customers |
| COD share, COD RTO %, heatmap, pincode report, low-sample flag, blocklist | Pincodes (+ COD split in RTO › Payment) |
| Intake panel, workspace history, order table, delete, CSV | Orders |
| Store rules, alerts, test alert, team & mail, backups, automations, retention, legal, exports | Settings sub-pages / Reports |
| Org/workspace switching, currency selector, theme toggle | Shell |
| Live connectors modal | Settings › Integrations |

## Risks to existing functionality

1. **App.tsx extraction** can break shared state/effects (sync, persistence, realtime). Mitigation: extraction-only commits, tests after each, no logic edits in the same commit.
2. **Routing** may conflict with legal routes or SPA rewrites. Mitigation: reuse legal pattern; verify rewrites; anything needing `vercel.json` is raised for approval.
3. **Date filtering** changes what numbers users see. Default range = "All data" so default numbers match today.
4. **Courier analytics** cannot be real without import changes — kept as empty state until approved.
5. **Billing panel** was never mounted; it may call endpoints not ready for beta. Mount read-only and gate behind existing entitlements.
6. **Estimated savings** wording could be read as a promised RTO reduction. Mitigation: Estimate badge + assumptions.
7. **Test coverage of UI** is thin (tests are mostly utils/server). Add light render tests for the shell and router only.

## Total estimate

Phase 0: 5–8 days · Phase 1: 1–2 · Phase 2: 7–10 · Phase 3: 7–10 (excluding courier activation) · Phase 4: 2–3. **Roughly 22–33 working days**, best delivered as one PR per phase (draft PRs, never merged by Claude). Given the limited usage budget, the recommended first approval is **Phase 0 + Phase 1** only.

## Dependencies

None new required. Uses existing React, Tailwind v4, D3, lucide-react, Firebase, jsPDF. Inter is a free Google Font. Optional (not proposed): a router package — avoided in favour of the History API.
