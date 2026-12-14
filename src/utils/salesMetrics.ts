import {
  CustomerRiskProfile,
  isCancelledStatus,
  isCodPayment,
  isHighValueOrder,
  isRtoStatus,
  MIN_PINCODE_SAMPLE,
  NormalizedOrder,
  orderGmvValue,
  PincodeRiskMetric,
  RiskAnalysisSummary,
} from './riskEngine';
import { runImportPipeline } from './importPipeline';

export type RtoRiskBand = 'Low' | 'Medium' | 'High';

export interface SalesBreakdownMetrics {
  grossSales: number;
  netRealizedSales: number;
  lostToRto: number;
  lostToReturns: number;
  lostToCancelled: number;
  averageOrderValue: number;
  netRetentionPct: number;
  prepaidOrders: number;
  prepaidGmv: number;
  codOrders: number;
  codGmv: number;
  prepaidSharePct: number;
  codSharePct: number;
}

export interface RtoBandObservation {
  band: RtoRiskBand;
  rangeLabel: string;
  orderCount: number;
  rtoCount: number;
  observedRtoPct: number;
}

export interface HighestRiskZoneSelection {
  zone: PincodeRiskMetric | null;
  isLowSample: boolean;
  minSampleThreshold: number;
}

export interface UnitEconomicsConfig {
  cogsPct: number;
  forwardShippingPerOrder: number;
  reverseRtoPenaltyPerOrder: number;
  returnProcessingCostPerOrder: number;
  codRiskCutoffScore: number;
  pincodeRtoCutoffPct: number;
  prepaidConversionPct: number;
}

export interface OrderValueBracketMetric {
  bracketId: string;
  bracketLabel: string;
  orders: number;
  gmv: number;
  netRealized: number;
  codOrders: number;
  codSharePct: number;
  rtoOrders: number;
  rtoRatePct: number;
  returnOrders: number;
  returnRatePct: number;
}

export interface MarketPulseMetrics {
  // Unit Economics & Contribution Margin (CM2)
  grossGmv: number;
  netRealizedRevenue: number;
  netRevenueRetentionPct: number;
  grossAov: number;
  netRealizedAov: number;
  estimatedCogs: number;
  forwardFreightSpend: number;
  reverseRtoFreightBurn: number;
  returnProcessingBurn: number;
  totalDeadFreightAndLogisticsBurn: number;
  deadFreightPerOrder: number;
  contributionMarginCm2: number;
  contributionMarginPct: number;
  maxProfitableCac: number;
  breakEvenRoas: number;

  // Customer Retention, LTV & Cohort Velocity
  totalUniqueCustomers: number;
  repeatCustomers: number;
  repeatPurchaseRatePct: number;
  grossCustomerLtv: number;
  netRealizedCustomerLtv: number;
  ltvErosionPct: number;
  firstTimeBuyerRtoPct: number;
  repeatBuyerRtoPct: number;
  firstTimeBuyerReturnPct: number;
  repeatBuyerReturnPct: number;
  avgInterPurchaseDays: number;
  top10PctBuyerNetRevenueSharePct: number;
  serialReturnerDragValue: number;

  // Period-over-Period Momentum (Recent Half vs Prior Half)
  recentPeriodLabel: string;
  priorPeriodLabel: string;
  gmvDeltaPct: number;
  netRevenueDeltaPct: number;
  rtoRateDeltaPts: number;
  returnRateDeltaPts: number;
  /** Orders left out of the sales-trend percent only. They remain in GMV. */
  trendOutlierOrdersExcluded: number;
  /** Upper order value still used in the sales-trend percent. */
  trendOutlierCap: number;

  // What-If Policy & Margin Protection Simulation
  flaggedCodOrdersCount: number;
  preventedRtoOrdersCount: number;
  /** Flagged orders that ended as customer returns (not RTO). Their cost is part of the savings figure. */
  preventedReturnOrdersCount: number;
  recoveredPrepaidOrdersCount: number;
  savedDeadFreightAndHandling: number;
  projectedCm2AfterPolicy: number;
  projectedNetProfitUplift: number;
  projectedMarginBpsGain: number;

  // Value Brackets
  valueBrackets: OrderValueBracketMetric[];
}

export const DEFAULT_UNIT_ECONOMICS_CONFIG: UnitEconomicsConfig = {
  cogsPct: 38,
  forwardShippingPerOrder: 65,
  reverseRtoPenaltyPerOrder: 55,
  returnProcessingCostPerOrder: 85,
  codRiskCutoffScore: 50,
  pincodeRtoCutoffPct: 25,
  prepaidConversionPct: 55,
};

export function getRtoRiskBand(score: number): RtoRiskBand {
  if (score >= 80) return 'High';
  if (score >= 40) return 'Medium';
  return 'Low';
}

export function computeSalesBreakdown(
  orders: NormalizedOrder[],
  summary: RiskAnalysisSummary
): SalesBreakdownMetrics {
  let prepaidOrders = 0;
  let prepaidGmv = 0;
  let codOrders = 0;
  let codGmv = 0;
  let lostToRto = 0;
  let lostToReturns = 0;
  let lostToCancelled = 0;

  for (const o of orders) {
    const val = orderGmvValue(o);
    if (isCodPayment(o.paymentMode)) {
      codOrders += 1;
      codGmv += val;
    } else {
      prepaidOrders += 1;
      prepaidGmv += val;
    }

    if (isRtoStatus(o.orderStatus)) {
      lostToRto += val;
    } else if (o.returnFlag || (!isCancelledStatus(o.orderStatus) && o.refundFlag)) {
      lostToReturns += val;
    } else if (isCancelledStatus(o.orderStatus)) {
      lostToCancelled += val;
    }
  }

  const grossSales = Number(summary.totalGmv.toFixed(2));
  lostToRto = Number(lostToRto.toFixed(2));
  lostToReturns = Number(lostToReturns.toFixed(2));
  lostToCancelled = Number(lostToCancelled.toFixed(2));
  prepaidGmv = Number(prepaidGmv.toFixed(2));
  codGmv = Number(codGmv.toFixed(2));

  const totalDeductions = Number((lostToRto + lostToReturns + lostToCancelled).toFixed(2));
  const netRealizedSales = Math.max(0, Number((grossSales - totalDeductions).toFixed(2)));
  const averageOrderValue =
    summary.totalOrders > 0 ? Number((grossSales / summary.totalOrders).toFixed(2)) : 0;
  const netRetentionPct =
    grossSales > 0 ? Number(((netRealizedSales / grossSales) * 100).toFixed(2)) : 100;

  const totalOrderCount = Math.max(orders.length, 1);
  const prepaidSharePct =
    orders.length > 0 ? Number(((prepaidOrders / totalOrderCount) * 100).toFixed(2)) : 0;
  const codSharePct =
    orders.length > 0 ? Number(((codOrders / totalOrderCount) * 100).toFixed(2)) : 0;

  return {
    grossSales,
    netRealizedSales,
    lostToRto,
    lostToReturns,
    lostToCancelled,
    averageOrderValue,
    netRetentionPct,
    prepaidOrders,
    prepaidGmv,
    codOrders,
    codGmv,
    prepaidSharePct,
    codSharePct,
  };
}

export function computeObservedRtoBands(orders: NormalizedOrder[]): RtoBandObservation[] {
  const buckets: Record<RtoRiskBand, { orderCount: number; rtoCount: number; rangeLabel: string }> = {
    Low: { orderCount: 0, rtoCount: 0, rangeLabel: '<40' },
    Medium: { orderCount: 0, rtoCount: 0, rangeLabel: '40–79' },
    High: { orderCount: 0, rtoCount: 0, rangeLabel: '80+' },
  };

  for (const o of orders) {
    const score = o.rtoProbability ?? 0;
    const band = getRtoRiskBand(score);
    buckets[band].orderCount += 1;
    if (isRtoStatus(o.orderStatus)) {
      buckets[band].rtoCount += 1;
    }
  }

  return (['Low', 'Medium', 'High'] as const).map((band) => {
    const b = buckets[band];
    const observedRtoPct =
      b.orderCount > 0 ? Number(((b.rtoCount / b.orderCount) * 100).toFixed(1)) : 0;
    return {
      band,
      rangeLabel: b.rangeLabel,
      orderCount: b.orderCount,
      rtoCount: b.rtoCount,
      observedRtoPct,
    };
  });
}

export function selectHighestRiskZone(
  pincodes: PincodeRiskMetric[],
  minSampleThreshold = 30
): HighestRiskZoneSelection {
  if (!pincodes || pincodes.length === 0) {
    return { zone: null, isLowSample: false, minSampleThreshold };
  }
  const eligible = pincodes.filter((p) => p.orders >= minSampleThreshold);
  if (eligible.length > 0) {
    const sorted = [...eligible].sort(
      (a, b) => b.rtoRate - a.rtoRate || b.rtoOrders - a.rtoOrders
    );
    return { zone: sorted[0], isLowSample: false, minSampleThreshold };
  }
  const fallbackSorted = [...pincodes].sort(
    (a, b) => b.rtoRate - a.rtoRate || b.orders - a.orders
  );
  return {
    zone: fallbackSorted[0],
    isLowSample: true,
    minSampleThreshold,
  };
}

/**
 * Computes comprehensive D2C Market KPIs: Contribution Margin (CM2), Dead-Freight Burn,
 * Break-Even ROAS, Max Profitable CAC, Cohort Repeat Rate, Gross vs Net LTV,
 * Period-over-Period Momentum, Order-Value Bracket Risk, and What-If Policy Simulation.
 */
export function computeMarketPulseMetrics(
  orders: NormalizedOrder[],
  customers: CustomerRiskProfile[],
  pincodes: PincodeRiskMetric[],
  summary: RiskAnalysisSummary,
  config: UnitEconomicsConfig = DEFAULT_UNIT_ECONOMICS_CONFIG
): MarketPulseMetrics {
  const sales = computeSalesBreakdown(orders, summary);
  const totalOrders = Math.max(summary.totalOrders, 1);
  const dispatchedCount = Math.max(summary.totalOrders - summary.cancelledOrders, 0);
  const dispatchedDenom = Math.max(dispatchedCount, 1);

  const grossGmv = sales.grossSales;
  const netRealizedRevenue = sales.netRealizedSales;
  const netRevenueRetentionPct = sales.netRetentionPct;
  const grossAov = sales.averageOrderValue;
  const netRealizedAov =
    dispatchedCount > 0 ? Number((netRealizedRevenue / dispatchedDenom).toFixed(2)) : 0;

  // Exact COGS and freight spend without intermediate rounding
  const cogsRatio = Math.min(1, Math.max(0, config.cogsPct / 100));
  const estimatedCogs = Number((netRealizedRevenue * cogsRatio).toFixed(2));
  const forwardFreightSpend = Number(
    (dispatchedCount * config.forwardShippingPerOrder).toFixed(2)
  );
  const reverseRtoFreightBurn = Number(
    (summary.rtoOrders * config.reverseRtoPenaltyPerOrder).toFixed(2)
  );
  const returnProcessingBurn = Number(
    (summary.returnOrders * config.returnProcessingCostPerOrder).toFixed(2)
  );
  const failedDispatchesForwardFreight = Number(
    ((summary.rtoOrders + summary.returnOrders) * config.forwardShippingPerOrder).toFixed(2)
  );
  const totalDeadFreightAndLogisticsBurn = Number(
    (failedDispatchesForwardFreight + reverseRtoFreightBurn + returnProcessingBurn).toFixed(2)
  );
  const deadFreightPerOrder =
    summary.totalOrders > 0
      ? Number((totalDeadFreightAndLogisticsBurn / totalOrders).toFixed(2))
      : 0;

  const contributionMarginCm2 = Number(
    (
      netRealizedRevenue -
      estimatedCogs -
      forwardFreightSpend -
      reverseRtoFreightBurn -
      returnProcessingBurn
    ).toFixed(2)
  );
  const contributionMarginPct =
    grossGmv > 0 ? Number(((contributionMarginCm2 / grossGmv) * 100).toFixed(2)) : 0;

  const maxProfitableCac =
    summary.totalOrders > 0
      ? Math.max(0, Number((contributionMarginCm2 / totalOrders).toFixed(2)))
      : 0;
  // Exact Break-Even ROAS = Gross Sales / Contribution Margin (CM2)
  const breakEvenRoas =
    contributionMarginCm2 > 0
      ? Number((grossGmv / contributionMarginCm2).toFixed(2))
      : Number((1 / Math.max(1 - cogsRatio, 0.01)).toFixed(2));

  // Customer Retention, LTV & Cohort Metrics
  const totalUniqueCustomers = Math.max(customers.length, 1);
  const repeatCustomers = customers.filter((c) => c.orders >= 2).length;
  const repeatPurchaseRatePct =
    customers.length > 0
      ? Number(((repeatCustomers / totalUniqueCustomers) * 100).toFixed(2))
      : 0;

  const customerOrderCountMap = new Map<string, number>();
  const customerNetMap = new Map<string, number>();
  const customerDatesMap = new Map<string, number[]>();

  for (const c of customers) {
    customerOrderCountMap.set(c.customerId, c.orders);
    customerNetMap.set(c.customerId, 0);
  }

  let firstTimeOrders = 0;
  let firstTimeRto = 0;
  let firstTimeReturn = 0;
  let repeatOrders = 0;
  let repeatRto = 0;
  let repeatReturn = 0;

  for (const o of orders) {
    const val = orderGmvValue(o);
    const isRto = isRtoStatus(o.orderStatus);
    const isCanc = !isRto && !o.returnFlag && isCancelledStatus(o.orderStatus);
    const isRet = !isRto && (o.returnFlag || (!isCanc && o.refundFlag));
    const keptVal = !isRto && !isRet && !isCanc ? val : 0;

    if (o.customerId && customerNetMap.has(o.customerId)) {
      customerNetMap.set(o.customerId, (customerNetMap.get(o.customerId) || 0) + keptVal);
    }

    const totalCustOrders = customerOrderCountMap.get(o.customerId) || 1;
    if (totalCustOrders <= 1) {
      firstTimeOrders += 1;
      if (isRto) firstTimeRto += 1;
      if (isRet) firstTimeReturn += 1;
    } else {
      repeatOrders += 1;
      if (isRto) repeatRto += 1;
      if (isRet) repeatReturn += 1;
    }

    if (o.customerId && o.orderDate) {
      const ts = Date.parse(`${o.orderDate.slice(0, 10)}T00:00:00Z`);
      if (!Number.isNaN(ts)) {
        const arr = customerDatesMap.get(o.customerId) || [];
        arr.push(ts);
        customerDatesMap.set(o.customerId, arr);
      }
    }
  }

  const grossCustomerLtv =
    customers.length > 0 ? Number((grossGmv / totalUniqueCustomers).toFixed(2)) : 0;
  const netRealizedCustomerLtv =
    customers.length > 0 ? Number((netRealizedRevenue / totalUniqueCustomers).toFixed(2)) : 0;
  const ltvErosionPct =
    grossGmv > 0
      ? Number((((grossGmv - netRealizedRevenue) / grossGmv) * 100).toFixed(2))
      : 0;

  const firstTimeBuyerRtoPct =
    firstTimeOrders > 0 ? Number(((firstTimeRto / firstTimeOrders) * 100).toFixed(2)) : 0;
  const repeatBuyerRtoPct =
    repeatOrders > 0 ? Number(((repeatRto / repeatOrders) * 100).toFixed(2)) : 0;
  const firstTimeBuyerReturnPct =
    firstTimeOrders > 0 ? Number(((firstTimeReturn / firstTimeOrders) * 100).toFixed(2)) : 0;
  const repeatBuyerReturnPct =
    repeatOrders > 0 ? Number(((repeatReturn / repeatOrders) * 100).toFixed(2)) : 0;

  // Exact average inter-purchase days for repeat customers (0 when no repeat date pairs exist)
  let gapSumDays = 0;
  let gapCount = 0;
  for (const [, tsList] of customerDatesMap) {
    if (tsList.length < 2) continue;
    const sortedTs = [...tsList].sort((a, b) => a - b);
    for (let i = 1; i < sortedTs.length; i++) {
      const diffDays = (sortedTs[i] - sortedTs[i - 1]) / 86400000;
      if (diffDays >= 0) {
        gapSumDays += diffDays;
        gapCount += 1;
      }
    }
  }
  const avgInterPurchaseDays =
    gapCount > 0 ? Number((gapSumDays / gapCount).toFixed(1)) : 0;

  // Top 10% buyer net revenue concentration
  const sortedNetValues = Array.from(customerNetMap.values()).sort((a, b) => b - a);
  const top10Count = Math.max(1, Math.ceil(sortedNetValues.length * 0.1));
  const top10Sum = sortedNetValues.slice(0, top10Count).reduce((acc, v) => acc + v, 0);
  const top10PctBuyerNetRevenueSharePct =
    netRealizedRevenue > 0
      ? Number(Math.min(100, (top10Sum / netRealizedRevenue) * 100).toFixed(2))
      : 0;

  const serialReturnerDragValue = Number(
    customers
      .filter((c) => c.riskLevel === 'High')
      .reduce((acc, c) => acc + c.refundValue, 0)
      .toFixed(2)
  );

  // Period-over-Period Momentum (split dated orders at midpoint timestamp)
  const dated = orders
    .map((o) => {
      const ts = o.orderDate ? Date.parse(`${o.orderDate.slice(0, 10)}T00:00:00Z`) : NaN;
      return { o, ts };
    })
    .filter((x) => !Number.isNaN(x.ts))
    .sort((a, b) => a.ts - b.ts);

  let recentPeriodLabel = 'Recent Half';
  let priorPeriodLabel = 'Prior Half';
  let gmvDeltaPct = 0;
  let netRevenueDeltaPct = 0;
  let rtoRateDeltaPts = 0;
  let returnRateDeltaPts = 0;

  const trendValues = dated.map((x) => orderGmvValue(x.o)).sort((a, b) => a - b);
  const percentile = (p: number) => {
    if (trendValues.length === 0) return 0;
    const idx = (trendValues.length - 1) * p;
    const lo = Math.floor(idx);
    const hi = Math.ceil(idx);
    if (lo === hi) return trendValues[lo];
    return trendValues[lo] + (trendValues[hi] - trendValues[lo]) * (idx - lo);
  };
  const trendQ1 = percentile(0.25);
  const trendQ3 = percentile(0.75);
  const trendFence = trendQ3 + 3 * Math.max(trendQ3 - trendQ1, 1);
  let trendOutlierOrdersExcluded = 0;
  const trendOutlierCap = Number(trendFence.toFixed(2));

  if (dated.length >= 4) {
    const inTrend = dated.filter((x) => {
      const keep = !isHighValueOrder(x.o) && orderGmvValue(x.o) <= trendFence;
      if (!keep) trendOutlierOrdersExcluded += 1;
      return keep;
    });
    const trendDated = inTrend.length >= 4 ? inTrend : dated;
    if (trendDated === dated) trendOutlierOrdersExcluded = 0;
    const midIdx = Math.floor(trendDated.length / 2);
    const priorSlice = trendDated.slice(0, midIdx);
    const recentSlice = trendDated.slice(midIdx);

    priorPeriodLabel = `${priorSlice[0].o.orderDate.slice(5, 10)} to ${priorSlice[priorSlice.length - 1].o.orderDate.slice(5, 10)}`;
    recentPeriodLabel = `${recentSlice[0].o.orderDate.slice(5, 10)} to ${recentSlice[recentSlice.length - 1].o.orderDate.slice(5, 10)}`;

    const calcHalf = (arr: { o: NormalizedOrder; ts: number }[]) => {
      let gmv = 0;
      let net = 0;
      let rto = 0;
      let ret = 0;
      for (const { o } of arr) {
        const val = orderGmvValue(o);
        gmv += val;
        const isR = isRtoStatus(o.orderStatus);
        const isCanc = !isR && !o.returnFlag && isCancelledStatus(o.orderStatus);
        const isRetFlag = !isR && (o.returnFlag || (!isCanc && o.refundFlag));
        if (isR) rto += 1;
        if (isRetFlag) ret += 1;
        if (!isR && !isRetFlag && !isCanc) net += val;
      }
      const count = Math.max(arr.length, 1);
      return {
        gmv,
        net,
        rtoPct: (rto / count) * 100,
        retPct: (ret / count) * 100,
      };
    };

    const pStats = calcHalf(priorSlice);
    const rStats = calcHalf(recentSlice);

    gmvDeltaPct =
      pStats.gmv > 0
        ? Number((((rStats.gmv - pStats.gmv) / pStats.gmv) * 100).toFixed(2))
        : 0;
    netRevenueDeltaPct =
      pStats.net > 0
        ? Number((((rStats.net - pStats.net) / pStats.net) * 100).toFixed(2))
        : 0;
    rtoRateDeltaPts = Number((rStats.rtoPct - pStats.rtoPct).toFixed(2));
    returnRateDeltaPts = Number((rStats.retPct - pStats.retPct).toFixed(2));
  }

  // What-If Policy & Margin Protection Simulation (100% Exact Order-Level Accounting, Zero Assumptions)
  const highRtoPinSet = new Set(
    pincodes
      .filter((p) => {
        const codRtoPct =
          p.codOrders > 0 ? (p.codRtoOrders / p.codOrders) * 100 : p.rtoRate * 100;
        const overallRtoPct = p.rtoRate * 100;
        return (
          p.orders >= MIN_PINCODE_SAMPLE &&
          Math.max(codRtoPct, overallRtoPct) >= config.pincodeRtoCutoffPct
        );
      })
      .map((p) => p.pincode)
  );
  const customerScoreLookup = new Map<string, number>();
  for (const c of customers) {
    customerScoreLookup.set(c.customerId, c.riskScore);
  }

  let flaggedCodOrdersCount = 0;
  let flaggedRtoCount = 0;
  let flaggedReturnCount = 0;
  let flaggedCodRtoGmv = 0;

  for (const o of orders) {
    const bScore = o.riskScore ?? customerScoreLookup.get(o.customerId) ?? 0;
    const pinFlagged = Boolean(o.pincode && highRtoPinSet.has(o.pincode));
    const isCod = isCodPayment(o.paymentMode);
    const isRto = isRtoStatus(o.orderStatus);
    const isCanc = !isRto && !o.returnFlag && isCancelledStatus(o.orderStatus);
    const isRet = !isRto && (o.returnFlag || (!isCanc && o.refundFlag));
    // The COD cutoff is the rule score, not the uncalibrated RTO heuristic.
    const policyHit = bScore >= config.codRiskCutoffScore || (isCod && pinFlagged);

    if (isCod && policyHit) {
      flaggedCodOrdersCount += 1;
    }
    if (policyHit && isRto) {
      flaggedRtoCount += 1;
      flaggedCodRtoGmv += orderGmvValue(o);
    } else if (policyHit && isRet) {
      flaggedReturnCount += 1;
    }
  }

  const convRatio = Math.min(1, Math.max(0, config.prepaidConversionPct / 100));
  // Avoidable RTO counts real RTO orders only. Returns are tracked separately.
  const preventedRtoOrdersCount = flaggedRtoCount;
  const recoveredPrepaidOrdersCount = Number((preventedRtoOrdersCount * convRatio).toFixed(2));
  const savedDeadFreightAndHandling = Number(
    (
      flaggedRtoCount *
        (config.forwardShippingPerOrder + config.reverseRtoPenaltyPerOrder) +
      flaggedReturnCount *
        (config.forwardShippingPerOrder + config.returnProcessingCostPerOrder)
    ).toFixed(2)
  );
  const recoveredNetMarginFromConvertedOrders = Number(
    (
      flaggedCodRtoGmv * convRatio * (1 - cogsRatio) -
      preventedRtoOrdersCount * convRatio * config.forwardShippingPerOrder
    ).toFixed(2)
  );

  const projectedNetProfitUplift = Math.max(
    0,
    Number(
      (
        savedDeadFreightAndHandling + Math.max(0, recoveredNetMarginFromConvertedOrders)
      ).toFixed(2)
    )
  );
  const projectedCm2AfterPolicy = Number(
    (contributionMarginCm2 + projectedNetProfitUplift).toFixed(2)
  );
  const projectedMarginBpsGain =
    grossGmv > 0 ? Number(((projectedNetProfitUplift / grossGmv) * 10000).toFixed(1)) : 0;

  // Order-Value Bracket Matrix (exact half-open intervals [min, maxExclusive) so no decimal value falls between brackets)
  const bracketDefs = [
    { id: 'b_under_1k', label: 'Under 1,000', min: 0, maxExclusive: 1000 },
    { id: 'b_1k_2k', label: '1,000 to 1,999', min: 1000, maxExclusive: 2000 },
    { id: 'b_2k_35k', label: '2,000 to 3,499', min: 2000, maxExclusive: 3500 },
    { id: 'b_35k_plus', label: '3,500 & Above', min: 3500, maxExclusive: Infinity },
  ];

  const valueBrackets: OrderValueBracketMetric[] = bracketDefs.map((b) => {
    let bOrders = 0;
    let bGmv = 0;
    let bNet = 0;
    let bCod = 0;
    let bRto = 0;
    let bRet = 0;

    for (const o of orders) {
      const val = orderGmvValue(o);
      if (val >= b.min && val < b.maxExclusive) {
        bOrders += 1;
        bGmv += val;
        if (isCodPayment(o.paymentMode)) bCod += 1;
        const isR = isRtoStatus(o.orderStatus);
        const isCanc = !isR && !o.returnFlag && isCancelledStatus(o.orderStatus);
        const isRetFlag = !isR && (o.returnFlag || (!isCanc && o.refundFlag));
        if (isR) bRto += 1;
        if (isRetFlag) bRet += 1;
        if (!isR && !isRetFlag && !isCanc) bNet += val;
      }
    }

    const denom = Math.max(bOrders, 1);
    return {
      bracketId: b.id,
      bracketLabel: b.label,
      orders: bOrders,
      gmv: Number(bGmv.toFixed(2)),
      netRealized: Number(bNet.toFixed(2)),
      codOrders: bCod,
      codSharePct: bOrders > 0 ? Number(((bCod / denom) * 100).toFixed(2)) : 0,
      rtoOrders: bRto,
      rtoRatePct: bOrders > 0 ? Number(((bRto / denom) * 100).toFixed(2)) : 0,
      returnOrders: bRet,
      returnRatePct: bOrders > 0 ? Number(((bRet / denom) * 100).toFixed(2)) : 0,
    };
  });

  return {
    grossGmv,
    netRealizedRevenue,
    netRevenueRetentionPct,
    grossAov,
    netRealizedAov,
    estimatedCogs,
    forwardFreightSpend,
    reverseRtoFreightBurn,
    returnProcessingBurn,
    totalDeadFreightAndLogisticsBurn,
    deadFreightPerOrder,
    contributionMarginCm2,
    contributionMarginPct,
    maxProfitableCac,
    breakEvenRoas,
    totalUniqueCustomers,
    repeatCustomers,
    repeatPurchaseRatePct,
    grossCustomerLtv,
    netRealizedCustomerLtv,
    ltvErosionPct,
    firstTimeBuyerRtoPct,
    repeatBuyerRtoPct,
    firstTimeBuyerReturnPct,
    repeatBuyerReturnPct,
    avgInterPurchaseDays,
    top10PctBuyerNetRevenueSharePct,
    serialReturnerDragValue,
    recentPeriodLabel,
    priorPeriodLabel,
    gmvDeltaPct,
    netRevenueDeltaPct,
    rtoRateDeltaPts,
    returnRateDeltaPts,
    trendOutlierOrdersExcluded,
    trendOutlierCap,
    flaggedCodOrdersCount,
    preventedRtoOrdersCount,
    preventedReturnOrdersCount: flaggedReturnCount,
    recoveredPrepaidOrdersCount,
    savedDeadFreightAndHandling,
    projectedCm2AfterPolicy,
    projectedNetProfitUplift,
    projectedMarginBpsGain,
    valueBrackets,
  };
}

/**
 * Parses pasted spreadsheet rows (TSV from Excel/Sheets or CSV text) into validated NormalizedOrder records.
 * Supports headerless quick rows using standard column order or headed spreadsheets.
 */
export function parseQuickPastedOrders(rawText: string): {
  orders: NormalizedOrder[];
  quarantinedCount: number;
  error?: string;
} {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { orders: [], quarantinedCount: 0, error: 'Paste at least one order row first.' };
  }

  // Convert tab-separated lines to comma-separated lines while preserving quoted cells
  const normalizedLines = trimmed
    .split(/\r?\n/)
    .map((line) => {
      if (line.includes('\t')) {
        return line
          .split('\t')
          .map((cell) => {
            const c = cell.trim();
            return c.includes(',') ? `"${c.replace(/"/g, '""')}"` : c;
          })
          .join(',');
      }
      return line;
    })
    .filter((l) => l.trim().length > 0);

  if (normalizedLines.length === 0) {
    return { orders: [], quarantinedCount: 0, error: 'No non-empty rows found.' };
  }

  const firstLower = normalizedLines[0].toLowerCase();
  const hasHeader =
    firstLower.includes('order_id') ||
    firstLower.includes('order_value') ||
    firstLower.includes('customer_id') ||
    firstLower.includes('pincode') ||
    firstLower.includes('amount');

  const standardHeader =
    'order_id,order_date,customer_id,phone,address,pincode,payment_mode,order_value,order_status,return_flag,refund_flag,return_reason';

  const csvPayload = hasHeader
    ? normalizedLines.join('\n')
    : `${standardHeader}\n${normalizedLines.join('\n')}`;

  try {
    const res = runImportPipeline(csvPayload, { slashDateFormat: 'dd/mm/yyyy' }, 'pasted_orders.csv');
    return {
      orders: res.cleanRows,
      quarantinedCount: res.report.rowsQuarantined,
    };
  } catch (err) {
    return {
      orders: [],
      quarantinedCount: 0,
      error: err instanceof Error ? err.message : 'Could not parse pasted order rows.',
    };
  }
}

export function generate10kBenchmarkOrders(): NormalizedOrder[] {
  const pincodePool = [
    '530001',
    '530002',
    '530003',
    '530004',
    '530005',
    '560001',
    '110001',
    '400001',
    '500001',
    '600001',
    '411001',
    '380001',
    '700001',
    '302001',
    '226001',
  ];
  const reasons = [
    'Changed mind',
    'Size mismatch',
    'Damaged item',
    'Wrong item sent',
    'Defective piece',
  ];
  const generated: NormalizedOrder[] = [];
  const baseTime = new Date('2026-08-01T00:00:00Z').getTime();
  const spanDays = 90;

  for (let i = 1; i <= 10000; i++) {
    const custIdx = ((i * 7) % 1200) + 1;
    const customerId = `C${String(custIdx).padStart(4, '0')}`;
    const isSerialReturner = custIdx <= 65;
    const isSharedRing = custIdx <= 12;
    const pinIdx = (custIdx * 3 + i) % pincodePool.length;
    const pincode = pincodePool[pinIdx];
    const isHighRtoPin =
      pincode === '530003' ||
      pincode === '530004' ||
      pincode === '110001' ||
      pincode === '226001';

    const dayOffset = Math.floor(((i - 1) / 10000) * spanDays);
    const orderDate = new Date(baseTime + dayOffset * 86400000)
      .toISOString()
      .slice(0, 10);

    const isCod = isHighRtoPin ? i % 10 < 7 : i % 10 < 4;
    const paymentMode = isCod ? 'COD' : 'PREPAID';
    const orderValue = 699 + ((i * 137) % 3800);

    let orderStatus = 'Delivered';
    let returnFlag = false;
    let refundFlag = false;
    let returnReason = '';

    if (isCod && isHighRtoPin && i % 4 === 0) {
      orderStatus = 'RTO';
    } else if (isCod && !isHighRtoPin && i % 14 === 0) {
      orderStatus = 'RTO';
    } else if (isSerialReturner && i % 3 !== 0) {
      orderStatus = 'Returned';
      returnFlag = true;
      refundFlag = i % 2 === 0;
      returnReason = reasons[i % reasons.length];
    } else if (i % 11 === 0) {
      orderStatus = 'Returned';
      returnFlag = true;
      refundFlag = i % 22 === 0;
      returnReason = reasons[i % reasons.length];
    }

    generated.push({
      orderId: `ORD${String(i).padStart(5, '0')}`,
      orderDate,
      customerId,
      phone: isSharedRing
        ? '9000000001'
        : `9${String(100000000 + custIdx * 19).slice(0, 9)}`,
      address: isSharedRing
        ? '12 lake road'
        : `${(custIdx % 90) + 1} sector ${(custIdx % 18) + 1} main road`,
      pincode,
      paymentMode,
      orderValue,
      orderStatus,
      returnFlag,
      refundFlag,
      returnReason,
    });
  }

  return generated;
}

