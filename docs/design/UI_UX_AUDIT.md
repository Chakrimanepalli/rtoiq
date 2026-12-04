# RTOIQ UI/UX Audit (Stage 1)

Date: 2026-12-04 · Branch inspected: `claude/project-thread-ir5n7l` (from commit `4d6af73`) · Scope: frontend only. No application code was changed for this audit.

## 1. Current application structure

| Area | What exists |
|---|---|
| Framework | React 19 + Vite 8, TypeScript, served by an Express server (`server.ts`, `server/app.ts`). |
| Styling | Tailwind CSS v4 (`@tailwindcss/vite`), one global file `src/index.css` (67 lines) with a few CSS variables. Most colours are hard-coded hex values in class names (≈523 hex literals across `.tsx` files). |
| Dark mode | Already supported: `.dark` class variant, `rs_theme` in `localStorage`, toggle in the header. |
| Fonts | Google Fonts (free): DM Sans (body), Plus Jakarta Sans (headings), JetBrains Mono (numbers). |
| Icons | `lucide-react`. |
| Charts | Hand-built D3 components: `SalesRevenueChart`, `WeeklyRtoTrendChart`, `RegionalRiskHeatmap`. No chart library wrapper. |
| Animation | `motion` is installed but not used in components (0 `motion.` usages). |
| Routing | No client router. `src/App.tsx` (7,071 lines) switches between five tabs held in React state (`NavTab = 'overview' | 'customers' | 'pincode' | 'data' | 'rules'`). Only legal pages have real URL paths (`src/legal/constants.ts`). Refreshing always lands on Overview; tabs cannot be bookmarked or shared. |
| Auth | Firebase Auth in `AccountAuthModal.tsx`: email/password sign in, sign up, reset (send link), Google popup, email verification resend. All inside one modal; no standalone auth pages. |
| Roles | Workspace roles `owner | admin | analyst | viewer` (`src/utils/teamAccess.ts`), enforced server-side in `server/tenantAuthz.ts`. There is **no platform super-admin UI** in the frontend. |
| Data model | `NormalizedOrder` has `pincode`, `paymentMode`, `orderStatus`, `returnReason`, risk fields. **There is no courier field** anywhere in the order model, import mapping or analysis result. |

## 2. Existing screens

| Screen | Where | Contents |
|---|---|---|
| Landing page | `LandingPage.tsx` | Hero, "Sample Risk Check" interactive scenarios (labelled sample), feature sections, FAQ (with JSON-LD), footer. No pricing section. |
| SEO guides | `public/*.html`, `src/seo/*` | Static guide pages built at build time. |
| Legal pages | `LegalDocumentPage.tsx`, `src/legal/*.md` | Terms, privacy, DPA, refund, security, contact. |
| Auth modal | `AccountAuthModal.tsx` | Sign in / sign up / reset / Google / verify email. |
| Onboarding | `OnboardingTutorialModal.tsx` | A feature tour (slides), not a data-collecting onboarding. |
| Overview tab | `App.tsx` ~4579–5232 | Empty state with demo loaders; KPI row (GMV, delivered, returns and RTO value, "Estimated Savings"); revenue chart; order summary; top return reasons; recent orders; `MarketKpiCommandCenter`; `WeeklyRtoTrendChart`; `AnalystCohortMatrix`. |
| Customers tab | `App.tsx` ~5233–5580 | KPIs, customer risk table with sorting and paging, shared phone/address signals, `FinCrimeEntityGraph`, `CustomerReviewModal`, WhatsApp/ad-exclusion CSV exports. |
| Pincodes tab | `App.tsx` ~5581–5854 | COD share, COD RTO %, `RegionalRiskHeatmap`, pincode delivery and RTO report with low-sample (<30) flag, blocklist CSV. |
| Orders tab | `App.tsx` ~5855–6291 | Order value KPIs, add/upload orders (`SalesOrderIntakePanel`), workspace history, filters, order table, CSV download, delete order. |
| Settings tab | `App.tsx` ~6292–6840 | Store rules and alert limits, store alerts, `TeamAndMailSettings`, `BackupRestorePanel`, `AutomationPlaybooksPanel`, account, data retention, legal links, quick guide, exports (Orders CSV, Customers CSV, Summary PDF). |
| Modals | various | Import validation, import progress, live connectors (Shopify/WooCommerce API + courier NDR webhooks), legal compliance, customer review. |
| Billing | `BillingSettingsPanel.tsx`, `PlanLimitsModal.tsx` | **Built but not imported anywhere** — no billing screen is reachable in the current UI. Server billing exists (`server/billing.ts`). |

## 3. Poor UX and visual inconsistencies

1. **Monolithic `App.tsx`.** Every tab, the shell and most state live in one 7,000-line file. Any redesign has a high regression risk unless the shell and tabs are extracted first.
2. **No URLs for app screens.** Back button, refresh and deep links don't work for tabs.
3. **Token drift.** Hex colours are hard-coded per element (`#16A34A`, `#111113`, `#09090B`), and four neutral families are mixed (`neutral`, `zinc`, `slate`, `gray`). Primary action colour is black/white, not a brand colour.
4. **Very small type.** 187 uses of `text-[11px]` and 13 of `text-[10px]`; many labels and table cells are below a comfortable 12–13px.
5. **Heading hierarchy.** Most card titles are styled `<div>`/`<span>`, not headings; only ~5 real `<h2>/<h3>` in the dashboard area. Hurts screen readers and scanning.
6. **Naming inconsistency.** Component names (`FinCrimeEntityGraph`, `MarketKpiCommandCenter`) and some UI labels read like jargon; tab labelled "Settings" uses a bell icon; nav label "Settings" vs page title "Store Settings".
7. **Overloaded Settings tab.** Store rules, alerts, team, mail, backups, automations, retention, legal and exports all on one long page.
8. **Overview density.** Overview mixes summary KPIs, deep analyst widgets (cohort matrix, KPI command centre) and recent orders, so there is no clear "what should I do today".
9. **"Estimated Savings" KPI** (`projectedNetProfitUplift`) sits beside observed figures with the same visual weight. It is a model projection and should be visually separated and carry its definition and assumptions, to avoid reading as a promise.
10. **Onboarding is a tour, not setup.** It explains features but collects nothing (platform, volume, COD share, couriers).
11. **Billing is invisible.** Trial status, plan and usage have no in-app home.

## 4. Missing screens

| Missing | Notes |
|---|---|
| Courier performance (list + detail) | **No data source.** Orders have no courier field. Needs an optional `courier` column in CSV mapping/import and analysis aggregation. This touches import and analysis logic, so it needs separate approval. Until then the screen can only show a designed empty state ("Add a courier column to your import to unlock this"). |
| Courier × pincode comparison | Same dependency as above. |
| RTO analytics as its own area | Data exists (status, payment mode, return reason, value, date). Currently scattered across Overview and Pincodes. |
| Shipment status distribution | Data exists (`orderStatus`). |
| RTO reason analysis | Partially exists ("Top Return Reasons"). |
| Reports (list/detail/progress) | Today only instant CSV/PDF exports. A report list would be UI over existing exports; no stored report history exists server-side. |
| Billing (plan, usage, invoices) | Panel exists unused; server has invoice PDF and GST code. Wiring it in is UI-only but must not change billing logic. |
| Standalone auth pages | Forgot password, reset confirmation, verify email as full pages instead of a modal. Reset *completion* is handled by Firebase's hosted action page today. |
| Guided onboarding | New. |
| Platform admin | Does not exist; only workspace roles. Nothing to redesign — recommend not creating one in this project. |

## 5. Reusable components (keep, restyle)

`RtoiqLogo`, `SortableHeaderCell`, `ErrorBoundary`, the three D3 charts, `AnalystCohortMatrix`, `RegionalRiskHeatmap`, `CustomerReviewModal`, `ImportValidationModal`, `ImportProgressModal`, `SalesOrderIntakePanel`, `LiveConnectorsModal`, `TeamAndMailSettings`, `BackupRestorePanel`, `AutomationPlaybooksPanel`, `BillingSettingsPanel`, `PlanLimitsModal`, `LegalDocumentPage`. Full list in `COMPONENT_INVENTORY.md`.

## 6. Accessibility problems

- Small text (10–11px) and low-contrast greys (`neutral-400/500` on white) on many labels.
- Card titles not marked up as headings; no landmark per tab.
- Mobile bottom nav uses text-only buttons without `aria-current`; desktop nav also lacks `aria-current`.
- 10 custom dialogs: need to verify focus trap, Escape to close and focus return on each (not uniformly implemented).
- Charts are SVG without text alternatives or data-table fallback.
- Status is often conveyed by colour alone (risk Low/Medium/High chips, RTO % colours).
- Good: `:focus-visible` outline exists globally; `prefers-reduced-motion` is respected.

## 7. Mobile usability problems

- Bottom nav squeezes 5 text labels (one includes a count) into 5 columns with no icons; labels truncate on narrow phones.
- 16 tables; 23 `overflow-x-auto` wrappers — wide tables scroll sideways rather than becoming cards.
- Sidebar organisation/workspace switchers are desktop-only; mobile has only a currency selector and theme toggle in the header.
- Long Settings page is hard to navigate on a phone.

## 8. Recommended redesign (summary)

1. **Refactor before restyle**: extract the shell and each tab out of `App.tsx` into screen components without behaviour changes, guarded by the existing tests.
2. **Add lightweight URL routing** using the History API (pattern already used for legal routes), no new dependency.
3. **Introduce tokens** (CSS variables in `index.css`, exposed to Tailwind v4 via `@theme`) for the navy/emerald palette, then replace hard-coded hex values screen by screen.
4. **Switch fonts to Inter + JetBrains Mono** (both free on Google Fonts).
5. **Restructure navigation** into: Overview, Risk (Orders, Customers), RTO analytics, Couriers, Pincodes, Reports, Settings (with Billing, Team, Integrations, Data and privacy sub-pages). See `INFORMATION_ARCHITECTURE.md`.
6. **Courier screens ship as honest empty states** until a courier column is approved and added to import.
7. **Wire the existing billing panel** read-only (plan, trial days, usage, invoices) without changing billing logic.
8. **Replace the tutorial modal** with a skippable setup flow that stores preferences only; integrations step links to the existing CSV import and existing connector modal, no fake integrations.
