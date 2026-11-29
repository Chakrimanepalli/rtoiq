export type PlanTier = 'FREE' | 'PRO' | 'BUSINESS' | 'ENTERPRISE';

export type PlanGatedFeature =
  | 'orders'
  | 'stores'
  | 'team'
  | 'live_sync'
  | 'email_alerts'
  | 'action_queues'
  | 'backups'
  | 'checkout_api'
  | 'playbooks';

export interface PlanLimits {
  /** null means unlimited (no cap) */
  maxOrders: number | null;
  /** null means unlimited (no cap) */
  maxStores: number | null;
  /** null means unlimited (no cap) */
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

export interface PlanDefinition {
  id: PlanTier;
  name: string;
  badge?: string;
  tagline: string;
  priceInrMonthly: number;
  priceInrAnnualMonthly: number;
  priceUsdMonthly: number;
  priceUsdAnnualMonthly: number;
  limits: PlanLimits;
  highlights: string[];
}

export const PLAN_ORDER: PlanTier[] = ['FREE', 'PRO', 'BUSINESS', 'ENTERPRISE'];

export const PLAN_CATALOG: Record<PlanTier, PlanDefinition> = {
  FREE: {
    id: 'FREE',
    name: 'Free',
    tagline: 'Starter diagnostic workspace for early D2C stores',
    priceInrMonthly: 0,
    priceInrAnnualMonthly: 0,
    priceUsdMonthly: 0,
    priceUsdAnnualMonthly: 0,
    limits: {
      maxOrders: 500,
      maxStores: 1,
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
    tagline: 'Live webhooks, action exports, encrypted backups & multi-seat ops',
    priceInrMonthly: 799,
    priceInrAnnualMonthly: 639,
    priceUsdMonthly: 12,
    priceUsdAnnualMonthly: 9,
    limits: {
      maxOrders: 25_000,
      maxStores: 5,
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
    tagline: 'Real-time Checkout COD API, automated playbooks & agency growth',
    priceInrMonthly: 1999,
    priceInrAnnualMonthly: 1599,
    priceUsdMonthly: 29,
    priceUsdAnnualMonthly: 23,
    limits: {
      maxOrders: 150_000,
      maxStores: 15,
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
      'Automated risk playbooks & scoped API key management',
    ],
  },
  ENTERPRISE: {
    id: 'ENTERPRISE',
    name: 'Enterprise',
    badge: 'No Limits',
    tagline: 'Unlimited scale, agencies, MFA policy & dedicated SLA',
    priceInrMonthly: 4499,
    priceInrAnnualMonthly: 3599,
    priceUsdMonthly: 59,
    priceUsdAnnualMonthly: 47,
    limits: {
      maxOrders: null,
      maxStores: null,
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
      'Organization MFA enforcement & extended retention',
      'Everything in Business + multi-brand agency scale',
    ],
  },
};

export function normalizePlanTier(raw: unknown): PlanTier {
  const upper = String(raw || '').trim().toUpperCase();
  if (upper === 'PRO') return 'PRO';
  if (upper === 'BUSINESS') return 'BUSINESS';
  if (upper === 'ENTERPRISE' || upper === 'MAX') return 'ENTERPRISE';
  return 'FREE';
}

// Volatile in-memory fallback only (server billing in Postgres is authoritative — never localStorage)
const memoryPlanStore = new Map<string, PlanTier>();

function planKey(ownerId: string): string {
  return String(ownerId || 'demo').replace(/[^a-zA-Z0-9_-]/g, '_');
}

export function loadWorkspacePlan(ownerId: string): PlanTier {
  return memoryPlanStore.get(planKey(ownerId)) ?? 'FREE';
}

export function saveWorkspacePlan(ownerId: string, tier: PlanTier | string): void {
  memoryPlanStore.set(planKey(ownerId), normalizePlanTier(tier));
}

export function getPlanLimits(tier: PlanTier): PlanLimits {
  return PLAN_CATALOG[normalizePlanTier(tier)].limits;
}

export function formatPlanLimit(limit: number | null, compact = false): string {
  if (limit === null) return 'Unlimited';
  if (compact && limit >= 1000) return `${(limit / 1000).toLocaleString()}k`;
  return limit.toLocaleString();
}

export function getNextPlanTier(tier: PlanTier): PlanTier | null {
  const normalized = normalizePlanTier(tier);
  if (normalized === 'FREE') return 'PRO';
  if (normalized === 'PRO') return 'BUSINESS';
  if (normalized === 'BUSINESS') return 'ENTERPRISE';
  return null;
}

export function getRequiredPlanForFeature(
  feature: PlanGatedFeature,
  currentTier: PlanTier = 'FREE'
): PlanTier {
  const normalized = normalizePlanTier(currentTier);
  if (feature === 'checkout_api' || feature === 'playbooks') {
    return 'BUSINESS';
  }
  if (feature === 'orders' || feature === 'stores' || feature === 'team') {
    if (normalized === 'FREE') return 'PRO';
    if (normalized === 'PRO') return 'BUSINESS';
    return 'ENTERPRISE';
  }
  return 'PRO';
}

export function checkOrderQuota(
  tier: PlanTier,
  currentOrderCount: number,
  incomingOrderCount: number,
  replaceExisting = false
): {
  allowed: boolean;
  projectedCount: number;
  limit: number | null;
  excess: number;
  reason?: string;
} {
  const normalized = normalizePlanTier(tier);
  const limit = getPlanLimits(normalized).maxOrders;
  const base = replaceExisting ? 0 : Math.max(0, currentOrderCount);
  const projectedCount = base + Math.max(0, incomingOrderCount);
  if (limit === null) {
    return { allowed: true, projectedCount, limit: null, excess: 0 };
  }
  const excess = Math.max(0, projectedCount - limit);
  if (excess > 0) {
    const nextTier = getNextPlanTier(normalized);
    const nextLimit = nextTier ? PLAN_CATALOG[nextTier].limits.maxOrders : null;
    const upgradeMsg = nextTier
      ? nextLimit === null
        ? ` Upgrade to ${PLAN_CATALOG[nextTier].name} for unlimited orders.`
        : ` Upgrade to ${PLAN_CATALOG[nextTier].name} for up to ${nextLimit.toLocaleString()} orders.`
      : '';
    return {
      allowed: false,
      projectedCount,
      limit,
      excess,
      reason: `${PLAN_CATALOG[normalized].name} allows up to ${limit.toLocaleString()} orders per store (this action brings the store to ${projectedCount.toLocaleString()}).${upgradeMsg}`,
    };
  }
  return { allowed: true, projectedCount, limit, excess: 0 };
}

export function checkStoreQuota(
  tier: PlanTier,
  currentStoreCount: number
): { allowed: boolean; limit: number | null; reason?: string } {
  const normalized = normalizePlanTier(tier);
  const limit = getPlanLimits(normalized).maxStores;
  if (limit === null) {
    return { allowed: true, limit: null };
  }
  if (currentStoreCount >= limit) {
    const nextTier = getNextPlanTier(normalized);
    const nextLimit = nextTier ? PLAN_CATALOG[nextTier].limits.maxStores : null;
    const upgradeMsg = nextTier
      ? nextLimit === null
        ? ` Upgrade to ${PLAN_CATALOG[nextTier].name} for unlimited stores.`
        : ` Upgrade to ${PLAN_CATALOG[nextTier].name} to manage up to ${nextLimit} stores.`
      : '';
    return {
      allowed: false,
      limit,
      reason: `${PLAN_CATALOG[normalized].name} includes ${limit} store workspace${limit === 1 ? '' : 's'}.${upgradeMsg}`,
    };
  }
  return { allowed: true, limit };
}

export function checkTeamQuota(
  tier: PlanTier,
  currentTeamCount: number
): { allowed: boolean; limit: number | null; reason?: string } {
  const normalized = normalizePlanTier(tier);
  const limit = getPlanLimits(normalized).maxTeamMembers;
  if (limit === null) {
    return { allowed: true, limit: null };
  }
  if (currentTeamCount >= limit) {
    const nextTier = getNextPlanTier(normalized);
    const nextLimit = nextTier ? PLAN_CATALOG[nextTier].limits.maxTeamMembers : null;
    const upgradeMsg = nextTier
      ? nextLimit === null
        ? ` Upgrade to ${PLAN_CATALOG[nextTier].name} for unlimited team seats.`
        : ` Upgrade to ${PLAN_CATALOG[nextTier].name} to invite up to ${nextLimit} team members.`
      : '';
    return {
      allowed: false,
      limit,
      reason: `${PLAN_CATALOG[normalized].name} supports ${limit} seat${limit === 1 ? '' : 's'}.${upgradeMsg}`,
    };
  }
  return { allowed: true, limit };
}
