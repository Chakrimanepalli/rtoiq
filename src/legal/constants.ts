export const CURRENT_TERMS_VERSION = '2026-12-21';

/**
 * Who runs RTOIQ and how to reach them. The legal pages read these values
 * through fillLegalTemplate(), so a change here updates every page at once.
 * Never put a registered office, GSTIN or company number here unless one
 * really exists.
 */
export const LEGAL_DETAILS = {
  /** Full legal name of the person or business that runs RTOIQ. Null until confirmed. */
  operatorName: 'Manepalli Satyadeva Praveen Chakravarthi' as string | null,
  /** Town and state shown next to the operator's name. Null until confirmed. */
  operatorLocation: 'Anakapalli, Andhra Pradesh' as string | null,
  effectiveDate: '21 December 2026',
  supportEmail: 'support@rtoiq.com',
  privacyEmail: 'privacy@rtoiq.com',
  securityEmail: 'security@rtoiq.com',
};

export function describeOperator(): string {
  const { operatorName, operatorLocation } = LEGAL_DETAILS;
  if (operatorName && operatorLocation) {
    return `${operatorName}, an individual based in ${operatorLocation}, India`;
  }
  if (operatorName) return `${operatorName}, an individual based in India`;
  return 'the individual who operates RTOIQ from India';
}

/** Replaces {{TOKENS}} in the legal markdown with LEGAL_DETAILS values. */
export function fillLegalTemplate(markdown: string): string {
  const values: Record<string, string> = {
    OPERATOR: describeOperator(),
    EFFECTIVE_DATE: LEGAL_DETAILS.effectiveDate,
    VERSION: CURRENT_TERMS_VERSION,
    SUPPORT_EMAIL: LEGAL_DETAILS.supportEmail,
    PRIVACY_EMAIL: LEGAL_DETAILS.privacyEmail,
    SECURITY_EMAIL: LEGAL_DETAILS.securityEmail,
  };
  return markdown.replace(/\{\{([A-Z_]+)\}\}/g, (whole, key: string) => values[key] ?? whole);
}

export type LegalRouteSlug =
  | '/privacy'
  | '/terms'
  | '/refund-policy'
  | '/security'
  | '/dpa'
  | '/contact';

export interface LegalRouteMeta {
  path: LegalRouteSlug;
  label: string;
  shortLabel: string;
  title: string;
}

export const LEGAL_ROUTES: LegalRouteMeta[] = [
  {
    path: '/privacy',
    label: 'Privacy Policy',
    shortLabel: 'Privacy',
    title: 'Privacy Policy',
  },
  {
    path: '/terms',
    label: 'Terms of Service',
    shortLabel: 'Terms',
    title: 'Terms of Service',
  },
  {
    path: '/refund-policy',
    label: 'Refund & Cancellation',
    shortLabel: 'Refund Policy',
    title: 'Billing, Cancellation and Refund Policy',
  },
  {
    path: '/security',
    label: 'Security & Disclosure',
    shortLabel: 'Security',
    title: 'Security and Vulnerability Reporting',
  },
  {
    path: '/dpa',
    label: 'Data Processing Addendum',
    shortLabel: 'DPA',
    title: 'Data Processing Addendum',
  },
  {
    path: '/contact',
    label: 'Contact & Grievance',
    shortLabel: 'Contact',
    title: 'Contact and Grievances',
  },
];

export function matchLegalRoute(pathname: string): LegalRouteSlug | null {
  const cleaned = String(pathname || '')
    .trim()
    .toLowerCase()
    .replace(/\/+$/, '');
  const found = LEGAL_ROUTES.find((r) => r.path === cleaned);
  return found ? found.path : null;
}
