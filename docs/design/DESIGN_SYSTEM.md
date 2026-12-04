# RTOIQ Design System (spec)

Goal: one token layer that both themes share, implemented with what the project already uses — Tailwind v4 + CSS variables in `src/index.css`, `lucide-react` icons, D3 charts. **No new runtime dependencies.** All fonts are free (Google Fonts, OFL).

## 1. Implementation approach

- Define semantic CSS variables in `:root` and `.dark` (extends the variables already in `index.css`).
- Expose them to Tailwind v4 with `@theme inline { --color-surface: var(--surface); … }` so classes read `bg-surface text-fg border-border` instead of hex literals.
- Keep the existing `.dark` class strategy and `rs_theme` storage. Add "System" as a third theme option (`prefers-color-scheme`) — UI-only.
- Migrate hex literals screen by screen; no global search-and-replace.

## 2. Colour tokens

Contrast figures are WCAG ratios against the token's intended background; text tokens target ≥4.5:1, UI/graphical tokens ≥3:1.

| Token | Light | Dark | Use |
|---|---|---|---|
| `--bg` | `#F7F8FA` | `#0A0F1A` | App background |
| `--surface` | `#FFFFFF` | `#111827` | Cards, tables, modals |
| `--surface-muted` | `#F1F3F6` | `#172033` | Table header, hover, inputs |
| `--border` | `#E3E6EB` | `#243047` | Dividers, card borders |
| `--border-strong` | `#CBD1DA` | `#33415C` | Inputs, focused containers |
| `--fg` | `#1A1F2B` (charcoal) | `#E8ECF2` | Primary text |
| `--fg-muted` | `#5B6475` | `#9AA4B5` | Secondary text (≥4.5:1 on surface) |
| `--fg-subtle` | `#7A8394` | `#7C879A` | Captions, placeholders (large/secondary only) |
| `--primary` | `#0F2747` (deep navy) | `#C9D6EA` | Primary buttons, active nav, headings accents |
| `--primary-fg` | `#FFFFFF` | `#0A0F1A` | Text on primary |
| `--primary-hover` | `#183A66` | `#E1E8F4` | |
| `--accent` | `#047857` (emerald 700) | `#34D399` | Positive deltas, success, links on brand moments |
| `--accent-soft` | `#E7F6F0` | `#0E2A22` | Success backgrounds |
| `--warning` | `#B45309` | `#FBBF24` | Medium risk, low-sample, trial ending |
| `--warning-soft` | `#FEF4E6` | `#2E2210` | |
| `--danger` | `#B42318` (restrained red) | `#F97066` | High risk, destructive, errors |
| `--danger-soft` | `#FDECEA` | `#33150F` | |
| `--info` | `#1D4ED8` | `#7AA2F7` | Neutral info, focus ring |
| `--focus` | `#1D4ED8` | `#7AA2F7` | 2px focus outline, 2px offset |

**Risk semantics** (always paired with a text label or icon, never colour alone): Low = `--accent`, Medium = `--warning`, High = `--danger`.

**Chart palette** (categorical, ordered; checked for light and dark): `#0F2747` navy, `#0E9F6E` emerald, `#3B82F6` blue, `#D97706` amber, `#7C3AED` violet, `#64748B` slate. Dark theme uses lighter steps (`#93B4E6`, `#34D399`, `#7AA2F7`, `#FBBF24`, `#A78BFA`, `#94A3B8`). Sequential (heatmap): 5 steps from `--surface-muted` to `--danger`. Max 6 series per chart; more become "Other".

## 3. Typography

Fonts: **Inter** (UI and headings, variable 400–700) and **JetBrains Mono** (tabular figures, IDs). Both via Google Fonts with `display=swap`; drop DM Sans and Plus Jakarta Sans. Numbers in tables/KPIs use `font-variant-numeric: tabular-nums` (Inter supports it), so Mono is only for IDs and code.

| Token | Size / line height | Weight | Use |
|---|---|---|---|
| `display` | 40/48 (mobile 32/40) | 700 | Landing hero only |
| `h1` | 24/32 | 600 | Page title |
| `h2` | 18/26 | 600 | Section / card title |
| `h3` | 15/22 | 600 | Sub-section |
| `body` | 14/22 | 400 | Default UI text |
| `body-sm` | 13/20 | 400 | Table cells, helper text |
| `caption` | 12/16 | 500 | Labels, chips, axis labels (minimum size) |
| `kpi` | 28/36 | 600, tabular | KPI values |

Rule: nothing below 12px. Replaces today's 10–11px labels.

## 4. Spacing, radius, shadow, layout

- **Spacing scale (4px base):** 0, 2, 4, 8, 12, 16, 20, 24, 32, 40, 48, 64. Card padding 20 (mobile 16); section gap 24; page gutter 24 desktop / 16 mobile.
- **Radius:** `sm 6px` (chips, inputs), `md 8px` (buttons), `lg 12px` (cards, modals), `full` (avatars, pills).
- **Shadow:** `xs 0 1px 2px rgb(16 24 40 / .05)` cards; `md 0 4px 12px rgb(16 24 40 / .08)` dropdowns/popovers; `lg 0 12px 32px rgb(16 24 40 / .12)` modals. Dark theme uses borders instead of shadows (shadow alpha ×0.5).
- **Layout widths:** app content max 1440px; reading/text pages 720px; auth card 420px; modal sm 440 / md 640 / lg 880; side drawer 480px.
- **Breakpoints:** Tailwind defaults — `sm 640`, `md 768`, `lg 1024`, `xl 1280`, `2xl 1536`. Mobile <768, tablet 768–1023, laptop 1024–1439, desktop ≥1440.
- **Motion:** 120ms (hover/press), 180ms (popover, drawer), ease-out. No decorative animation. Existing `prefers-reduced-motion` rule stays.

## 5. Components

Each component lists required states. All interactive elements: visible focus ring, ≥40px hit area (≥44px on touch), disabled = 50% opacity + `aria-disabled`, keyboard operable.

| Component | Spec |
|---|---|
| **Button** | Variants: primary (navy), secondary (surface + border), ghost, danger, link. Sizes sm 32 / md 36 / lg 44. States: hover, active, focus, disabled, loading (spinner replaces icon, label kept, `aria-busy`). |
| **Input / Textarea** | 36px height, `--border-strong`, label above, helper below, error text in `--danger` with `aria-describedby` and `aria-invalid`. Prefix/suffix slots (₹, %). |
| **Select** | Native `<select>` styled (keeps accessibility, no dependency). |
| **Dropdown menu** | Button + popover list; arrow-key navigation, Escape closes, focus returns to trigger. |
| **Modal / Dialog** | Shared `Dialog` wrapper used by all 10 existing dialogs: focus trap, Escape, overlay click (non-destructive only), focus return, `aria-labelledby`. Mobile: full-height sheet. |
| **Drawer** | Right side 480px (mobile full screen) for order/customer detail. |
| **Tooltip** | On hover and focus, 300ms delay, max 280px; never the only place for essential info. Used for metric definitions (ⓘ next to KPI labels). |
| **Toast** | Bottom-right (mobile bottom), auto-dismiss 5s for success/info, persistent for errors, `role="status"` / `role="alert"`. |
| **Card** | Surface, border, radius lg, shadow xs. Header: title (h2), optional description, actions slot. |
| **KPI tile** | Label + ⓘ definition, value (kpi), delta vs comparison period (▲/▼ + text, colour + sign), sample size line ("from 1,240 orders"). Projected/estimated KPIs get an "Estimate" badge and dashed border. |
| **Table** | Sticky header, sortable columns (reuse `SortableHeaderCell`), row hover, numeric right-aligned tabular, density toggle, pagination or "Load more" (existing). Toolbar: search, filters, column chooser, export. Below `md`, rows collapse to cards showing 4 key fields + "View". Never wider than the viewport. |
| **Filter bar** | Chips for active filters, "Clear all", saved in URL query. |
| **Charts** | D3 kept. Every chart: title, one-line description, legend (top-left, clickable to toggle), axis labels with units, tooltip on hover/focus, "View as table" toggle for accessibility, empty state, low-sample annotation. Bars/lines only; no 3D, no pie with >4 slices. |
| **Navigation** | Sidebar item: icon + label + optional count, `aria-current="page"`. Mobile bottom nav: 4 items + More sheet. |
| **Breadcrumbs** | Shown on second-level pages (e.g. Couriers › Delhivery). |
| **Tabs** | Underline style for in-page sections; arrow-key navigation; synced to URL. |
| **Badge / Chip** | Risk (Low/Medium/High with icon), status, "Sample data", "Estimate", "Low sample (<30)". |
| **Empty state** | Icon, one-line title, one-sentence explanation, primary action (e.g. "Import orders", "Load sample data"). For blocked features, explain exactly what data is missing. |
| **Loading state** | Skeletons matching layout for cards/tables/charts; spinner only in buttons. Long imports keep `ImportProgressModal`. |
| **Error state** | Inline card: what failed, what to do, Retry button; technical detail collapsed. |
| **Sample-data banner** | Persistent banner whenever demo/sample orders are loaded: "You're viewing sample data. Figures are not from your store." |

## 6. Content rules

- Sentence case everywhere. Plain words: "Customers at risk" not "FinCrime entity graph".
- Every metric has a definition (tooltip) and its denominator shown.
- Estimates are labelled "Estimate" and link to their assumptions.
- No customer logos, testimonials, case studies or performance claims that we cannot verify.
- Pincode and courier recommendations only above the existing sample threshold (30 orders, `sampleConfidence`); below it show "Not enough data".
