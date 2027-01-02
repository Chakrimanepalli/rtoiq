import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Moon,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import { RtoiqLogo } from './RtoiqLogo';
import { LEGAL_ROUTES, type LegalRouteSlug } from '../legal/constants';
import type { LegalTab } from './LegalComplianceModal';
import { buildFaqJsonLd, LANDING_FAQ } from '../seo/faq';
import { PLAN_CATALOG, PLAN_ORDER, type PlanTier } from '../utils/plans';

interface LandingPageProps {
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onEnterWorkspace: () => void;
  /** Opens the workspace with the store connector settings (Shopify) shown. */
  onConnectShopify?: () => void;
  onNavigateLegal: (path: LegalRouteSlug) => void;
  onOpenLegal?: (tab: LegalTab) => void;
}

interface PreviewScenario {
  id: string;
  tabLabel: string;
  orderId: string;
  paymentMode: string;
  orderValueInr: number;
  pincode: string;
  heuristicScore: number;
  decisionCode: 'REQUIRE_PREPAID' | 'VERIFY_WHATSAPP' | 'ALLOW_COD';
  decisionLabel: string;
  statusKind: 'danger' | 'warn' | 'safe';
  signals: string[];
  actionNote: string;
}

const PREVIEW_SCENARIOS: PreviewScenario[] = [
  {
    id: 'ring',
    tabLabel: 'Shared Phone',
    orderId: 'ORD-88412',
    paymentMode: 'COD',
    orderValueInr: 3490,
    pincode: '560068',
    heuristicScore: 84,
    decisionCode: 'REQUIRE_PREPAID',
    decisionLabel: 'Require Prepaid Checkout',
    statusKind: 'danger',
    signals: [
      'Phone shared across 4 guest customer IDs with 3 prior COD RTOs',
      'Postal zone 560068 averages 31.4% courier RTO (142 orders)',
    ],
    actionNote: 'Switch to UPI or card link before dispatch.',
  },
  {
    id: 'zone',
    tabLabel: 'High-RTO Zone',
    orderId: 'ORD-88429',
    paymentMode: 'COD',
    orderValueInr: 2650,
    pincode: '201301',
    heuristicScore: 48,
    decisionCode: 'VERIFY_WHATSAPP',
    decisionLabel: 'Confirm via WhatsApp',
    statusKind: 'warn',
    signals: [
      'First-time customer ID on high-value COD order',
      'Postal zone 201301 averages 24.8% courier RTO (96 orders)',
    ],
    actionNote: 'Send delivery confirmation before packing.',
  },
  {
    id: 'clean',
    tabLabel: 'Verified Prepaid',
    orderId: 'ORD-88450',
    paymentMode: 'PREPAID',
    orderValueInr: 1890,
    pincode: '400001',
    heuristicScore: 8,
    decisionCode: 'ALLOW_COD',
    decisionLabel: 'Clear for Dispatch',
    statusKind: 'safe',
    signals: [
      'Prepaid order with 6 prior clean deliveries and zero returns',
      'Low-risk zone 400001 (6.2% historical RTO across 210 orders)',
    ],
    actionNote: 'Release straight to courier pickup.',
  },
];

const STEPS = [
  {
    step: '01',
    title: 'Open the workspace',
    description:
      'Start right away with built-in sample orders—no sign-up wall or setup steps required.',
  },
  {
    step: '02',
    title: 'Add your orders',
    description:
      'Connect Shopify or upload an order CSV. During the beta, use a sample or anonymised export. Messy dates, phone digits and duplicates are cleaned in your browser.',
  },
  {
    step: '03',
    title: 'Act before you ship',
    description:
      'Download WhatsApp confirmation lists and pincode COD blocklists, then hold or confirm risky COD orders before courier pickup.',
  },
] as const;

const CAPABILITIES = [
  {
    index: '01',
    title: 'Shared Phone & Address Rings',
    detail:
      'Spot repeat returners creating fresh guest accounts by grouping normalized phones and street addresses.',
  },
  {
    index: '02',
    title: 'Reliable Zone Thresholds',
    detail:
      'Flag high-RTO pincodes only once 30+ orders exist, keeping courier failures separate from sizing returns.',
  },
  {
    index: '03',
    title: 'Clear Next Steps',
    detail:
      'Each risky COD order gets one action: ship it, confirm it on WhatsApp first, or ask for prepaid payment.',
  },
  {
    index: '04',
    title: 'Store & Courier Sync',
    detail:
      'Bring in orders from Shopify and WooCommerce, and delivery failures from Shiprocket and Delhivery, in a workspace that only your team can see.',
  },
] as const;

interface PricingPlan {
  name: string;
  price: string;
  period: string;
  orders: string;
  features: string[];
}

// Built from the same plan catalog the billing code charges from, so the
// homepage can never show a different price. Everything is free while RTOIQ is in beta.
const formatOrders = (n: number | null) =>
  n === null ? 'Unlimited orders' : `Up to ${n.toLocaleString('en-IN')} orders a month`;

const PLAN_FEATURES: Record<PlanTier, string[]> = {
  FREE: ['1 store, 1 login', 'CSV upload and export', 'Risk reasons for every order'],
  PRO: ['Everything in Free', '5 stores, 5 team logins', 'Live Shopify and courier sync', 'Email alerts and backups'],
  BUSINESS: ['Everything in Pro', '15 stores, 20 team logins', 'Checkout COD risk API', 'Automated risk rules'],
  ENTERPRISE: ['Everything in Business', 'Unlimited stores and logins', 'Two-step sign-in for your whole team', 'Longer data history'],
};

const PRICING_PLANS: PricingPlan[] = PLAN_ORDER.map((id) => {
  const plan = PLAN_CATALOG[id];
  return {
    name: plan.name,
    price: `₹${plan.priceInrMonthly.toLocaleString('en-IN')}`,
    period: plan.priceInrMonthly === 0 ? 'forever' : 'a month',
    orders: formatOrders(plan.limits.maxOrders),
    features: PLAN_FEATURES[id],
  };
});

/**
 * A real, permissioned result from a beta store. Keep this null until the
 * store has agreed to be named; the section stays hidden while it is null.
 * Never fill it with made-up names or numbers.
 */
interface VerifiedResult {
  store: string;
  result: string;
  quote?: string;
}
const VERIFIED_RESULT = null as VerifiedResult | null;

export const LandingPage: React.FC<LandingPageProps> = ({
  theme,
  onToggleTheme,
  onEnterWorkspace,
  onConnectShopify,
  onNavigateLegal,
  onOpenLegal,
}) => {
  const handleConnectShopify = onConnectShopify ?? onEnterWorkspace;
  const [selectedScenarioId, setSelectedScenarioId] = useState<string>('ring');
  const activeScenario =
    PREVIEW_SCENARIOS.find((s) => s.id === selectedScenarioId) || PREVIEW_SCENARIOS[0];

  const statusTone =
    activeScenario.statusKind === 'danger'
      ? 'text-[#B91C1C] dark:text-red-400'
      : activeScenario.statusKind === 'warn'
      ? 'text-amber-700 dark:text-amber-300'
      : 'text-[#00874E] dark:text-emerald-400';

  return (
    <div className="min-h-screen bg-[#FAFAFA] dark:bg-[#09090B] text-[#09090B] dark:text-[#FAFAFA] flex flex-col">
      <a
        href="#top"
        className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-white focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-black"
      >
        Skip to content
      </a>

      {/* Beta Notice */}
      <div
        role="note"
        className="w-full bg-emerald-50 dark:bg-emerald-950/50 border-b border-emerald-200 dark:border-emerald-900 px-4 py-1.5 text-center text-xs font-medium text-emerald-950 dark:text-emerald-100"
      >
        Free during beta for Indian D2C sellers. Please use sample or anonymised order data while we are in beta.
      </div>

      {/* Strict 3-Zone Top Bar */}
      <header className="sticky top-0 z-30 h-16 bg-[#FAFAFA]/95 dark:bg-[#09090B]/95 backdrop-blur-xs border-b border-neutral-200 dark:border-neutral-800">
        <div className="max-w-5xl mx-auto h-full px-6 flex items-center justify-between gap-8">
          <a
            href="#top"
            aria-label="RTOIQ Home"
            className="whitespace-nowrap shrink-0 flex items-center"
          >
            <RtoiqLogo variant="full" className="h-6 w-auto" />
          </a>

          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-neutral-600 dark:text-neutral-400"
          >
            <a
              href="#how-it-works"
              className="hover:text-black dark:hover:text-white underline-offset-4 hover:underline transition-colors whitespace-nowrap shrink-0"
            >
              How it works
            </a>
            <a
              href="#checks"
              className="hover:text-black dark:hover:text-white underline-offset-4 hover:underline transition-colors whitespace-nowrap shrink-0"
            >
              Checks
            </a>
            <a
              href="#pricing"
              className="hover:text-black dark:hover:text-white underline-offset-4 hover:underline transition-colors whitespace-nowrap shrink-0"
            >
              Pricing
            </a>
            <a
              href="/developers"
              className="hover:text-black dark:hover:text-white underline-offset-4 hover:underline transition-colors whitespace-nowrap shrink-0"
            >
              Developers
            </a>
          </nav>

          <div className="shrink-0">
            <button
              type="button"
              onClick={onEnterWorkspace}
              className="min-h-[40px] px-4 py-2 text-xs font-semibold bg-[#09090B] text-white hover:bg-neutral-800 dark:bg-white dark:text-[#09090B] dark:hover:bg-neutral-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              Open Workspace
            </button>
          </div>
        </div>
      </header>

      <main id="top" tabIndex={-1} className="flex-1">
        <nav
          aria-label="Section navigation"
          className="md:hidden flex justify-between gap-2 px-6 border-b border-neutral-200 dark:border-neutral-800 text-sm font-medium text-neutral-600 dark:text-neutral-400"
        >
          <a href="#how-it-works" className="py-3 whitespace-nowrap">How it works</a>
          <a href="#checks" className="py-3">Checks</a>
          <a href="#pricing" className="py-3">Pricing</a>
          <a href="/developers" className="py-3">Developers</a>
        </nav>
        {/* Hero Split */}
        <section className="max-w-5xl mx-auto px-6 pt-14 pb-16 lg:pt-20 lg:pb-24">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
            {/* Left Proposition */}
            <div className="lg:col-span-6 flex flex-col justify-center space-y-6">
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                RTO reduction software for Indian D2C &amp; Shopify stores
              </p>

              <h1
                className="font-display font-bold tracking-tight text-[#09090B] dark:text-[#FAFAFA] leading-[1.08]"
                style={{
                  fontSize: 'clamp(2.25rem, 4vw, 3.35rem)',
                  textWrap: 'balance',
                }}
              >
                Stop paying shipping twice on COD orders that come back.
              </h1>

              <p className="text-base text-neutral-600 dark:text-neutral-300 leading-relaxed max-w-lg">
                Every RTO costs you the forward courier fee, the return fee and blocked stock. RTOIQ flags the cash-on-delivery orders most likely to come back, so you confirm them or ask for prepaid before you ship, and shows the rupees you keep.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={handleConnectShopify}
                  className="group inline-flex items-center justify-center gap-2 min-h-[44px] px-6 py-2.5 text-sm font-semibold bg-[#00874E] hover:bg-[#006F40] text-white rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <span>Connect Shopify</span>
                  <ArrowRight className="w-4 h-4 transition-transform duration-150 group-hover:translate-x-0.5" />
                </button>
                <button
                  type="button"
                  onClick={onEnterWorkspace}
                  className="inline-flex items-center justify-center min-h-[44px] px-5 py-2.5 text-sm font-medium border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-900 text-neutral-800 dark:text-neutral-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  Try with sample orders
                </button>
              </div>

              <div className="text-xs text-neutral-500 dark:text-neutral-400">
                Free during beta · No sign-in needed for sample orders · CSV upload works with any store
              </div>
            </div>

            {/* Right Interactive Preview (Single Surface, Clean Dividers) */}
            <div className="lg:col-span-6 flex">
              <div className="w-full rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-6 flex flex-col justify-between space-y-5">
                <div className="space-y-5">
                  <div className="flex items-center justify-between gap-4">
                    <span className="text-sm font-semibold text-[#09090B] dark:text-white">
                      Sample Risk Check
                    </span>
                    <span className="text-xs font-mono tabular-nums text-neutral-500 dark:text-neutral-400">
                      0–100 scale
                    </span>
                  </div>

                  {/* Scenario Switcher */}
                  <div
                    role="tablist"
                    onKeyDown={(e) => {
                      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
                      e.preventDefault();
                      const i = PREVIEW_SCENARIOS.findIndex((sc) => sc.id === activeScenario.id);
                      const next = (i + (e.key === 'ArrowRight' ? 1 : -1) + PREVIEW_SCENARIOS.length) % PREVIEW_SCENARIOS.length;
                      setSelectedScenarioId(PREVIEW_SCENARIOS[next].id);
                      (e.currentTarget.children[next] as HTMLElement).focus();
                    }}
                    aria-label="Sample order risk scenarios"
                    className="grid grid-cols-3 gap-1 p-1 bg-neutral-100 dark:bg-neutral-900 rounded-lg"
                  >
                    {PREVIEW_SCENARIOS.map((sc) => {
                      const active = sc.id === activeScenario.id;
                      return (
                        <button
                          key={sc.id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          tabIndex={active ? 0 : -1}
                          onClick={() => setSelectedScenarioId(sc.id)}
                          className={`min-h-[40px] px-2.5 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap truncate ${
                            active
                              ? 'bg-white dark:bg-[#1A1A1E] text-black dark:text-white shadow-xs'
                              : 'text-neutral-600 dark:text-neutral-400 hover:text-black dark:hover:text-white'
                          }`}
                        >
                          {sc.tabLabel}
                        </button>
                      );
                    })}
                  </div>

                  {/* Order Facts Strip */}
                  <dl className="grid grid-cols-2 sm:grid-cols-4 gap-4 py-3 border-y border-neutral-200 dark:border-neutral-800">
                    <div>
                      <dt className="text-xs text-neutral-500 dark:text-neutral-400">Order</dt>
                      <dd className="text-xs font-mono font-semibold mt-1 tabular-nums">
                        {activeScenario.orderId}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-neutral-500 dark:text-neutral-400">Payment</dt>
                      <dd className="text-xs font-mono font-semibold mt-1">
                        {activeScenario.paymentMode}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-neutral-500 dark:text-neutral-400">Value</dt>
                      <dd className="text-xs font-mono font-semibold mt-1 tabular-nums">
                        ₹{activeScenario.orderValueInr.toLocaleString('en-IN')}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-neutral-500 dark:text-neutral-400">Pincode</dt>
                      <dd className="text-xs font-mono font-semibold mt-1 tabular-nums">
                        {activeScenario.pincode}
                      </dd>
                    </div>
                  </dl>

                  {/* Decision & Score Summary */}
                  <div aria-live="polite" className="flex items-center justify-between gap-4">
                    <div className={`inline-flex items-center gap-2 text-sm font-semibold ${statusTone}`}>
                      {activeScenario.statusKind === 'danger' && (
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                      )}
                      {activeScenario.statusKind === 'warn' && (
                        <Clock className="w-4 h-4 shrink-0" />
                      )}
                      {activeScenario.statusKind === 'safe' && (
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                      )}
                      <span>{activeScenario.decisionLabel}</span>
                    </div>
                    <span className={`text-sm font-mono font-bold tabular-nums ${statusTone}`}>
                      {activeScenario.heuristicScore}/100
                    </span>
                  </div>

                  {/* Reasons List */}
                  <ul className="space-y-2.5 text-sm text-neutral-600 dark:text-neutral-300">
                    {activeScenario.signals.map((sig) => (
                      <li key={sig} className="leading-snug">
                        {sig}
                      </li>
                    ))}
                  </ul>
                </div>

                {/* Preview Footer Action */}
                <div className="pt-4 border-t border-neutral-200 dark:border-neutral-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <span className="text-xs text-neutral-500 dark:text-neutral-400">
                    {activeScenario.actionNote}
                  </span>
                  <button
                    type="button"
                    onClick={onEnterWorkspace}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#00874E] dark:text-emerald-400 hover:underline underline-offset-4 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <span>Try it on sample orders</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Simple 3-Step Workflow */}
        <section
          id="how-it-works"
          className="border-t border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113]"
        >
          <div className="max-w-5xl mx-auto px-6 py-16 space-y-10">
            <div className="max-w-xl space-y-2">
              <h2 className="text-2xl lg:text-3xl font-bold font-display tracking-tight">
                From raw CSV to dispatch action in three steps.
              </h2>
              <p className="text-sm text-neutral-600 dark:text-neutral-400">
                Built to answer one question fast: which COD orders need confirmation before shipping.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-8 pt-2">
              {STEPS.map((item) => (
                <div
                  key={item.step}
                  className="pt-4 border-t border-neutral-200 dark:border-neutral-800 space-y-2"
                >
                  <div className="text-xs font-mono font-semibold text-[#00874E] dark:text-emerald-400">
                    Step {item.step}
                  </div>
                  <h3 className="text-base font-semibold text-[#09090B] dark:text-white">
                    {item.title}
                  </h3>
                  <p className="text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">
                    {item.description}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Core Checks (Asymmetric Split, Clean Hairlines) */}
        <section
          id="checks"
          className="border-t border-neutral-200 dark:border-neutral-800 max-w-5xl mx-auto px-6 py-16"
        >
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
            <div className="lg:col-span-5 space-y-3">
              <h2 className="text-2xl lg:text-3xl font-bold font-display tracking-tight">
                Transparent checks without black-box scores.
              </h2>
              <p className="text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">
                Every score breaks down into plain operational reasons—who returned before, which numbers overlap, and which zones fail delivery.
              </p>
              <div className="pt-2">
                <button
                  type="button"
                  onClick={onEnterWorkspace}
                  className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#00874E] dark:text-emerald-400 hover:underline underline-offset-4 cursor-pointer whitespace-nowrap"
                >
                  <span>Explore live workspace</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="lg:col-span-7 divide-y divide-neutral-200 dark:divide-neutral-800 border-y border-neutral-200 dark:border-neutral-800">
              {CAPABILITIES.map((cap) => (
                <div key={cap.index} className="py-5 flex flex-col sm:flex-row sm:items-baseline gap-2 sm:gap-6">
                  <span className="text-xs font-mono font-semibold text-neutral-500 dark:text-neutral-400 shrink-0 tabular-nums">
                    {cap.index}
                  </span>
                  <div className="space-y-1">
                    <h3 className="text-base font-semibold text-[#09090B] dark:text-white">
                      {cap.title}
                    </h3>
                    <p className="text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">
                      {cap.detail}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Early access (no invented proof; real result shows only once verified) */}
        <section
          id="early-access"
          className="border-t border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113]"
        >
          <div className="max-w-5xl mx-auto px-6 py-16 space-y-8">
            <div className="max-w-2xl space-y-3">
              <div className="text-xs font-semibold text-[#00874E] dark:text-emerald-400">
                Early access
              </div>
              <h2 className="text-2xl lg:text-3xl font-bold font-display tracking-tight">
                RTOIQ is new. We are looking for our first stores.
              </h2>
              <p className="text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">
                We don't have customer results to show yet, and we won't make any up. If you ship COD orders in India, try RTOIQ free during the beta and tell us what it catches. Your feedback shapes what we build next.
              </p>
            </div>

            {VERIFIED_RESULT && (
              <figure className="max-w-2xl rounded-xl border border-neutral-200 dark:border-neutral-800 p-6 space-y-2">
                <div className="text-lg font-semibold text-[#09090B] dark:text-white">
                  {VERIFIED_RESULT.result}
                </div>
                {VERIFIED_RESULT.quote && (
                  <blockquote className="text-sm text-neutral-600 dark:text-neutral-300 leading-relaxed">
                    {VERIFIED_RESULT.quote}
                  </blockquote>
                )}
                <figcaption className="text-xs text-neutral-500 dark:text-neutral-400">
                  {VERIFIED_RESULT.store}
                </figcaption>
              </figure>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleConnectShopify}
                className="group inline-flex items-center justify-center gap-2 min-h-[44px] px-6 py-2.5 text-sm font-semibold bg-[#00874E] hover:bg-[#006F40] text-white rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <span>Join the free beta</span>
                <ArrowRight className="w-4 h-4 transition-transform duration-150 group-hover:translate-x-0.5" />
              </button>
              <a
                href="/contact"
                onClick={(e) => {
                  e.preventDefault();
                  onNavigateLegal('/contact');
                }}
                className="text-sm font-semibold text-[#00874E] dark:text-emerald-400 hover:underline underline-offset-4"
              >
                Talk to us
              </a>
            </div>
          </div>
        </section>

        {/* Pricing (same catalog as billing) */}
        <section
          id="pricing"
          aria-labelledby="pricing-heading"
          className="border-t border-neutral-200 dark:border-neutral-800"
        >
          <div className="max-w-5xl mx-auto px-6 py-16 space-y-8">
            <div className="max-w-2xl space-y-3">
              <h2
                id="pricing-heading"
                className="text-2xl lg:text-3xl font-bold font-display tracking-tight"
              >
                Simple pricing. Free while we are in beta.
              </h2>
              <p className="text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">
                Every feature is free during the beta, and no card is needed. These are the plans we plan to offer after the beta. Nothing is charged during the beta.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
              {PRICING_PLANS.map((plan) => (
                <div
                  key={plan.name}
                  className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-6 flex flex-col gap-4"
                >
                  <div className="space-y-1">
                    <h3 className="text-base font-semibold text-[#09090B] dark:text-white">
                      {plan.name}
                    </h3>
                    <div className="flex items-baseline gap-1.5">
                      <span className="text-3xl font-bold font-display tabular-nums">
                        {plan.price}
                      </span>
                      <span className="text-xs text-neutral-500 dark:text-neutral-400">
                        {plan.period}
                      </span>
                    </div>
                    <p className="text-sm text-neutral-600 dark:text-neutral-300">{plan.orders}</p>
                  </div>
                  <ul className="space-y-2 text-sm text-neutral-600 dark:text-neutral-400">
                    {plan.features.map((f) => (
                      <li key={f} className="flex items-start gap-2">
                        <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0 text-[#00874E] dark:text-emerald-400" />
                        <span>{f}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              Building on RTOIQ?{' '}
              <a
                href="/developers"
                className="font-semibold text-[#00874E] dark:text-emerald-400 hover:underline underline-offset-4"
              >
                See the developer page
              </a>
              .
            </p>
          </div>
        </section>

        {/* FAQ (also emitted as FAQPage structured data from the same source) */}
        <section
          id="faq"
          aria-labelledby="faq-heading"
          className="border-t border-neutral-200 dark:border-neutral-800"
        >
          <div className="max-w-5xl mx-auto px-6 py-16 lg:py-20">
            <h2
              id="faq-heading"
              className="text-2xl lg:text-3xl font-bold font-display tracking-tight mb-8"
            >
              RTO &amp; COD questions, answered
            </h2>
            <div className="divide-y divide-neutral-200 dark:divide-neutral-800 border-y border-neutral-200 dark:border-neutral-800">
              {LANDING_FAQ.map((item) => (
                <details key={item.question} className="group py-4">
                  <summary className="cursor-pointer list-none flex items-center justify-between gap-4 text-base font-semibold text-[#09090B] dark:text-white">
                    <h3 className="text-base font-semibold">{item.question}</h3>
                    <span
                      aria-hidden="true"
                      className="text-neutral-400 transition-transform group-open:rotate-45 text-xl leading-none"
                    >
                      +
                    </span>
                  </summary>
                  <p className="mt-3 text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed max-w-3xl">
                    {item.answer}
                  </p>
                </details>
              ))}
            </div>
            <nav aria-label="RTO guides" className="mt-8 flex flex-wrap gap-x-6 gap-y-2 text-sm">
              <a href="/reduce-rto" className="font-semibold text-[#00874E] dark:text-emerald-400 hover:underline underline-offset-4">
                How to reduce RTO on COD orders
              </a>
              <a href="/what-is-rto" className="font-semibold text-[#00874E] dark:text-emerald-400 hover:underline underline-offset-4">
                What is RTO in e-commerce?
              </a>
              <a href="/shopify-rto" className="font-semibold text-[#00874E] dark:text-emerald-400 hover:underline underline-offset-4">
                Shopify RTO guide
              </a>
              <a href="/woocommerce-rto" className="font-semibold text-[#00874E] dark:text-emerald-400 hover:underline underline-offset-4">
                WooCommerce RTO guide
              </a>
              <a href="/guides" className="font-semibold text-[#00874E] dark:text-emerald-400 hover:underline underline-offset-4">
                All RTO guides →
              </a>
            </nav>
          </div>
          <script
            type="application/ld+json"
            // Safe: built from static, escaped data in src/seo/faq.ts.
            dangerouslySetInnerHTML={{ __html: buildFaqJsonLd() }}
          />
        </section>

        {/* Privacy & Simple Closing CTA */}
        <section
          id="privacy"
          className="border-t border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113]"
        >
          <div className="max-w-5xl mx-auto px-6 py-16">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-8">
              <div className="space-y-3 max-w-xl">
                <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#00874E] dark:text-emerald-400">
                  <ShieldCheck className="w-4 h-4" />
                  <span>Privacy &amp; Workspace Controls</span>
                </div>
                <h2 className="text-2xl font-bold font-display tracking-tight">
                  Ready to inspect your orders?
                </h2>
                <p className="text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">
                  Keep customer phones masked on screen, store credentials encrypted when signed in, and export or delete your account anytime.
                </p>
              </div>

              <button
                type="button"
                onClick={onEnterWorkspace}
                className="group inline-flex items-center justify-center gap-2 min-h-[44px] px-6 py-3 text-sm font-semibold bg-[#00874E] hover:bg-[#006F40] text-white rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 self-start lg:self-auto"
              >
                <span>Open Workspace</span>
                <ArrowRight className="w-4 h-4 transition-transform duration-150 group-hover:translate-x-0.5" />
              </button>
            </div>
          </div>
        </section>
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-neutral-200 dark:border-neutral-800 bg-[#FAFAFA] dark:bg-[#09090B]">
        <div className="max-w-5xl mx-auto px-6 py-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs text-neutral-500 dark:text-neutral-400">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <RtoiqLogo variant="full" className="h-4 w-auto" />
            {LEGAL_ROUTES.map((item) => (
              <a
                key={item.path}
                href={item.path}
                onClick={(e) => {
                  e.preventDefault();
                  onNavigateLegal(item.path);
                }}
                className="hover:text-black dark:hover:text-white underline underline-offset-4 whitespace-nowrap"
              >
                {item.shortLabel}
              </a>
            ))}
            <a
              href="/guides"
              className="hover:text-black dark:hover:text-white underline underline-offset-4 whitespace-nowrap"
            >
              RTO Guides
            </a>
            <a
              href="/developers"
              className="hover:text-black dark:hover:text-white underline underline-offset-4 whitespace-nowrap"
            >
              Developers
            </a>
            {onOpenLegal && (
              <button
                type="button"
                onClick={() => onOpenLegal('compliance')}
                className="hover:text-black dark:hover:text-white underline underline-offset-4 cursor-pointer whitespace-nowrap"
              >
                Privacy controls
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={onToggleTheme}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-1.5 border border-neutral-200 dark:border-neutral-800 rounded-lg hover:bg-white dark:hover:bg-neutral-900 text-neutral-700 dark:text-neutral-300 cursor-pointer whitespace-nowrap self-start sm:self-auto"
          >
            {theme === 'dark' ? (
              <>
                <Sun className="w-3.5 h-3.5" />
                <span>Light mode</span>
              </>
            ) : (
              <>
                <Moon className="w-3.5 h-3.5" />
                <span>Dark mode</span>
              </>
            )}
          </button>
        </div>
      </footer>
    </div>
  );
};
