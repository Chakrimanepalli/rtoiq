import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  BarChart3,
  Bell,
  Calculator,
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  Lock,
  MapPin,
  Network,
  Plus,
  ShieldCheck,
  SlidersHorizontal,
  TrendingUp,
  Upload,
  Users,
  Webhook,
  X,
} from 'lucide-react';

interface OnboardingTutorialModalProps {
  postalLabel: string;
  onClose: () => void;
  onUploadCsv: () => void;
  onOpenManualIntake: () => void;
  onLoadDemoRing: () => void;
}

interface SlideItem {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  location: string;
  description: string;
}

interface TutorialSlide {
  id: string;
  step: string;
  tabLabel: string;
  title: string;
  subtitle: string;
  items: SlideItem[];
}

export const OnboardingTutorialModal: React.FC<OnboardingTutorialModalProps> = ({
  postalLabel,
  onClose,
  onUploadCsv,
  onOpenManualIntake,
  onLoadDemoRing,
}) => {
  const [stepIndex, setStepIndex] = useState(0);

  const slides: TutorialSlide[] = [
    {
      id: 'overview',
      step: '01',
      tabLabel: 'Overview',
      title: 'Store Overview, Trends & Profit Pulse',
      subtitle:
        'See store revenue versus return and RTO leakage at a glance, then model unit economics before changing checkout rules.',
      items: [
        {
          icon: BarChart3,
          title: 'KPIs, Live Slicers & Quick Audit',
          location: 'Overview Top Row',
          description: `Track GMV, delivered retention, return/RTO exposure, and savings filtered live by All Time / 30d / 7d and Prepaid vs. COD, with a switcher for High Risk Buyers, Recent Orders, and ${postalLabel}s.`,
        },
        {
          icon: TrendingUp,
          title: 'Weekly Trends & Cohort Matrix',
          location: 'Overview Report Toggle',
          description:
            'Expand the Weekly RTO & Prepaid vs. COD report to monitor weekly loss trajectories alongside repeat-buyer cohort behavior.',
        },
        {
          icon: Calculator,
          title: 'COD Savings & Margin Calculator (CM2)',
          location: 'Overview Calculator',
          description:
            'Tune COD risk cutoffs to project prevented RTOs, freight burn, estimated COGS, minimum ROAS, and net profit across 4 order-value brackets.',
        },
      ],
    },
    {
      id: 'import',
      step: '02',
      tabLabel: 'Import & Sync',
      title: 'Automated CSV Cleaning, Manual Intake & Live Sync',
      subtitle:
        'Bring exports from Shopify, WooCommerce, or Excel without manual cleanup, or stream live store and courier events.',
      items: [
        {
          icon: FileSpreadsheet,
          title: 'CSV Cleaning & Duplicate Checks',
          location: 'Upload Orders CSV',
          description:
            'Automatically maps columns, removes currency symbols, fixes dd/mm/yyyy dates, removes duplicate rows, and flags conflicting order IDs.',
        },
        {
          icon: Plus,
          title: 'Excel Paste & Order Ledger',
          location: 'Add / paste orders · Orders tab',
          description:
            'Paste tab-separated spreadsheet rows, log urgent single orders manually, or inspect and remove individual records anytime.',
        },
        {
          icon: Webhook,
          title: 'Live Connectors & Checkout Risk API',
          location: 'Live Connectors Modal',
          description:
            'Sync orders from Shopify and WooCommerce, stream Shiprocket/Delhivery NDR webhooks over SSE, or test real-time POST /api/risk/check pre-dispatch scoring.',
        },
      ],
    },
    {
      id: 'risk',
      step: '03',
      tabLabel: 'Risk & Rings',
      title: 'Buyer Risk Scoring, Case Reviews & Fraud Rings',
      subtitle:
        'Every buyer is scored 0–100 from return frequency and COD refusals, with automatic detection of multi-account identity rings.',
      items: [
        {
          icon: Users,
          title: '0–100 Risk Bands & Analyst Decisions',
          location: 'Customers Tab',
          description:
            'Filter High, Medium, or Low risk buyers, inspect full order timelines, and set Clear, Watchlist, Prepaid Only, or Hold for Call decisions.',
        },
        {
          icon: Network,
          title: 'Shared Phone & Address Ring Graph',
          location: 'Customers Tab · +40 Cluster Rule',
          description:
            'Links new accounts sharing phones or street addresses in an interactive graph. Testable anytime with the 73-Order Demo Ring.',
        },
        {
          icon: ShieldCheck,
          title: 'Ready-to-Run Ops Queues',
          location: 'Customers Export Bar',
          description:
            'Download WhatsApp COD Confirmation Queues and Ad Suppression Lists straight to CSV before dispatch.',
        },
      ],
    },
    {
      id: 'zones',
      step: '04',
      tabLabel: `${postalLabel}s`,
      title: `Delivery ${postalLabel} Heatmaps & Surge Simulation`,
      subtitle: `Pinpoint geographic COD failure hotspots without being misled by tiny 1-order samples.`,
      items: [
        {
          icon: MapPin,
          title: `Heatmap & 30-Order Minimum Floor`,
          location: `Delivery ${postalLabel}s Tab`,
          description: `Filter between All ${postalLabel}s, 30+ Orders (Reliable), and High RTO zones so low-volume noise never triggers false blocks.`,
        },
        {
          icon: TrendingUp,
          title: 'Live RTO Surge Simulator',
          location: `Delivery ${postalLabel}s Tab`,
          description: `Simulate sudden COD refusal spikes on any ${postalLabel} to preview alert triggers and downstream margin impact.`,
        },
        {
          icon: Download,
          title: `Prepaid-Only ${postalLabel} Blocklist`,
          location: 'Zone Export Bar',
          description: `Export a clean Prepaid-Only ${postalLabel} Blocklist CSV to restrict cash-on-delivery in high-loss regions.`,
        },
      ],
    },
    {
      id: 'controls',
      step: '05',
      tabLabel: 'Controls',
      title: 'Privacy, Team Access, Alerts & Safe Exports',
      subtitle:
        'Configure scoring thresholds, team roles, email alert routing, privacy masking, and workspace backups.',
      items: [
        {
          icon: Lock,
          title: 'PII Masking, 10+ Currencies & Theme',
          location: 'Left Sidebar',
          description:
            'Mask buyer phones and addresses across UI and exports via Hide Info, switch regional currencies, or toggle Light and Dark mode.',
        },
        {
          icon: Bell,
          title: 'Multi-Store Workspaces, Playbooks & Audit Trail',
          location: 'Sidebar & Store Settings',
          description:
            'Switch between multiple stores, automate high-value COD verification and ring holds, adjust scoring cutoffs, assign team roles, and export operator audit logs.',
        },
        {
          icon: SlidersHorizontal,
          title: 'Formula-Safe Exports, Email Alerts & Cloud Sync',
          location: 'Orders, Footer & Store Settings',
          description:
            'Route surge alerts via Resend or SMTP, export Scored Orders CSV, Summary PDF, or Workspace JSON archives, and sync or reset data anytime.',
        },
      ],
    },
  ];

  const totalSlides = slides.length;
  const activeSlide = slides[stepIndex];
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === totalSlides - 1;

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowRight') {
        setStepIndex((prev) => Math.min(totalSlides - 1, prev + 1));
      } else if (e.key === 'ArrowLeft') {
        setStepIndex((prev) => Math.max(0, prev - 1));
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, totalSlides]);

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4 sm:p-6 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Product walkthrough"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="w-full max-w-2xl bg-white dark:bg-[#111113] border border-neutral-200 dark:border-neutral-800 rounded-xl shadow-2xl overflow-hidden my-auto">
        {/* Header */}
        <div className="px-6 py-4 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 text-xs text-neutral-500 dark:text-neutral-400">
            <span className="font-mono tabular-nums font-medium text-neutral-900 dark:text-neutral-100">
              {activeSlide.step} / 0{totalSlides}
            </span>
            <span aria-hidden="true">·</span>
            <span>Quick Tour</span>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close tutorial"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <span>Skip</span>
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* 5-Slide Step Selector */}
        <div className="px-6 py-2.5 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#09090B]/60">
          <div className="grid grid-cols-5 gap-1">
            {slides.map((slide, idx) => {
              const active = idx === stepIndex;
              return (
                <button
                  key={slide.id}
                  type="button"
                  onClick={() => setStepIndex(idx)}
                  className={`px-2 py-1.5 text-xs rounded-md transition-colors cursor-pointer truncate whitespace-nowrap text-center ${
                    active
                      ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 font-semibold'
                      : 'text-neutral-500 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-200/60 dark:hover:bg-neutral-800/70 font-medium'
                  }`}
                >
                  <span className="font-mono tabular-nums opacity-70 mr-1 hidden sm:inline">
                    {slide.step}
                  </span>
                  {slide.tabLabel}
                </button>
              );
            })}
          </div>
        </div>

        {/* Slide Content */}
        <div className="p-6 sm:p-7 space-y-5">
          <div className="space-y-1.5">
            <h2 className="text-lg sm:text-xl font-semibold text-neutral-950 dark:text-white font-display leading-snug text-balance">
              {activeSlide.title}
            </h2>
            <p className="text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">
              {activeSlide.subtitle}
            </p>
          </div>

          <div className="divide-y divide-neutral-200 dark:divide-neutral-800 border-t border-b border-neutral-200 dark:border-neutral-800">
            {activeSlide.items.map((item) => {
              const Icon = item.icon;
              return (
                <div key={item.title} className="py-3.5 flex items-start gap-3.5">
                  <div className="mt-0.5 text-neutral-500 dark:text-neutral-400 shrink-0">
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <span className="text-xs font-semibold text-neutral-950 dark:text-white">
                        {item.title}
                      </span>
                      <span aria-hidden="true" className="text-neutral-300 dark:text-neutral-700 text-xs">
                        ·
                      </span>
                      <span className="text-xs font-mono text-neutral-500 dark:text-neutral-400">
                        {item.location}
                      </span>
                    </div>
                    <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed">
                      {item.description}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>

          {isLast && (
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={onUploadCsv}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-neutral-900 text-white hover:bg-neutral-800 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Upload Orders CSV</span>
                </button>
                <button
                  type="button"
                  onClick={onOpenManualIntake}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] hover:bg-neutral-50 dark:hover:bg-neutral-900 text-neutral-900 dark:text-white rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add / paste orders</span>
                </button>
              </div>
              <button
                type="button"
                onClick={onLoadDemoRing}
                className="inline-flex items-center gap-1 text-xs font-medium text-neutral-600 dark:text-neutral-300 hover:text-neutral-950 dark:hover:text-white underline underline-offset-4 cursor-pointer whitespace-nowrap shrink-0"
              >
                <span>Try 73-Order Demo Ring</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-neutral-50 dark:bg-[#09090B] border-t border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-4">
          <div className="flex items-center gap-1.5">
            {slides.map((slide, idx) => (
              <button
                key={slide.id}
                type="button"
                onClick={() => setStepIndex(idx)}
                aria-label={`Slide ${idx + 1}: ${slide.tabLabel}`}
                className={`h-1.5 rounded-full transition-[width,background-color] cursor-pointer ${
                  idx === stepIndex
                    ? 'w-5 bg-neutral-900 dark:bg-white'
                    : 'w-1.5 bg-neutral-300 dark:bg-neutral-700 hover:bg-neutral-400 dark:hover:bg-neutral-500'
                }`}
              />
            ))}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setStepIndex((prev) => Math.max(0, prev - 1))}
              disabled={isFirst}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] text-neutral-900 dark:text-white rounded-lg disabled:opacity-40 disabled:cursor-not-allowed hover:bg-neutral-50 dark:hover:bg-neutral-900 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Back</span>
            </button>

            {isLast ? (
              <button
                type="button"
                onClick={onClose}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium bg-neutral-900 text-white hover:bg-neutral-800 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <span>Finish</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setStepIndex((prev) => Math.min(totalSlides - 1, prev + 1))}
                className="inline-flex items-center gap-1 px-4 py-1.5 text-xs font-medium bg-neutral-900 text-white hover:bg-neutral-800 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <span>Next</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
