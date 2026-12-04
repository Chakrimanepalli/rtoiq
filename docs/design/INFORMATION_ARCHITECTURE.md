# RTOIQ Information Architecture (proposed)

Status: proposal for approval. Data availability is marked on every screen: **Live** (computed from data the app already has), **UI-only** (wires existing code), **Blocked** (needs a new data field or backend change that requires separate approval).

## 1. Navigation map

```
Public (signed out)
├── /                      Landing page
├── /pricing               Pricing (anchor on landing + standalone)
├── /guides/*              Existing SEO guides (unchanged)
├── /legal/*               Existing legal routes (unchanged paths)
├── /login                 Sign in            (existing Firebase logic)
├── /signup                Create account     (existing Firebase logic)
├── /forgot-password       Send reset link    (existing sendPasswordResetEmail)
└── /verify-email          Check inbox / resend (existing sendEmailVerification)

App (signed in or public demo)
├── /app/onboarding        Guided setup (7 steps, skippable)
├── /app                   Overview                          Live
├── /app/risk
│   ├── /orders            Order risk table + order detail drawer       Live
│   └── /customers         Customer risk table + profile drawer         Live
├── /app/rto
│   ├── (overview)         RTO overview, trends, status distribution    Live
│   ├── /payment           COD vs prepaid                               Live
│   ├── /reasons           Return/RTO reasons                           Live
│   └── /cost              RTO cost (uses existing cost assumptions)    Live
├── /app/couriers          Courier comparison                           Blocked (no courier field)
│   └── /:courier          Courier detail                               Blocked
├── /app/pincodes          Pincode table, high-RTO regions, heatmap     Live
│   └── courier × pincode tab                                           Blocked
├── /app/orders            Orders: import, history, edit, delete        Live (existing Orders tab)
├── /app/reports           Report list + export (existing CSV/PDF)      UI-only
└── /app/settings
    ├── /profile           Personal profile, sign out
    ├── /business          Store name, manager, currency, rules & alert limits
    ├── /team              TeamAndMailSettings (existing roles)
    ├── /integrations      LiveConnectorsModal content (existing)
    ├── /notifications     Store alerts + email recipients (existing)
    ├── /billing           BillingSettingsPanel (existing, unused today)  UI-only
    ├── /automation        AutomationPlaybooksPanel (existing)
    └── /data              Backups, retention, exports, privacy (existing)
```

Routing approach: a small History-API router inside the app (same technique as `src/legal/constants.ts`), no new package. Old behaviour (landing at `/`, app tabs) keeps working; unknown `/app/*` paths fall back to Overview. Server already serves `index.html` for SPA paths; this must be verified for each new path in `vercel.json` and `server/app.ts` before Stage 2 relies on it (no production config change without approval — if a rewrite is needed it will be raised first).

## 2. Mapping from current tabs

| Current tab | New home |
|---|---|
| Overview | `/app` (slimmed) — analyst widgets move to RTO analytics |
| Customers | `/app/risk/customers` |
| Pincodes | `/app/pincodes` |
| Orders | `/app/orders` (data management) and `/app/risk/orders` (risk view over the same data) |
| Settings (one long page) | split into `/app/settings/*` sub-pages |
| (none) | `/app/rto/*`, `/app/couriers`, `/app/reports`, `/app/settings/billing`, `/app/onboarding` |

Nothing is removed: every widget in the current tabs has a destination (see `SCREEN_IMPLEMENTATION_PLAN.md` §Preservation table).

## 3. Shell

- **Desktop (≥1024px):** left sidebar 240px (collapsible to 64px, existing behaviour), grouped sections: *Monitor* (Overview, RTO analytics), *Risk* (Orders risk, Customers), *Logistics* (Couriers, Pincodes), *Data* (Orders, Reports), then Settings pinned at bottom with org/workspace switcher (existing).
- **Top bar:** page title + breadcrumb, global date range + comparison selector (Overview/RTO/Couriers/Pincodes), currency, theme toggle, account menu.
- **Tablet (768–1023px):** sidebar collapsed to icons by default.
- **Mobile (<768px):** bottom nav with 4 icon+label items (Overview, Risk, RTO, More); "More" opens a sheet with Couriers, Pincodes, Orders, Reports, Settings, workspace switcher.

## 4. Role visibility (unchanged rules)

UI hides controls by `getRolePermissions(role)`; the server stays the source of truth (`server/tenantAuthz.ts`).

| Area | owner | admin | analyst | viewer |
|---|---|---|---|---|
| View analytics | ✓ | ✓ | ✓ | ✓ |
| Import / edit / delete orders | ✓ | ✓ | per existing perms | ✗ |
| Team | ✓ | ✓ | ✗ | ✗ |
| Billing | ✓ | per existing perms | ✗ | ✗ |

The exact cells follow whatever `getRolePermissions` returns today; this table is illustrative and will be generated from that function, not re-decided. There is no platform-admin area and none is proposed.
