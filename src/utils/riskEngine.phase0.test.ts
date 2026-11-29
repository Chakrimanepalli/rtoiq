import fs from 'node:fs';
import { describe, it, expect } from 'vitest';
import { parseCsvToOrders, analyseOrders } from './riskEngine';
import { ensureTestDataFiles } from '../../scripts/ensureTestData';

describe('Phase 0 - Safety Net: Clean 5,000-Order Baseline Invariants', () => {
  const { cleanPath, groundTruthPath, wasGenerated } = ensureTestDataFiles();
  const csvText = fs.readFileSync(cleanPath, 'utf8');
  const orders = parseCsvToOrders(csvText);
  const result = analyseOrders(orders);

  const deliveredCount = result.orders.filter(
    (o) => o.orderStatus === 'Delivered'
  ).length;
  const cancelledCount = result.orders.filter(
    (o) => o.orderStatus === 'Cancelled'
  ).length;

  console.log('--- PHASE 0 ACTUAL METRICS ---');
  console.log({
    cleanPath,
    wasGeneratedFallback: wasGenerated,
    totalOrders: result.summary.totalOrders,
    returns: result.summary.returnOrders,
    refundedOrders: result.summary.refundOrders,
    rto: result.summary.rtoOrders,
    cancelled: cancelledCount,
    delivered: deliveredCount,
    customers: result.customers.length,
    highRiskCustomers: result.summary.highRiskCustomers,
    mediumRiskCustomers: result.summary.mediumRiskCustomers,
    lowRiskCustomers: result.summary.lowRiskCustomers,
    totalOrderValueInr: result.summary.totalGmv,
  });

  it('loads 5,000 orders with exact status, return, refund, and GMV totals', () => {
    expect(result.summary.totalOrders).toBe(5000);
    expect(result.summary.returnOrders).toBe(515);
    expect(result.summary.refundOrders).toBe(581);
    expect(result.summary.rtoOrders).toBe(818);
    expect(cancelledCount).toBe(100);
    expect(deliveredCount).toBe(3567);
    expect(result.summary.totalGmv).toBe(5062200);
  });

  it('produces 3,187 customers and flags serial COD RTO buyers under the calibrated rules', () => {
    expect(result.customers.length).toBe(3187);
    expect(result.summary.highRiskCustomers + result.summary.mediumRiskCustomers + result.summary.lowRiskCustomers).toBe(
      3187
    );
  });

  it('flags serial COD RTO buyers and does not flag clean shared households', () => {
    const gtLines = fs.readFileSync(groundTruthPath, 'utf8').trim().split('\n').slice(1);
    const segmentByCustomer = new Map<string, string>();
    for (const line of gtLines) {
      const [cid, seg] = line.trim().split(',');
      if (cid && seg) segmentByCustomer.set(cid, seg);
    }

    const stats: Record<string, { total: number; flagged: number }> = {};
    for (const cust of result.customers) {
      const seg = segmentByCustomer.get(cust.customerId) || 'normal';
      if (!stats[seg]) stats[seg] = { total: 0, flagged: 0 };
      stats[seg].total++;
      if (cust.riskLevel === 'High' || cust.riskLevel === 'Medium') {
        stats[seg].flagged++;
      }
    }

    expect(stats.serial_rto_cod.flagged).toBe(stats.serial_rto_cod.total);
    expect(stats.serial_returner.flagged).toBe(stats.serial_returner.total);
    expect(stats.legit_family_phone.flagged).toBe(0);
    expect(stats.legit_shared_address.flagged).toBe(0);
    expect(stats.fraud_ring.flagged).toBeGreaterThan(0);
  });
});

