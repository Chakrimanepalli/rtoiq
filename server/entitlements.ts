import { getServerConfig } from './env.ts';
import {
  getAmountMinorForPlan,
  OPEN_ACCESS_LIMITS,
  SAAS_PLAN_CATALOG,
  type BillingCycle,
  type SaasPlanId,
} from './plansCatalog.ts';
import type { EntitlementSnapshot, SubscriptionRecord } from './types.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
const GRACE_FALLBACK_DAYS = 7;

export const PLAN_RANK: Record<SaasPlanId, number> = {
  FREE: 0,
  PRO: 1,
  BUSINESS: 2,
  ENTERPRISE: 3,
};

export function computeEntitlementsSnapshot(
  sub: SubscriptionRecord,
  nowMs: number = Date.now()
): { effectivePlanId: SaasPlanId; entitlements: EntitlementSnapshot } {
  if (getServerConfig().openAccessMode) {
    return {
      effectivePlanId: 'ENTERPRISE',
      entitlements: {
        tenantId: sub.tenantId,
        planId: 'ENTERPRISE',
        status: 'ACTIVE',
        daysLeft: 0,
        isGracePeriod: false,
        cancelAtPeriodEnd: false,
        currentPeriodStart: sub.currentPeriodStart,
        currentPeriodEnd: sub.currentPeriodEnd,
        gracePeriodEndsAt: null,
        scheduledPlanId: null,
        limits: OPEN_ACCESS_LIMITS,
      },
    };
  }

  let effectivePlanId: SaasPlanId = sub.planId;
  const periodEndMs = Date.parse(sub.currentPeriodEnd);
  const graceEndsMs = sub.gracePeriodEndsAt ? Date.parse(sub.gracePeriodEndsAt) : null;

  if (
    sub.status === 'CANCELED' ||
    sub.status === 'EXPIRED' ||
    sub.status === 'HALTED' ||
    sub.status === 'COMPLETED' ||
    sub.status === 'AUTHENTICATED'
  ) {
    effectivePlanId = 'FREE';
  } else if (sub.status === 'TRIALING') {
    // Free trial: full access until the stored UTC expiry, then Free. No grace window.
    if (!Number.isFinite(periodEndMs) || periodEndMs <= nowMs) {
      effectivePlanId = 'FREE';
    }
  } else if (
    sub.status === 'PAST_DUE' ||
    sub.status === 'GRACE_PERIOD' ||
    sub.status === 'PENDING'
  ) {
    const expiryCutoff = graceEndsMs ?? periodEndMs + GRACE_FALLBACK_DAYS * DAY_MS;
    if (Number.isFinite(expiryCutoff) && expiryCutoff < nowMs) {
      effectivePlanId = 'FREE';
    }
  } else if (sub.planId !== 'FREE') {
    if (sub.cancelAtPeriodEnd && Number.isFinite(periodEndMs) && periodEndMs < nowMs) {
      effectivePlanId = 'FREE';
    } else if (
      !sub.cancelAtPeriodEnd &&
      Number.isFinite(periodEndMs) &&
      periodEndMs + GRACE_FALLBACK_DAYS * DAY_MS < nowMs
    ) {
      effectivePlanId = 'FREE';
    }
  }

  const isGracePeriod =
    sub.status === 'GRACE_PERIOD' || sub.status === 'PAST_DUE' || sub.status === 'PENDING';
  const targetEndMs =
    isGracePeriod && graceEndsMs && Number.isFinite(graceEndsMs) ? graceEndsMs : periodEndMs;
  const daysLeft = Number.isFinite(targetEndMs)
    ? Math.max(0, Math.ceil((targetEndMs - nowMs) / DAY_MS))
    : 0;

  return {
    effectivePlanId,
    entitlements: {
      tenantId: sub.tenantId,
      planId: effectivePlanId,
      status: sub.status,
      daysLeft,
      isGracePeriod,
      cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
      currentPeriodStart: sub.currentPeriodStart,
      currentPeriodEnd: sub.currentPeriodEnd,
      gracePeriodEndsAt: sub.gracePeriodEndsAt,
      scheduledPlanId: sub.scheduledPlanId,
      limits: SAAS_PLAN_CATALOG[effectivePlanId].limits,
    },
  };
}

export function calculateProrationCreditMinor(params: {
  currentSub: SubscriptionRecord;
  targetPlanId: SaasPlanId;
  targetBillingCycle: BillingCycle;
  currency: 'INR' | 'USD';
  nowMs?: number;
}): {
  prorationCreditMinor: number;
  grossAmountMinor: number;
  netAmountMinor: number;
  remainingRatio: number;
} {
  const nowMs = params.nowMs ?? Date.now();
  const grossAmountMinor = getAmountMinorForPlan(
    params.targetPlanId,
    params.targetBillingCycle,
    params.currency
  );

  const { effectivePlanId } = computeEntitlementsSnapshot(params.currentSub, nowMs);
  if (
    effectivePlanId === 'FREE' ||
    PLAN_RANK[params.targetPlanId] <= PLAN_RANK[effectivePlanId] ||
    params.currentSub.status !== 'ACTIVE'
  ) {
    return {
      prorationCreditMinor: 0,
      grossAmountMinor,
      netAmountMinor: grossAmountMinor,
      remainingRatio: 0,
    };
  }

  const startMs = Date.parse(params.currentSub.currentPeriodStart);
  const endMs = Date.parse(params.currentSub.currentPeriodEnd);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= nowMs || endMs <= startMs) {
    return {
      prorationCreditMinor: 0,
      grossAmountMinor,
      netAmountMinor: grossAmountMinor,
      remainingRatio: 0,
    };
  }

  const remainingRatio = Math.min(1, Math.max(0, (endMs - nowMs) / (endMs - startMs)));
  const currentPlanPaidMinor = getAmountMinorForPlan(
    effectivePlanId,
    params.currentSub.billingCycle,
    params.currency
  );
  const rawCredit = Math.round(currentPlanPaidMinor * remainingRatio);
  const prorationCreditMinor = Math.min(Math.max(0, grossAmountMinor - 100), rawCredit);
  const netAmountMinor = Math.max(0, grossAmountMinor - prorationCreditMinor);

  return {
    prorationCreditMinor,
    grossAmountMinor,
    netAmountMinor,
    remainingRatio,
  };
}
