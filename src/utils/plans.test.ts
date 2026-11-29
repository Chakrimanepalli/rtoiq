import { describe, it, expect } from 'vitest';
import {
  PLAN_CATALOG,
  checkOrderQuota,
  checkStoreQuota,
  checkTeamQuota,
  formatPlanLimit,
  getNextPlanTier,
  getPlanLimits,
  getRequiredPlanForFeature,
  loadWorkspacePlan,
  normalizePlanTier,
  saveWorkspacePlan,
} from './plans';

describe('Free, Pro, Business & Enterprise Plan Pricing and Limits', () => {
  it('defines capped Free/Pro/Business limits and unlimited (null) limits for Enterprise', () => {
    const free = getPlanLimits('FREE');
    const pro = getPlanLimits('PRO');
    const business = getPlanLimits('BUSINESS');
    const enterprise = getPlanLimits('ENTERPRISE');

    expect(free.maxOrders).toBe(500);
    expect(free.maxStores).toBe(1);
    expect(free.maxTeamMembers).toBe(1);
    expect(free.liveSyncWebhooks).toBe(false);
    expect(free.emailAlerts).toBe(false);
    expect(free.actionQueuesExport).toBe(false);
    expect(free.serverBackups).toBe(false);
    expect(free.checkoutRiskApi).toBe(false);
    expect(free.automatedPlaybooks).toBe(false);

    expect(pro.maxOrders).toBe(25_000);
    expect(pro.maxStores).toBe(5);
    expect(pro.maxTeamMembers).toBe(5);
    expect(pro.liveSyncWebhooks).toBe(true);
    expect(pro.emailAlerts).toBe(true);
    expect(pro.actionQueuesExport).toBe(true);
    expect(pro.serverBackups).toBe(true);
    expect(pro.checkoutRiskApi).toBe(false);
    expect(pro.automatedPlaybooks).toBe(false);

    expect(business.maxOrders).toBe(150_000);
    expect(business.maxStores).toBe(15);
    expect(business.maxTeamMembers).toBe(20);
    expect(business.checkoutRiskApi).toBe(true);
    expect(business.automatedPlaybooks).toBe(true);

    expect(enterprise.maxOrders).toBeNull();
    expect(enterprise.maxStores).toBeNull();
    expect(enterprise.maxTeamMembers).toBeNull();
    expect(enterprise.liveSyncWebhooks).toBe(true);
    expect(enterprise.emailAlerts).toBe(true);
    expect(enterprise.actionQueuesExport).toBe(true);
    expect(enterprise.serverBackups).toBe(true);
    expect(enterprise.checkoutRiskApi).toBe(true);
    expect(enterprise.automatedPlaybooks).toBe(true);

    expect(PLAN_CATALOG.FREE.priceInrMonthly).toBe(0);
    expect(PLAN_CATALOG.PRO.priceInrMonthly).toBe(799);
    expect(PLAN_CATALOG.BUSINESS.priceInrMonthly).toBe(1999);
    expect(PLAN_CATALOG.ENTERPRISE.priceInrMonthly).toBe(4499);
  });

  it('normalizes legacy max tier alias cleanly to ENTERPRISE', () => {
    expect(normalizePlanTier('max')).toBe('ENTERPRISE');
    expect(normalizePlanTier('free')).toBe('FREE');
    expect(normalizePlanTier('pro')).toBe('PRO');
    expect(normalizePlanTier('business')).toBe('BUSINESS');
  });

  it('enforces order, store, and team quotas cleanly across tiers', () => {
    expect(checkOrderQuota('FREE', 68, 200).allowed).toBe(true);
    const overFree = checkOrderQuota('FREE', 68, 500);
    expect(overFree.allowed).toBe(false);
    expect(overFree.projectedCount).toBe(568);
    expect(overFree.excess).toBe(68);
    expect(overFree.reason).toContain('Upgrade to Pro');

    expect(checkOrderQuota('PRO', 10_000, 10_000).allowed).toBe(true);
    const overPro = checkOrderQuota('PRO', 20_000, 10_000);
    expect(overPro.allowed).toBe(false);
    expect(overPro.reason).toContain('Upgrade to Business');

    const overBiz = checkOrderQuota('BUSINESS', 100_000, 100_000);
    expect(overBiz.allowed).toBe(false);
    expect(overBiz.reason).toContain('Upgrade to Enterprise for unlimited orders');

    expect(checkOrderQuota('ENTERPRISE', 1_000_000, 5_000_000).allowed).toBe(true);
    expect(checkOrderQuota('ENTERPRISE', 1_000_000, 5_000_000).limit).toBeNull();

    expect(checkStoreQuota('FREE', 1).allowed).toBe(false);
    expect(checkStoreQuota('PRO', 1).allowed).toBe(true);
    expect(checkStoreQuota('PRO', 5).allowed).toBe(false);
    expect(checkStoreQuota('BUSINESS', 15).reason).toContain('unlimited stores');
    expect(checkStoreQuota('ENTERPRISE', 10_000).allowed).toBe(true);

    expect(checkTeamQuota('FREE', 1).allowed).toBe(false);
    expect(checkTeamQuota('PRO', 1).allowed).toBe(true);
    expect(checkTeamQuota('PRO', 5).allowed).toBe(false);
    expect(checkTeamQuota('BUSINESS', 20).reason).toContain('unlimited team seats');
    expect(checkTeamQuota('ENTERPRISE', 10_000).allowed).toBe(true);
  });

  it('formats limits cleanly and resolves progression tiers', () => {
    expect(formatPlanLimit(500, true)).toBe('500');
    expect(formatPlanLimit(25_000, true)).toBe('25k');
    expect(formatPlanLimit(null, true)).toBe('Unlimited');

    expect(getNextPlanTier('FREE')).toBe('PRO');
    expect(getNextPlanTier('PRO')).toBe('BUSINESS');
    expect(getNextPlanTier('BUSINESS')).toBe('ENTERPRISE');
    expect(getNextPlanTier('ENTERPRISE')).toBeNull();

    expect(getRequiredPlanForFeature('live_sync', 'FREE')).toBe('PRO');
    expect(getRequiredPlanForFeature('checkout_api', 'PRO')).toBe('BUSINESS');
    expect(getRequiredPlanForFeature('playbooks', 'PRO')).toBe('BUSINESS');
    expect(getRequiredPlanForFeature('orders', 'FREE')).toBe('PRO');
    expect(getRequiredPlanForFeature('orders', 'PRO')).toBe('BUSINESS');
  });

  it('stores fallback tier strictly in volatile memory without localStorage authority', () => {
    const owner = `test_owner_${Date.now()}`;
    expect(loadWorkspacePlan(owner)).toBe('FREE');
    saveWorkspacePlan(owner, 'PRO');
    expect(loadWorkspacePlan(owner)).toBe('PRO');
    saveWorkspacePlan(owner, 'ENTERPRISE');
    expect(loadWorkspacePlan(owner)).toBe('ENTERPRISE');
  });
});
