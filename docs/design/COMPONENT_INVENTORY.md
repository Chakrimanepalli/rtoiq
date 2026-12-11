# RTOIQ Component Inventory

## Existing components (src/components)

| Component | Lines | Used in | Decision |
|---|---|---|---|
| `RtoiqLogo` | 163 | Shell, landing | Keep; recolour to navy/emerald tokens |
| `ErrorBoundary` | — | `main.tsx` | Keep; restyle fallback with ErrorState |
| `SortableHeaderCell` | — | Tables | Keep; becomes part of `DataTable` |
| `LandingPage` | 614 | `/` | Restyle + add sections (pricing, how it works, courier/pincode) |
| `AccountAuthModal` | 720 | Sign-in prompts | Extract handlers into `useAuthActions` hook; reuse in auth pages; keep modal |
| `OnboardingTutorialModal` | 413 | First run | Keep as Help → product tour; replaced as first run by new onboarding |
| `SalesRevenueChart` (D3) | 495 | Overview | Keep; apply chart tokens, legend, table view |
| `WeeklyRtoTrendChart` (D3) | 419 | Overview | Move to RTO analytics; restyle |
| `RegionalRiskHeatmap` (D3) | 661 | Pincodes | Keep; sequential palette, low-sample marks |
| `AnalystCohortMatrix` | 324 | Overview | Move to RTO analytics |
| `MarketKpiCommandCenter` | 527 | Overview | Move to RTO analytics; rename in UI ("RTO drivers") |
| `FinCrimeEntityGraph` | 560 | Customers | Keep in customer profile; UI label "Linked accounts" |
| `CustomerReviewModal` | 484 | Customers | Keep; move to shared Dialog |
| `SalesOrderIntakePanel` | 800 | Orders, intake modal | Keep; restyle forms |
| `ImportValidationModal` | 828 | Import | Keep; shared Dialog |
| `ImportProgressModal` | 163 | Import | Keep; reuse pattern for report progress |
| `LiveConnectorsModal` | 1485 | Settings | Content moves to Settings › Integrations page |
| `TeamAndMailSettings` | 795 | Settings | Split into Team and Notifications sub-pages |
| `BackupRestorePanel` | 441 | Settings | Settings › Data & privacy |
| `AutomationPlaybooksPanel` | 284 | Settings | Settings › Automation |
| `BillingSettingsPanel` | 673 | **Not mounted** | Mount under Settings › Billing (read-only, no logic change) |
| `PlanLimitsModal` | 928 | **Not mounted** | Use for limit/upgrade prompts once billing is mounted |
| `LegalComplianceModal` | 297 | Legal | Keep; shared Dialog |
| `LegalDocumentPage` | 458 | `/legal/*` | Keep; reading-width typography |

## Inline UI in App.tsx to extract (no logic change)

Sidebar nav, org/workspace switchers, mobile header, mobile bottom nav, page header, KPI rows (Overview, Customers, Pincodes, Orders), order table + filters, customer table, pincode report table, store rules form, alerts list, account card, retention form, exports list, empty state with demo loaders, intake modal wrapper.

## New shared primitives (src/ui/, planned)

Button · IconButton · Input · Textarea · Select · Checkbox · Switch · Slider (COD %) · Dropdown menu · Dialog · Drawer · Sheet (mobile) · Tooltip · Toast + provider · Card · KpiTile · Badge/Chip · Tabs · Breadcrumbs · DataTable (sorting, filters, pagination, mobile cards) · FilterBar · DateRangePicker (native date inputs + presets) · ComparisonSelect · EmptyState · Skeleton · ErrorState · SampleDataBanner · EstimateBadge · LowSampleBadge · ChartFrame (title, legend, tooltip, table toggle).

## New screens (src/app/, planned)

AppShell · Router · OverviewScreen · RiskOrdersScreen · RiskCustomersScreen · RtoAnalyticsScreen (overview/payment/reasons/cost) · CouriersScreen + CourierDetailScreen (empty state until data exists) · PincodesScreen · OrdersScreen · ReportsScreen · Settings screens (profile, business, team, integrations, notifications, billing, automation, data) · OnboardingFlow · LoginPage · SignupPage · ForgotPasswordPage · VerifyEmailPage.

## Dependencies

| Need | Choice | New package? |
|---|---|---|
| Routing | History API (pattern from `src/legal/constants.ts`) | No |
| Charts | Existing D3 | No |
| Icons | Existing lucide-react | No |
| Dialog/tooltip a11y | Hand-built primitives | No |
| Font | Inter via Google Fonts (free) | No |
| Screenshots in Stage 2 | Pre-installed Playwright in the cloud environment, not added to package.json | No |
