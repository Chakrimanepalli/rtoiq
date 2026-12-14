import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';
import { analyseOrders, parseCsvToOrders } from './riskEngine';
import { SAMPLE_ORDERS_CSV } from '../data/sampleOrders';
import {
  computeMarketPulseMetrics,
  computeObservedRtoBands,
  computeSalesBreakdown,
  DEFAULT_UNIT_ECONOMICS_CONFIG,
  generate10kBenchmarkOrders,
  getRtoRiskBand,
  parseQuickPastedOrders,
  selectHighestRiskZone,
} from './salesMetrics';
import { buildAlertsFromAnalysis } from './datasetAlerts';
import {
  buildAdSuppressionListCsvString,
  buildPincodeBlocklistCsvString,
  buildWhatsappConfirmationQueueCsvString,
} from './exportReports';

describe('Phase 3 Sales Dashboard Metrics & Quick Order Intake', () => {
  it('computes accurate gross sales, net realized revenue, losses, AOV, and prepaid vs COD split', () => {
    const orders = parseCsvToOrders(SAMPLE_ORDERS_CSV);
    const analysis = analyseOrders(orders, { highRiskThreshold: 50 });
    const sales = computeSalesBreakdown(analysis.orders, analysis.summary);

    expect(sales.grossSales).toBe(analysis.summary.totalGmv);
    expect(sales.prepaidOrders + sales.codOrders).toBe(analysis.summary.totalOrders);
    expect(Number((sales.prepaidGmv + sales.codGmv).toFixed(2))).toBe(sales.grossSales);
    expect(Number((sales.prepaidSharePct + sales.codSharePct).toFixed(1))).toBe(100);
    expect(
      analysis.summary.deliveredOrders +
        analysis.summary.returnOrders +
        analysis.summary.rtoOrders +
        analysis.summary.cancelledOrders
    ).toBe(analysis.summary.totalOrders);
    expect(sales.netRealizedSales).toBe(
      Number(
        (sales.grossSales - (sales.lostToRto + sales.lostToReturns + sales.lostToCancelled)).toFixed(2)
      )
    );
    expect(sales.averageOrderValue).toBe(
      Number((sales.grossSales / analysis.summary.totalOrders).toFixed(2))
    );
    expect(sales.netRealizedSales).toBeGreaterThan(0);
    expect(sales.netRetentionPct).toBeGreaterThan(0);
    expect(sales.netRetentionPct).toBeLessThanOrEqual(100);
    expect(sales.averageOrderValue).toBeGreaterThan(0);
  });

  it('classifies RTO risk bands honestly and aggregates observed dataset RTO rates', () => {
    expect(getRtoRiskBand(10)).toBe('Low');
    expect(getRtoRiskBand(39)).toBe('Low');
    expect(getRtoRiskBand(40)).toBe('Medium');
    expect(getRtoRiskBand(79)).toBe('Medium');
    expect(getRtoRiskBand(80)).toBe('High');

    const orders = parseCsvToOrders(SAMPLE_ORDERS_CSV);
    const analysis = analyseOrders(orders, { highRiskThreshold: 50 });
    const bands = computeObservedRtoBands(analysis.orders);

    expect(bands).toHaveLength(3);
    expect(bands.map((b) => b.band)).toEqual(['Low', 'Medium', 'High']);
    const totalCount = bands.reduce((acc, b) => acc + b.orderCount, 0);
    expect(totalCount).toBe(analysis.orders.length);
  });

  it('guards Highest-Risk Delivery Zone with minimum-sample threshold (30 orders)', () => {
    const smallZones = [
      { pincode: '999999', orders: 2, codOrders: 2, codRtoOrders: 2, rtoOrders: 2, returnedOrders: 0, totalValue: 2000, rtoRate: 1.0 },
      { pincode: '560001', orders: 45, codOrders: 25, codRtoOrders: 15, rtoOrders: 15, returnedOrders: 3, totalValue: 55000, rtoRate: 15 / 45 },
    ];
    const selected = selectHighestRiskZone(smallZones, 30);
    expect(selected.isLowSample).toBe(false);
    expect(selected.zone?.pincode).toBe('560001');

    const allSmallZones = [
      { pincode: '999999', orders: 2, codOrders: 2, codRtoOrders: 2, rtoOrders: 2, returnedOrders: 0, totalValue: 2000, rtoRate: 1.0 },
      { pincode: '560001', orders: 10, codOrders: 5, codRtoOrders: 3, rtoOrders: 3, returnedOrders: 1, totalValue: 12000, rtoRate: 0.3 },
    ];
    const lowSampleSelection = selectHighestRiskZone(allSmallZones, 30);
    expect(lowSampleSelection.isLowSample).toBe(true);
    expect(lowSampleSelection.zone?.pincode).toBe('999999');
  });

  it('parses pasted Excel TSV rows and headerless CSV rows cleanly', () => {
    const tsvInput = [
      'ORD9001\t2026-10-12\tC901\t9876543210\t12 Main St\t560001\tPREPAID\t₹2,499\tDelivered\tno\tno\t',
      'ORD9002\t2026-10-13\tC902\t9876543211\t44 Park Rd\t400001\tCOD\t1850\tRTO\tno\tno\t',
    ].join('\n');

    const res = parseQuickPastedOrders(tsvInput);
    expect(res.error).toBeUndefined();
    expect(res.quarantinedCount).toBe(0);
    expect(res.orders).toHaveLength(2);
    expect(res.orders[0].orderValue).toBe(2499);
    expect(res.orders[0].paymentMode).toBe('PREPAID');
    expect(res.orders[1].orderStatus).toBe('RTO');
  });

  it('computes commercial D2C market KPIs (CM2, dead-freight burn, LTV, value brackets, and profit simulator) with 100% exact math', () => {
    const orders = parseCsvToOrders(SAMPLE_ORDERS_CSV);
    const analysis = analyseOrders(orders, { highRiskThreshold: 50 });
    const pulse = computeMarketPulseMetrics(
      analysis.orders,
      analysis.customers,
      analysis.pincodes,
      analysis.summary,
      DEFAULT_UNIT_ECONOMICS_CONFIG
    );

    expect(pulse.grossGmv).toBe(analysis.summary.totalGmv);
    expect(pulse.netRealizedRevenue).toBeGreaterThan(0);
    expect(pulse.contributionMarginCm2).toBe(
      Number(
        (
          pulse.netRealizedRevenue -
          pulse.estimatedCogs -
          pulse.forwardFreightSpend -
          pulse.reverseRtoFreightBurn -
          pulse.returnProcessingBurn
        ).toFixed(2)
      )
    );
    expect(pulse.breakEvenRoas).toBe(
      Number((pulse.grossGmv / pulse.contributionMarginCm2).toFixed(2))
    );
    expect(pulse.totalDeadFreightAndLogisticsBurn).toBeGreaterThan(0);
    expect(pulse.breakEvenRoas).toBeGreaterThan(1);
    expect(pulse.repeatPurchaseRatePct).toBeGreaterThan(0);
    expect(pulse.grossCustomerLtv).toBeGreaterThan(pulse.netRealizedCustomerLtv);
    expect(pulse.valueBrackets).toHaveLength(4);
    const totalBracketOrders = pulse.valueBrackets.reduce((acc, b) => acc + b.orders, 0);
    const totalBracketGmv = Number(
      pulse.valueBrackets.reduce((acc, b) => acc + b.gmv, 0).toFixed(2)
    );
    const totalBracketNet = Number(
      pulse.valueBrackets.reduce((acc, b) => acc + b.netRealized, 0).toFixed(2)
    );
    expect(totalBracketOrders).toBe(analysis.summary.totalOrders);
    expect(totalBracketGmv).toBe(pulse.grossGmv);
    expect(totalBracketNet).toBe(pulse.netRealizedRevenue);
    expect(pulse.preventedRtoOrdersCount).toBeGreaterThanOrEqual(0);
    expect(pulse.preventedRtoOrdersCount).toBeLessThanOrEqual(analysis.summary.rtoOrders);
    expect(pulse.projectedNetProfitUplift).toBeGreaterThanOrEqual(0);
    expect(pulse.projectedCm2AfterPolicy).toBe(
      Number((pulse.contributionMarginCm2 + pulse.projectedNetProfitUplift).toFixed(2))
    );

    const pinCsv = buildPincodeBlocklistCsvString(analysis.pincodes, 20, 'Prepaid');
    const waCsv = buildWhatsappConfirmationQueueCsvString(
      analysis.orders,
      analysis.customers,
      analysis.pincodes,
      50,
      20
    );
    const adCsv = buildAdSuppressionListCsvString(analysis.customers, 50);

    expect(pinCsv).toContain('recommended_checkout_action');
    expect(waCsv).toContain('verification_step');
    expect(adCsv).toContain('ad_audience_rule');
  });

  it('uses honest risk-signal wording (no misleading probability claims) across UI copy', () => {
    const srcDir = path.resolve(process.cwd(), 'src');
    const uiFiles = [
      'App.tsx',
      'components/CustomerReviewModal.tsx',
      'components/LegalComplianceModal.tsx',
      'components/SalesOrderIntakePanel.tsx',
      'components/SalesRevenueChart.tsx',
      'components/MarketKpiCommandCenter.tsx',
    ];
    for (const rel of uiFiles) {
      const content = fs.readFileSync(path.join(srcDir, rel), 'utf-8');
      expect(content).not.toMatch(/\bprobabilit(y|ies)\b/i);
    }
  });

  it('verifies 10,000-order synthetic dataset end-to-end across all dashboard KPIs, cohorts, brackets, alerts, and exports', () => {
    const orders10k = generate10kBenchmarkOrders();
    expect(orders10k).toHaveLength(10000);

    const analysis = analyseOrders(orders10k, { highRiskThreshold: 50 });
    const sales = computeSalesBreakdown(analysis.orders, analysis.summary);
    const pulse = computeMarketPulseMetrics(
      analysis.orders,
      analysis.customers,
      analysis.pincodes,
      analysis.summary,
      DEFAULT_UNIT_ECONOMICS_CONFIG
    );
    const topZone = selectHighestRiskZone(analysis.pincodes, 30);
    const alerts = buildAlertsFromAnalysis(
      analysis,
      (val) => `₹${val.toLocaleString('en-IN')}`,
      'Pincode',
      20
    );

    // 1. Order count & status partition identity
    expect(analysis.summary.totalOrders).toBe(10000);
    expect(
      analysis.summary.deliveredOrders +
        analysis.summary.returnOrders +
        analysis.summary.rtoOrders +
        analysis.summary.cancelledOrders
    ).toBe(10000);

    // 2. Payment mode partition identity
    expect(sales.prepaidOrders + sales.codOrders).toBe(10000);
    expect(Number((sales.prepaidGmv + sales.codGmv).toFixed(2))).toBe(sales.grossSales);
    expect(Number((sales.prepaidSharePct + sales.codSharePct).toFixed(1))).toBe(100);

    // 3. Revenue waterfall identity
    expect(sales.grossSales).toBe(analysis.summary.totalGmv);
    expect(sales.netRealizedSales).toBe(
      Number(
        (sales.grossSales - (sales.lostToRto + sales.lostToReturns + sales.lostToCancelled)).toFixed(2)
      )
    );

    // 4. Unit economics & CM2 exact identities
    expect(pulse.grossGmv).toBe(sales.grossSales);
    expect(pulse.netRealizedRevenue).toBe(sales.netRealizedSales);
    expect(pulse.contributionMarginCm2).toBe(
      Number(
        (
          pulse.netRealizedRevenue -
          pulse.estimatedCogs -
          pulse.forwardFreightSpend -
          pulse.reverseRtoFreightBurn -
          pulse.returnProcessingBurn
        ).toFixed(2)
      )
    );
    expect(pulse.projectedCm2AfterPolicy).toBe(
      Number((pulse.contributionMarginCm2 + pulse.projectedNetProfitUplift).toFixed(2))
    );

    // 5. Value brackets partition identity
    expect(pulse.valueBrackets.reduce((s, b) => s + b.orders, 0)).toBe(10000);
    expect(Number(pulse.valueBrackets.reduce((s, b) => s + b.gmv, 0).toFixed(2))).toBe(
      pulse.grossGmv
    );
    expect(Number(pulse.valueBrackets.reduce((s, b) => s + b.netRealized, 0).toFixed(2))).toBe(
      pulse.netRealizedRevenue
    );

    // 6. Customer & Pincode risk segmentation
    expect(
      analysis.summary.highRiskCustomers +
        analysis.summary.mediumRiskCustomers +
        analysis.summary.lowRiskCustomers
    ).toBe(analysis.customers.length);
    expect(analysis.pincodes.reduce((s, p) => s + p.orders, 0)).toBe(10000);
    expect(topZone.isLowSample).toBe(false);
    expect(topZone.zone).not.toBeNull();
    expect(alerts.length).toBeGreaterThan(0);

    console.log('--- 10K SYNTHETIC BENCHMARK FULL OUTPUT ---', {
      overviewKpis: {
        totalOrders: analysis.summary.totalOrders,
        totalSalesGmv: sales.grossSales,
        deliveredSales: sales.netRealizedSales,
        netRetentionPct: sales.netRetentionPct,
        returnsAndRtoValue: sales.lostToReturns + sales.lostToRto,
        lostToReturns: sales.lostToReturns,
        lostToRto: sales.lostToRto,
        lostToCancelled: sales.lostToCancelled,
        estimatedSavings: pulse.projectedNetProfitUplift,
        preventedRtoOrders: pulse.preventedRtoOrdersCount,
        averageOrderValue: sales.averageOrderValue,
      },
      orderStatusBreakdown: {
        deliveredOrders: analysis.summary.deliveredOrders,
        returnOrders: analysis.summary.returnOrders,
        refundOrders: analysis.summary.refundOrders,
        rtoOrders: analysis.summary.rtoOrders,
        cancelledOrders: analysis.summary.cancelledOrders,
        returnRatePct: Number((analysis.summary.returnRate * 100).toFixed(2)),
        rtoRatePct: Number((analysis.summary.rtoRate * 100).toFixed(2)),
      },
      paymentModeSplit: {
        prepaidOrders: sales.prepaidOrders,
        prepaidGmv: sales.prepaidGmv,
        prepaidSharePct: sales.prepaidSharePct,
        codOrders: sales.codOrders,
        codGmv: sales.codGmv,
        codSharePct: sales.codSharePct,
      },
      storeProfitAndMargin: {
        estimatedCogs: pulse.estimatedCogs,
        forwardFreightSpend: pulse.forwardFreightSpend,
        reverseRtoFreightBurn: pulse.reverseRtoFreightBurn,
        returnProcessingBurn: pulse.returnProcessingBurn,
        wastedShippingCost: pulse.totalDeadFreightAndLogisticsBurn,
        netProfitCm2: pulse.contributionMarginCm2,
        netProfitPct: pulse.contributionMarginPct,
        projectedCm2AfterRule: pulse.projectedCm2AfterPolicy,
        maxAdCostPerOrder: pulse.maxProfitableCac,
        minimumRoas: pulse.breakEvenRoas,
      },
      customersAndPincodes: {
        totalCustomers: analysis.customers.length,
        highRiskCustomers: analysis.summary.highRiskCustomers,
        mediumRiskCustomers: analysis.summary.mediumRiskCustomers,
        lowRiskCustomers: analysis.summary.lowRiskCustomers,
        repeatPurchaseRatePct: pulse.repeatPurchaseRatePct,
        totalPincodes: analysis.pincodes.length,
        highRtoPincodesAbove20Pct: analysis.pincodes.filter((p) => p.rtoRate * 100 >= 20).length,
        highestRtoPincode: topZone.zone?.pincode,
        highestRtoPincodeRatePct: Number(((topZone.zone?.rtoRate ?? 0) * 100).toFixed(1)),
      },
      valueBrackets: pulse.valueBrackets,
      alertsGenerated: alerts.length,
    });
  });
});


describe('Sample workspace demo stays coherent', () => {
  it('leads with a COD RTO case and never shows savings with zero avoidable orders', () => {
    const analysis = analyseOrders(parseCsvToOrders(SAMPLE_ORDERS_CSV), { highRiskThreshold: 50 });
    const top = [...analysis.customers].sort((a, b) => b.riskScore - a.riskScore)[0];
    expect(top.riskLevel).toBe('High');
    expect(top.riskReasons).toMatch(/RTO/);
    expect(top.riskReasons).not.toMatch(/3 or more returns/);

    const pulse = computeMarketPulseMetrics(
      analysis.orders,
      analysis.customers,
      analysis.pincodes,
      analysis.summary,
      DEFAULT_UNIT_ECONOMICS_CONFIG
    );
    if (pulse.projectedNetProfitUplift > 0) {
      expect(pulse.preventedRtoOrdersCount + pulse.preventedReturnOrdersCount).toBeGreaterThan(0);
    }
    expect(pulse.preventedRtoOrdersCount).toBeGreaterThan(0);
  });
});
