export type SaasPlanId = 'FREE' | 'PRO' | 'BUSINESS' | 'ENTERPRISE';
export type BillingCycle = 'MONTHLY' | 'ANNUAL';

export interface SaasPlanLimits {
  maxOrdersPerMonth: number | null;
  maxWorkspaces: number | null;
  maxTeamMembers: number | null;
  maxWebhooksPerMonth: number | null;
  maxRiskChecksPerMonth: number | null;
  maxEmailsPerMonth: number | null;
  maxRetentionDaysOrders: number;
  maxRetentionDaysAudit: number;
  maxRetentionDaysWebhooks: number;
  maxRetentionDaysBackups: number;
  liveSyncWebhooks: boolean;
  emailAlerts: boolean;
  actionQueuesExport: boolean;
  serverBackups: boolean;
  checkoutRiskApi: boolean;
  automatedPlaybooks: boolean;
}

export interface SaasPlanDefinition {
  id: SaasPlanId;
  name: string;
  badge?: string;
  tagline: string;
  priceInrMonthly: number;
  priceInrAnnualMonthly: number;
  priceUsdMonthly: number;
  priceUsdAnnualMonthly: number;
  limits: SaasPlanLimits;
  highlights: string[];
}

export const SAAS_PLAN_ORDER: SaasPlanId[] = ['FREE', 'PRO', 'BUSINESS', 'ENTERPRISE'];

export const SAAS_PLAN_CATALOG: Record<SaasPlanId, SaasPlanDefinition> = {
  FREE: {
    id: 'FREE',
    name: 'Free',
    tagline: 'Starter diagnostic workspace for early D2C stores',
    priceInrMonthly: 0,
    priceInrAnnualMonthly: 0,
    priceUsdMonthly: 0,
    priceUsdAnnualMonthly: 0,
    limits: {
      maxOrdersPerMonth: 500,
      maxWorkspaces: 1,
      maxTeamMembers: 1,
      maxWebhooksPerMonth: 0,
      maxRiskChecksPerMonth: 50,
      maxEmailsPerMonth: 0,
      maxRetentionDaysOrders: 90,
      maxRetentionDaysAudit: 90,
      maxRetentionDaysWebhooks: 30,
      maxRetentionDaysBackups: 30,
      liveSyncWebhooks: false,
      emailAlerts: false,
      actionQueuesExport: false,
      serverBackups: false,
      checkoutRiskApi: false,
      automatedPlaybooks: false,
    },
    highlights: [
      'Up to 500 orders/month & 1 workspace',
      'Owner-only access (1 seat)',
      'CSV cleaning, conflict audit & customer risk scoring',
      'Standard Orders CSV, Customers CSV & Summary PDF',
    ],
  },
  PRO: {
    id: 'PRO',
    name: 'Pro',
    badge: 'Most Popular',
    tagline: 'Live webhooks, action exports, backups & multi-seat ops',
    priceInrMonthly: 799,
    priceInrAnnualMonthly: 639,
    priceUsdMonthly: 12,
    priceUsdAnnualMonthly: 9,
    limits: {
      maxOrdersPerMonth: 25_000,
      maxWorkspaces: 5,
      maxTeamMembers: 5,
      maxWebhooksPerMonth: 10_000,
      maxRiskChecksPerMonth: 2_500,
      maxEmailsPerMonth: 500,
      maxRetentionDaysOrders: 365,
      maxRetentionDaysAudit: 365,
      maxRetentionDaysWebhooks: 90,
      maxRetentionDaysBackups: 90,
      liveSyncWebhooks: true,
      emailAlerts: true,
      actionQueuesExport: true,
      serverBackups: true,
      checkoutRiskApi: false,
      automatedPlaybooks: false,
    },
    highlights: [
      'Up to 25,000 orders/month & 5 workspaces',
      'Up to 5 team seats (Admin / Analyst / Viewer)',
      'Live Shopify, WooCommerce, Shiprocket & Delhivery webhooks',
      'Encrypted server backups, email risk alerts & action exports',
    ],
  },
  BUSINESS: {
    id: 'BUSINESS',
    name: 'Business',
    badge: 'Growth Teams',
    tagline: 'Real-time Checkout COD API, automated playbooks & scale',
    priceInrMonthly: 1999,
    priceInrAnnualMonthly: 1599,
    priceUsdMonthly: 29,
    priceUsdAnnualMonthly: 23,
    limits: {
      maxOrdersPerMonth: 150_000,
      maxWorkspaces: 15,
      maxTeamMembers: 20,
      maxWebhooksPerMonth: 100_000,
      maxRiskChecksPerMonth: 50_000,
      maxEmailsPerMonth: 5_000,
      maxRetentionDaysOrders: 730,
      maxRetentionDaysAudit: 1095,
      maxRetentionDaysWebhooks: 180,
      maxRetentionDaysBackups: 180,
      liveSyncWebhooks: true,
      emailAlerts: true,
      actionQueuesExport: true,
      serverBackups: true,
      checkoutRiskApi: true,
      automatedPlaybooks: true,
    },
    highlights: [
      'Up to 150,000 orders/month & 15 workspaces',
      'Up to 20 team seats with full RBAC & audit log',
      'Pre-Dispatch Checkout COD Risk API (/api/risk/check)',
      'Automated risk playbooks & API key management',
    ],
  },
  ENTERPRISE: {
    id: 'ENTERPRISE',
    name: 'Enterprise',
    badge: 'No Limits',
    tagline: 'Unlimited scale, agencies, MFA enforcement & dedicated SLA',
    priceInrMonthly: 4499,
    priceInrAnnualMonthly: 3599,
    priceUsdMonthly: 59,
    priceUsdAnnualMonthly: 47,
    limits: {
      maxOrdersPerMonth: null,
      maxWorkspaces: null,
      maxTeamMembers: null,
      maxWebhooksPerMonth: null,
      maxRiskChecksPerMonth: null,
      maxEmailsPerMonth: null,
      maxRetentionDaysOrders: 1825,
      maxRetentionDaysAudit: 2555,
      maxRetentionDaysWebhooks: 365,
      maxRetentionDaysBackups: 365,
      liveSyncWebhooks: true,
      emailAlerts: true,
      actionQueuesExport: true,
      serverBackups: true,
      checkoutRiskApi: true,
      automatedPlaybooks: true,
    },
    highlights: [
      'Unlimited orders, workspaces & team seats',
      'Unlimited real-time Checkout COD API & webhooks',
      'Organization MFA policy enforcement & extended retention',
      'Everything in Business + multi-brand agency scale',
    ],
  },
};

export function normalizePlanId(raw: unknown): SaasPlanId {
  const upper = String(raw || '').trim().toUpperCase();
  if (upper === 'PRO') return 'PRO';
  if (upper === 'BUSINESS') return 'BUSINESS';
  if (upper === 'ENTERPRISE' || upper === 'MAX') return 'ENTERPRISE';
  return 'FREE';
}

export const OPEN_ACCESS_LIMITS: SaasPlanLimits = {
  maxOrdersPerMonth: 25_000,
  maxWorkspaces: 5,
  maxTeamMembers: 5,
  maxWebhooksPerMonth: 5_000,
  maxRiskChecksPerMonth: 5_000,
  maxEmailsPerMonth: 50,
  maxRetentionDaysOrders: 90,
  maxRetentionDaysAudit: 90,
  maxRetentionDaysWebhooks: 30,
  maxRetentionDaysBackups: 30,
  liveSyncWebhooks: true,
  emailAlerts: true,
  actionQueuesExport: true,
  serverBackups: true,
  checkoutRiskApi: true,
  automatedPlaybooks: true,
};

export const OPEN_ACCESS_RESOURCE_CAPS = {
  maxApiKeys: 5,
  maxBackupsPerMonth: 20,
  maxBackupBytes: 5 * 1024 * 1024,
  maxEmailsPerDay: 15,
  maxInvitationsPerDay: 10,
  maxWebhooksPerDay: 1000,
} as const;

export function getAmountMinorForPlan(
  planId: SaasPlanId,
  billingCycle: BillingCycle,
  currency: 'INR' | 'USD' = 'INR'
): number {
  const plan = SAAS_PLAN_CATALOG[planId];
  if (!plan || planId === 'FREE') return 0;
  if (currency === 'USD') {
    const monthly = billingCycle === 'ANNUAL' ? plan.priceUsdAnnualMonthly : plan.priceUsdMonthly;
    const total = billingCycle === 'ANNUAL' ? monthly * 12 : monthly;
    return total * 100;
  }
  const monthly = billingCycle === 'ANNUAL' ? plan.priceInrAnnualMonthly : plan.priceInrMonthly;
  const total = billingCycle === 'ANNUAL' ? monthly * 12 : monthly;
  return total * 100;
}
