export const CURRENT_TERMS_VERSION = '2026-11-21';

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
    title: 'Privacy Policy & DPDP / GDPR Notice',
  },
  {
    path: '/terms',
    label: 'Terms of Service',
    shortLabel: 'Terms',
    title: 'Commercial B2B SaaS Terms of Service',
  },
  {
    path: '/refund-policy',
    label: 'Refund & Cancellation',
    shortLabel: 'Refund Policy',
    title: 'Subscription Billing, Cancellation & Refund Policy',
  },
  {
    path: '/security',
    label: 'Security & Disclosure',
    shortLabel: 'Security',
    title: 'Security Architecture & Vulnerability Disclosure',
  },
  {
    path: '/dpa',
    label: 'Data Processing Addendum',
    shortLabel: 'DPA',
    title: 'Data Processing Addendum (DPDP Act 2023 & GDPR)',
  },
  {
    path: '/contact',
    label: 'Contact & Grievance',
    shortLabel: 'Contact',
    title: 'Contact, Support & Grievance Redressal',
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
