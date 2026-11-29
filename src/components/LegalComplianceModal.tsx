import React, { useState } from 'react';
import { ExternalLink, X } from 'lucide-react';
import { CurrencyConfig } from '../utils/currency';
import {
  CURRENT_TERMS_VERSION,
  LEGAL_ROUTES,
  type LegalRouteSlug,
} from '../legal/constants';

export type LegalTab = 'privacy' | 'terms' | 'compliance';

interface Props {
  initialTab?: LegalTab;
  storeName: string;
  currencyConfig: CurrencyConfig;
  piiMaskingEnabled: boolean;
  onTogglePiiMasking: () => void;
  onNavigateLegal?: (path: LegalRouteSlug) => void;
  onClose: () => void;
}

export const LegalComplianceModal: React.FC<Props> = ({
  initialTab = 'privacy',
  storeName,
  currencyConfig,
  piiMaskingEnabled,
  onTogglePiiMasking,
  onNavigateLegal,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<LegalTab>(initialTab);

  const openLegalPath = (path: LegalRouteSlug) => {
    onClose();
    if (onNavigateLegal) {
      onNavigateLegal(path);
    } else if (typeof window !== 'undefined') {
      window.location.assign(path);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto">
      <div className="bg-white dark:bg-[#121417] border border-neutral-300 dark:border-neutral-800 max-w-3xl w-full overflow-hidden my-8 shadow-xl rounded-xl">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-neutral-200 dark:border-neutral-800 bg-[#FAF9F6] dark:bg-[#0B0C0E]">
          <div>
            <div className="text-xs font-mono text-neutral-500">
              RTOIQ Legal, Privacy &amp; Regional Governance ({currencyConfig.countryRegion})
            </div>
            <h2 className="text-base font-bold text-neutral-900 dark:text-white mt-0.5 font-display">
              {activeTab === 'privacy' && 'Privacy & DPDP / GDPR Controls'}
              {activeTab === 'terms' && 'Commercial Terms & Billing Policies'}
              {activeTab === 'compliance' && 'Regional Compliance & PII Privacy Controls'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close legal modal"
            className="p-1.5 text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation Strip */}
        <div className="px-6 py-2.5 border-b border-neutral-200 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#121417]">
          <div className="flex items-center border border-neutral-200 dark:border-neutral-800 bg-[#FAF9F6] dark:bg-[#0B0C0E] p-0.5 text-xs rounded-lg">
            <button
              type="button"
              onClick={() => setActiveTab('privacy')}
              className={`px-3 py-1.5 font-medium cursor-pointer whitespace-nowrap rounded-md ${
                activeTab === 'privacy'
                  ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-950'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
              }`}
            >
              Privacy Summary
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('terms')}
              className={`px-3 py-1.5 font-medium cursor-pointer whitespace-nowrap rounded-md ${
                activeTab === 'terms'
                  ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-950'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
              }`}
            >
              Terms &amp; Refunds
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('compliance')}
              className={`px-3 py-1.5 font-medium cursor-pointer whitespace-nowrap rounded-md ${
                activeTab === 'compliance'
                  ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-950'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
              }`}
            >
              Regional Rules &amp; PII Masking
            </button>
          </div>

          <div className="text-[11px] font-mono text-neutral-500">
            Active Framework: {currencyConfig.privacyRegulation}
          </div>
        </div>

        {/* Content Body */}
        <div className="p-6 max-h-[72vh] overflow-y-auto space-y-5 text-xs leading-relaxed text-neutral-700 dark:text-neutral-300">
          {(activeTab === 'privacy' || activeTab === 'terms') && (
            <div className="space-y-4">
              <div className="p-4 border border-neutral-200 dark:border-neutral-800 bg-[#FAF9F6] dark:bg-[#0B0C0E] rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <span className="font-semibold text-neutral-900 dark:text-white">
                    Published Legal Documents · Terms v{CURRENT_TERMS_VERSION}
                  </span>
                  <span className="text-neutral-500"> · Workspace: {storeName}</span>
                </div>
                <span className="font-mono text-[11px] text-neutral-600 dark:text-neutral-400">
                  {currencyConfig.privacyRegulation}
                </span>
              </div>

              {activeTab === 'privacy' ? (
                <div className="space-y-2.5">
                  <p>
                    Under <strong>India DPDP Act 2023</strong>, <strong>EU &amp; UK GDPR</strong>, and <strong>CCPA</strong>,{' '}
                    <strong>{storeName}</strong> acts as Data Fiduciary / Controller and RTOIQ processes order attributes solely as your Data Processor.
                  </p>
                  <p>
                    All risk scores (0–100) and RTO heuristic scores (2–98) are advisory operational indicators for human review. Account deletion uses a 30-day soft-delete grace period prior to permanent database &amp; Firestore erasure (with GST tax invoices retained 8 years per statutory mandate with personal email stripped).
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <p>
                    RTOIQ operates as an open COD &amp; RTO analytics workspace for evaluating order risk signals, identity rings, and courier delivery patterns.
                  </p>
                  <p>
                    Consult the published pages below for full platform terms, data privacy practices, security disclosure contact (<span className="font-mono">/.well-known/security.txt</span>), and the Data Processing Addendum template.
                  </p>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                {LEGAL_ROUTES.map((item) => (
                  <a
                    key={item.path}
                    href={item.path}
                    onClick={(e) => {
                      e.preventDefault();
                      openLegalPath(item.path);
                    }}
                    className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg border border-neutral-200 dark:border-neutral-800 hover:border-black dark:hover:border-white bg-white dark:bg-[#111113] transition-colors"
                  >
                    <span className="font-medium text-neutral-900 dark:text-white">{item.label}</span>
                    <ExternalLink className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
                  </a>
                ))}
              </div>
            </div>
          )}

          {activeTab === 'compliance' && (
            <div className="space-y-5">
              {/* Interactive PII Masking Control */}
              <div className="p-4 border border-neutral-300 dark:border-neutral-700 bg-[#FAF9F6] dark:bg-[#0B0C0E] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="text-xs font-semibold text-neutral-900 dark:text-white">
                    Staff PII Privacy Masking (GDPR / DPDP / PDPL Redaction Mode)
                  </div>
                  <p className="text-xs text-neutral-600 dark:text-neutral-400">
                    When enabled, buyer phone numbers (`90xxxx01`) and street addresses (`[Hidden] Lake Road`) are masked on screen so support staff can review risk scores without seeing raw personal contact details.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onTogglePiiMasking}
                  className={`px-4 py-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    piiMaskingEnabled
                      ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                      : 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-950'
                  }`}
                >
                  {piiMaskingEnabled
                    ? 'PII Masking: ON (Click to Show Full Details)'
                    : 'Enable PII Masking (Redact Phones & Addresses)'}
                </button>
              </div>

              {/* Curated Top 8 Global Markets Table */}
              <div>
                <h3 className="text-sm font-semibold text-neutral-900 dark:text-white mb-2">
                  Supported High-ROI Global Markets &amp; Regional Risk Playbook
                </h3>
                <p className="text-xs text-neutral-500 mb-3">
                  RTOIQ is purpose-built for the 8 global e-commerce markets where COD doorstep refusals (RTO) or post-delivery return abuse create the highest merchant losses:
                </p>

                <div className="border border-neutral-200 dark:border-neutral-800 overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-[#FAF9F6] dark:bg-[#0B0C0E] text-neutral-500">
                        <th className="py-2 px-3 font-medium">Region &amp; Currency</th>
                        <th className="py-2 px-3 font-medium">Market Archetype</th>
                        <th className="py-2 px-3 font-medium">Recommended Prevention Strategy</th>
                        <th className="py-2 px-3 font-medium">Privacy Law</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                      <tr>
                        <td className="py-2.5 px-3 font-mono font-semibold text-neutral-900 dark:text-white">
                          India (INR ₹)
                        </td>
                        <td className="py-2.5 px-3 text-amber-700 dark:text-amber-400 font-medium">
                          High COD &amp; RTO
                        </td>
                        <td className="py-2.5 px-3">
                          WhatsApp confirmation before dispatch + UPI digital checkout incentives
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px]">DPDP Act 2023</td>
                      </tr>
                      <tr>
                        <td className="py-2.5 px-3 font-mono font-semibold text-neutral-900 dark:text-white">
                          UAE (AED) &amp; Saudi (SAR)
                        </td>
                        <td className="py-2.5 px-3 text-amber-700 dark:text-amber-400 font-medium">
                          High COD &amp; RTO
                        </td>
                        <td className="py-2.5 px-3">
                          High-AOV COD gating + National/Makani address verification + Apple Pay/Mada
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px]">UAE / KSA PDPL</td>
                      </tr>
                      <tr>
                        <td className="py-2.5 px-3 font-mono font-semibold text-neutral-900 dark:text-white">
                          Brazil (BRL R$) &amp; Indonesia (IDR Rp)
                        </td>
                        <td className="py-2.5 px-3 text-amber-700 dark:text-amber-400 font-medium">
                          High COD &amp; RTO
                        </td>
                        <td className="py-2.5 px-3">
                          Convert outer-zone COD/Boleto orders to PIX / QRIS / GoPay
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px]">LGPD / UU PDP</td>
                      </tr>
                      <tr>
                        <td className="py-2.5 px-3 font-mono font-semibold text-neutral-900 dark:text-white">
                          United States (USD $) &amp; UK (GBP £)
                        </td>
                        <td className="py-2.5 px-3 text-[#C83E2B] dark:text-red-400 font-medium">
                          Serial Returns &amp; Wardrobing
                        </td>
                        <td className="py-2.5 px-3">
                          Flag &gt;50% return-rate buyers for warehouse inspection &amp; exchange-only credit
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px]">CCPA / UK GDPR</td>
                      </tr>
                      <tr>
                        <td className="py-2.5 px-3 font-mono font-semibold text-neutral-900 dark:text-white">
                          European Union (EUR €)
                        </td>
                        <td className="py-2.5 px-3 text-[#C83E2B] dark:text-red-400 font-medium">
                          BNPL &amp; 14-Day Return Abuse
                        </td>
                        <td className="py-2.5 px-3">
                          Restrict post-delivery BNPL for repeat returners; require SEPA/iDEAL
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px]">EU GDPR</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-neutral-200 dark:border-neutral-800 bg-[#FAF9F6] dark:bg-[#0B0C0E] flex flex-wrap items-center justify-between gap-3 text-xs">
          <span className="text-neutral-500">
            Risk signals are operational indicators for merchant review, not legal proof of consumer fraud.
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 font-medium text-white bg-neutral-900 hover:bg-neutral-800 dark:bg-neutral-100 dark:text-neutral-950 transition-colors cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
