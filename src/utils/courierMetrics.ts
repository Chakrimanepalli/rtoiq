import { MIN_PINCODE_SAMPLE, NormalizedOrder, isCancelledStatus, isCodPayment, isRtoStatus, roundMoney } from './riskEngine';

/**
 * Courier, courier × pincode and RTO cost analysis.
 *
 * Definitions (same as the offline audit tool):
 * - A shipment is any non-cancelled order.
 * - A resolved shipment has a final outcome: Delivered, Returned (delivered, then returned) or RTO.
 * - RTO rate = RTO / resolved. In-transit or unknown statuses are not in the denominator.
 * - Recorded costs come only from the file. Estimates use the merchant's own per-RTO
 *   assumptions, are applied only where a recorded value is missing, and are labelled.
 */

export const UNKNOWN_COURIER = 'Not specified';

export interface RateInterval {
  low: number;
  high: number;
}

export interface CourierMetric {
  courier: string;
  shipments: number;
  resolved: number;
  delivered: number;
  rto: number;
  rtoRate: number;
  interval: RateInterval;
  codShipments: number;
  codResolved: number;
  codRto: number;
  codRtoRate: number | null;
  prepaidResolved: number;
  prepaidRto: number;
  prepaidRtoRate: number | null;
  avgAttempts: number | null;
  recordedRtoCost: number;
  lowSample: boolean;
}

export interface CourierPincodeCell {
  courier: string;
  resolved: number;
  rto: number;
  rtoRate: number;
  interval: RateInterval;
}

export interface CourierPincodeComparison {
  pincode: string;
  cells: CourierPincodeCell[];
  best: CourierPincodeCell;
  worst: CourierPincodeCell;
  /** True when the 95% intervals of best and worst do not overlap. */
  clearGap: boolean;
  /**
   * RTOs on the worse courier that would not have happened at the better courier's
   * historical rate. A historical comparison, not a forecast.
   */
  historicalExcessRto: number;
}

export interface RtoCostAssumptions {
  forwardFreightPerRto?: number;
  returnFreightPerRto?: number;
  codChargePerRto?: number;
}

export interface RtoCostSummary {
  rtoShipments: number;
  rtoOrderValue: number;
  recordedForward: number;
  recordedReturn: number;
  recordedCod: number;
  recordedTotal: number;
  rowsWithForward: number;
  rowsWithReturn: number;
  rowsWithCod: number;
  estimatedTotal: number;
  estimateApplied: boolean;
  hasAnyRecordedCost: boolean;
}

export interface CourierAnalysis {
  hasCourierData: boolean;
  shipmentsWithCourier: number;
  shipments: number;
  couriers: CourierMetric[];
  comparisons: CourierPincodeComparison[];
  cost: RtoCostSummary;
  minSample: number;
}

/** Wilson score interval, 95%. */
export function wilsonInterval(successes: number, n: number, z = 1.96): RateInterval {
  if (n <= 0) return { low: 0, high: 0 };
  const p = successes / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const centre = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  return { low: Math.max(0, centre - half), high: Math.min(1, centre + half) };
}

function isDeliveredOutcome(status: string): boolean {
  const s = String(status || '').toLowerCase();
  return s === 'delivered' || s === 'returned';
}

function courierKey(order: NormalizedOrder): string {
  const c = (order.courier || '').trim();
  return c ? c.toLowerCase() : '';
}

interface Bucket {
  labels: Map<string, number>;
  shipments: number;
  resolved: number;
  delivered: number;
  rto: number;
  codShipments: number;
  codResolved: number;
  codRto: number;
  prepaidResolved: number;
  prepaidRto: number;
  attemptsSum: number;
  attemptsRows: number;
  recordedRtoCost: number;
}

function emptyBucket(): Bucket {
  return {
    labels: new Map(),
    shipments: 0,
    resolved: 0,
    delivered: 0,
    rto: 0,
    codShipments: 0,
    codResolved: 0,
    codRto: 0,
    prepaidResolved: 0,
    prepaidRto: 0,
    attemptsSum: 0,
    attemptsRows: 0,
    recordedRtoCost: 0,
  };
}

function mostCommonLabel(labels: Map<string, number>, fallback: string): string {
  let best = fallback;
  let bestCount = -1;
  for (const [label, count] of labels) {
    if (count > bestCount || (count === bestCount && label < best)) {
      best = label;
      bestCount = count;
    }
  }
  return best;
}

function recordedCostOf(o: NormalizedOrder): number {
  return (o.forwardFreight ?? 0) + (o.returnFreight ?? 0) + (o.codCharge ?? 0);
}

export function summariseRtoCost(
  orders: NormalizedOrder[],
  assumptions: RtoCostAssumptions = {}
): RtoCostSummary {
  const summary: RtoCostSummary = {
    rtoShipments: 0,
    rtoOrderValue: 0,
    recordedForward: 0,
    recordedReturn: 0,
    recordedCod: 0,
    recordedTotal: 0,
    rowsWithForward: 0,
    rowsWithReturn: 0,
    rowsWithCod: 0,
    estimatedTotal: 0,
    estimateApplied: false,
    hasAnyRecordedCost: false,
  };
  const valid = (v: number | undefined) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
  const fwdA = valid(assumptions.forwardFreightPerRto) ? assumptions.forwardFreightPerRto! : undefined;
  const retA = valid(assumptions.returnFreightPerRto) ? assumptions.returnFreightPerRto! : undefined;
  const codA = valid(assumptions.codChargePerRto) ? assumptions.codChargePerRto! : undefined;

  for (const o of orders) {
    if (!isRtoStatus(o.orderStatus)) continue;
    summary.rtoShipments += 1;
    summary.rtoOrderValue += o.orderValue || 0;
    if (o.forwardFreight !== undefined) {
      summary.recordedForward += o.forwardFreight;
      summary.rowsWithForward += 1;
    } else if (fwdA !== undefined) {
      summary.estimatedTotal += fwdA;
      summary.estimateApplied = true;
    }
    if (o.returnFreight !== undefined) {
      summary.recordedReturn += o.returnFreight;
      summary.rowsWithReturn += 1;
    } else if (retA !== undefined) {
      summary.estimatedTotal += retA;
      summary.estimateApplied = true;
    }
    if (o.codCharge !== undefined) {
      summary.recordedCod += o.codCharge;
      summary.rowsWithCod += 1;
    } else if (codA !== undefined && isCodPayment(o.paymentMode)) {
      summary.estimatedTotal += codA;
      summary.estimateApplied = true;
    }
  }
  summary.recordedTotal = roundMoney(summary.recordedForward + summary.recordedReturn + summary.recordedCod);
  summary.recordedForward = roundMoney(summary.recordedForward);
  summary.recordedReturn = roundMoney(summary.recordedReturn);
  summary.recordedCod = roundMoney(summary.recordedCod);
  summary.estimatedTotal = roundMoney(summary.estimatedTotal);
  summary.rtoOrderValue = roundMoney(summary.rtoOrderValue);
  summary.hasAnyRecordedCost = summary.rowsWithForward + summary.rowsWithReturn + summary.rowsWithCod > 0;
  return summary;
}

export function analyseCouriers(
  orders: NormalizedOrder[],
  options: { minSample?: number; assumptions?: RtoCostAssumptions } = {}
): CourierAnalysis {
  const minSample = options.minSample ?? MIN_PINCODE_SAMPLE;
  const byCourier = new Map<string, Bucket>();
  const cellMap = new Map<string, Map<string, { resolved: number; rto: number }>>();
  let shipments = 0;
  let shipmentsWithCourier = 0;

  for (const o of orders) {
    if (isCancelledStatus(o.orderStatus)) continue;
    shipments += 1;
    const key = courierKey(o);
    if (key) shipmentsWithCourier += 1;
    const bucketKey = key || '__unknown__';
    const b = byCourier.get(bucketKey) ?? emptyBucket();
    byCourier.set(bucketKey, b);
    const label = key ? (o.courier as string).trim() : UNKNOWN_COURIER;
    b.labels.set(label, (b.labels.get(label) ?? 0) + 1);

    const cod = isCodPayment(o.paymentMode);
    const rto = isRtoStatus(o.orderStatus);
    const delivered = isDeliveredOutcome(o.orderStatus);
    const resolved = rto || delivered;
    b.shipments += 1;
    if (cod) b.codShipments += 1;
    if (typeof o.deliveryAttempts === 'number') {
      b.attemptsSum += o.deliveryAttempts;
      b.attemptsRows += 1;
    }
    if (resolved) {
      b.resolved += 1;
      if (cod) b.codResolved += 1;
      else b.prepaidResolved += 1;
    }
    if (delivered) b.delivered += 1;
    if (rto) {
      b.rto += 1;
      if (cod) b.codRto += 1;
      else b.prepaidRto += 1;
      b.recordedRtoCost += recordedCostOf(o);
    }

    if (key && resolved && o.pincode) {
      const perPin = cellMap.get(o.pincode) ?? new Map<string, { resolved: number; rto: number }>();
      cellMap.set(o.pincode, perPin);
      const cell = perPin.get(key) ?? { resolved: 0, rto: 0 };
      perPin.set(key, cell);
      cell.resolved += 1;
      if (rto) cell.rto += 1;
    }
  }

  const labelFor = new Map<string, string>();
  const couriers: CourierMetric[] = [];
  for (const [key, b] of byCourier) {
    const label = mostCommonLabel(b.labels, UNKNOWN_COURIER);
    labelFor.set(key, label);
    couriers.push({
      courier: label,
      shipments: b.shipments,
      resolved: b.resolved,
      delivered: b.delivered,
      rto: b.rto,
      rtoRate: b.resolved ? b.rto / b.resolved : 0,
      interval: wilsonInterval(b.rto, b.resolved),
      codShipments: b.codShipments,
      codResolved: b.codResolved,
      codRto: b.codRto,
      codRtoRate: b.codResolved ? b.codRto / b.codResolved : null,
      prepaidResolved: b.prepaidResolved,
      prepaidRto: b.prepaidRto,
      prepaidRtoRate: b.prepaidResolved ? b.prepaidRto / b.prepaidResolved : null,
      avgAttempts: b.attemptsRows ? Math.round((b.attemptsSum / b.attemptsRows) * 100) / 100 : null,
      recordedRtoCost: roundMoney(b.recordedRtoCost),
      lowSample: b.resolved < minSample,
    });
  }
  couriers.sort((a, b) => b.shipments - a.shipments || a.courier.localeCompare(b.courier));

  const comparisons: CourierPincodeComparison[] = [];
  for (const [pincode, perPin] of cellMap) {
    const cells: CourierPincodeCell[] = [];
    for (const [key, c] of perPin) {
      if (c.resolved < minSample) continue;
      cells.push({
        courier: labelFor.get(key) ?? key,
        resolved: c.resolved,
        rto: c.rto,
        rtoRate: c.rto / c.resolved,
        interval: wilsonInterval(c.rto, c.resolved),
      });
    }
    if (cells.length < 2) continue;
    cells.sort((a, b) => a.rtoRate - b.rtoRate || b.resolved - a.resolved);
    const best = cells[0];
    const worst = cells[cells.length - 1];
    const clearGap = worst.interval.low > best.interval.high;
    const historicalExcessRto = Math.max(0, Math.round(worst.rto - worst.resolved * best.rtoRate));
    comparisons.push({ pincode, cells, best, worst, clearGap, historicalExcessRto });
  }
  comparisons.sort(
    (a, b) =>
      Number(b.clearGap) - Number(a.clearGap) ||
      b.historicalExcessRto - a.historicalExcessRto ||
      a.pincode.localeCompare(b.pincode)
  );

  return {
    hasCourierData: shipmentsWithCourier > 0,
    shipmentsWithCourier,
    shipments,
    couriers,
    comparisons,
    cost: summariseRtoCost(orders, options.assumptions),
    minSample,
  };
}

export interface AttemptBucket {
  label: string;
  resolved: number;
  rto: number;
  rtoRate: number;
}

export interface CourierAttemptMetric {
  courier: string;
  withAttempts: number;
  firstAttemptDelivered: number;
  /** Delivered on the first attempt ÷ resolved shipments with an attempt count. */
  firstAttemptRate: number;
  multiAttempt: number;
  multiAttemptRto: number;
  /** RTO ÷ resolved shipments that needed 2+ attempts (a proxy for NDR → RTO). */
  multiAttemptRtoRate: number | null;
}

export interface NdrAnalysis {
  hasAttemptData: boolean;
  /** Resolved shipments with an attempt count. */
  resolvedWithAttempts: number;
  resolved: number;
  buckets: AttemptBucket[];
  couriers: CourierAttemptMetric[];
  multiAttempt: number;
  multiAttemptRto: number;
  multiAttemptRtoRate: number | null;
}

/**
 * Delivery-attempt (NDR) analysis from the optional delivery_attempts column.
 * 2+ attempts on a resolved shipment means at least one failed attempt (an NDR).
 * Only resolved shipments with an attempt count are used.
 */
export function analyseDeliveryAttempts(orders: NormalizedOrder[]): NdrAnalysis {
  const bucketDefs = ['1 attempt', '2 attempts', '3 attempts', '4+ attempts'];
  const buckets = bucketDefs.map((label) => ({ label, resolved: 0, rto: 0, rtoRate: 0 }));
  const perCourier = new Map<string, { labels: Map<string, number>; n: number; first: number; multi: number; multiRto: number }>();
  let resolved = 0;
  let withAttempts = 0;
  let multi = 0;
  let multiRto = 0;

  for (const o of orders) {
    if (isCancelledStatus(o.orderStatus)) continue;
    const rto = isRtoStatus(o.orderStatus);
    const delivered = isDeliveredOutcome(o.orderStatus);
    if (!rto && !delivered) continue;
    resolved += 1;
    const attempts = o.deliveryAttempts;
    if (typeof attempts !== 'number' || attempts < 1) continue;
    withAttempts += 1;
    const b = buckets[Math.min(attempts, 4) - 1];
    b.resolved += 1;
    if (rto) b.rto += 1;
    if (attempts >= 2) {
      multi += 1;
      if (rto) multiRto += 1;
    }
    const key = courierKey(o) || '__unknown__';
    const c = perCourier.get(key) ?? { labels: new Map(), n: 0, first: 0, multi: 0, multiRto: 0 };
    perCourier.set(key, c);
    const label = key === '__unknown__' ? UNKNOWN_COURIER : (o.courier as string).trim();
    c.labels.set(label, (c.labels.get(label) ?? 0) + 1);
    c.n += 1;
    if (delivered && attempts === 1) c.first += 1;
    if (attempts >= 2) {
      c.multi += 1;
      if (rto) c.multiRto += 1;
    }
  }
  for (const b of buckets) b.rtoRate = b.resolved ? b.rto / b.resolved : 0;
  const couriers: CourierAttemptMetric[] = Array.from(perCourier.values())
    .map((c) => ({
      courier: mostCommonLabel(c.labels, UNKNOWN_COURIER),
      withAttempts: c.n,
      firstAttemptDelivered: c.first,
      firstAttemptRate: c.n ? c.first / c.n : 0,
      multiAttempt: c.multi,
      multiAttemptRto: c.multiRto,
      multiAttemptRtoRate: c.multi ? c.multiRto / c.multi : null,
    }))
    .sort((a, b) => b.withAttempts - a.withAttempts || a.courier.localeCompare(b.courier));

  return {
    hasAttemptData: withAttempts > 0,
    resolvedWithAttempts: withAttempts,
    resolved,
    buckets,
    couriers,
    multiAttempt: multi,
    multiAttemptRto: multiRto,
    multiAttemptRtoRate: multi ? multiRto / multi : null,
  };
}
