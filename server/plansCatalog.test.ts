import { describe, expect, it } from 'vitest';
import { PLAN_CATALOG, PLAN_ORDER } from '../src/utils/plans.ts';
import { SAAS_PLAN_CATALOG, SAAS_PLAN_ORDER } from './plansCatalog.ts';

// The homepage and in-app plan cards read src/utils/plans.ts; billing charges
// from server/plansCatalog.ts. They must never show different prices or limits.
describe('Plan prices shown to merchants match what billing charges', () => {
  it('has the same plans, prices and limits in the client and server catalogs', () => {
    expect(PLAN_ORDER).toEqual(SAAS_PLAN_ORDER);
    for (const id of SAAS_PLAN_ORDER) {
      const server = SAAS_PLAN_CATALOG[id];
      const client = PLAN_CATALOG[id];
      expect(client.name).toBe(server.name);
      expect(client.priceInrMonthly).toBe(server.priceInrMonthly);
      expect(client.priceInrAnnualMonthly).toBe(server.priceInrAnnualMonthly);
      expect(client.priceUsdMonthly).toBe(server.priceUsdMonthly);
      expect(client.priceUsdAnnualMonthly).toBe(server.priceUsdAnnualMonthly);
      expect(client.limits.maxOrders).toBe(server.limits.maxOrdersPerMonth);
      expect(client.limits.maxStores).toBe(server.limits.maxWorkspaces);
      expect(client.limits.maxTeamMembers).toBe(server.limits.maxTeamMembers);
    }
  });
});
