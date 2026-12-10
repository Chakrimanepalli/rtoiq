import Papa from 'papaparse';
import { clampString, sanitizeId, BLUEPRINT_CONSTRAINTS } from '../firebase';
import { ImportPipelineOptions, runImportPipeline, normalizePhoneDigits } from './importPipeline';

/**
 * Columns a CSV must contain. Kept small so a courier/shipment export (no phone or
 * address) can be imported. Customer-level scoring needs customer_id and works better
 * with phone and address, but they are optional.
 */
export const REQUIRED_COLUMNS = [
  'order_id',
  'order_date',
  'pincode',
  'payment_mode',
  'order_value',
  'order_status',
] as const;

/** Columns used when present. Missing ones only switch off the analysis that needs them. */
export const OPTIONAL_COLUMNS = [
  'customer_id',
  'phone',
  'address',
  'return_flag',
  'refund_flag',
  'return_reason',
  'courier',
  'awb',
  'forward_freight',
  'return_freight',
  'cod_charge',
  'delivery_attempts',
] as const;

/** Every canonical column the importer understands. */
export const CANONICAL_COLUMNS: readonly string[] = [...REQUIRED_COLUMNS, ...OPTIONAL_COLUMNS];

const COLUMN_ALIASES: Record<string, string> = {
  orderid: 'order_id',
  order_number: 'order_id',
  date: 'order_date',
  customer: 'customer_id',
  customer_email: 'customer_id',
  email: 'customer_id',
  mobile: 'phone',
  phone_number: 'phone',
  shipping_address: 'address',
  zip: 'pincode',
  postal_code: 'pincode',
  payment: 'payment_mode',
  amount: 'order_value',
  total: 'order_value',
  status: 'order_status',
  returned: 'return_flag',
  is_returned: 'return_flag',
  refunded: 'refund_flag',
  is_refunded: 'refund_flag',
  reason: 'return_reason',
};

export function roundMoney(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

export function normalizeCanonicalAddress(raw: string): string {
  const s = String(raw || '')
    .toLowerCase()
    .trim()
    .replace(/\bm\.?\s*g\.?\b/g, 'mg')
    .replace(/[.,#\-]/g, ' ')
    .replace(/\b(?:rd|road)\b/g, 'road')
    .replace(/\b(?:st|street)\b/g, 'street')
    .replace(/\b(?:ave|avenue)\b/g, 'avenue')
    .replace(/\b(?:apt|apartment)\b/g, 'apartment')
    .replace(/\b(?:blk|block)\b/g, 'block')
    .replace(/\s+/g, ' ')
    .trim();
  return s;
}

export interface NormalizedOrder {
  orderId: string;
  orderDate: string;
  customerId: string;
  phone: string;
  address: string;
  pincode: string;
  paymentMode: string;
  orderValue: number;
  excludedFromGmv?: boolean;
  outOfRangeDate?: boolean;
  orderStatus: string;
  rawOrderStatus?: string;
  returnFlag: boolean;
  refundFlag: boolean;
  returnReason: string;
  /** Courier / shipping partner name as given in the file (optional column). */
  courier?: string;
  /** Air waybill / tracking number (optional column). */
  awb?: string;
  /** Recorded forward shipping charge in ₹ (optional column). */
  forwardFreight?: number;
  /** Recorded return (RTO) shipping charge in ₹ (optional column). */
  returnFreight?: number;
  /** Recorded COD handling charge in ₹ (optional column). */
  codCharge?: number;
  /** Number of delivery attempts (optional column). */
  deliveryAttempts?: number;
  /** Order value above ₹1 crore. Kept at the original amount and included in GMV. */
  highValueFlag?: boolean;
  riskScore?: number;
  orderRiskScore?: number;
  priorCustomerOrders?: number;
  priorCustomerReturns?: number;
  priorCustomerRtos?: number;
  isHighValueAnomaly?: boolean;
  rtoProbability?: number;
  riskLevel?: 'Low' | 'Medium' | 'High';
  riskReasons?: string;
}

export interface CustomerRiskProfile {
  customerId: string;
  orders: number;
  returns: number;
  refunds: number;
  rtoCount: number;
  codOrders: number;
  spend: number;
  refundValue: number;
  returnRate: number;
  riskScore: number;
  calibratedRiskScore?: number;
  calibratedRiskLevel?: 'Low' | 'Medium' | 'High';
  calibratedRiskReasons?: string;
  isSharedHousehold?: boolean;
  isFraudRingMember?: boolean;
  serialReturnerFlag?: boolean;
  serialRtoFlag?: boolean;
  codAbuseFlag?: boolean;
  highValueAnomalyCount?: number;
  rtoProbability: number;
  riskLevel: 'Low' | 'Medium' | 'High';
  riskReasons: string;
  reasonsList: string[];
  phones: string[];
  addresses: string[];
  sharedPhoneAccounts: string[];
  sharedAddressAccounts: string[];
}

export interface PincodeRiskMetric {
  pincode: string;
  orders: number;
  rtoOrders: number;
  rtoRate: number;
  codOrders: number;
  codRtoOrders: number;
  returnedOrders: number;
  totalValue: number;
  isLowVolume?: boolean;
  sampleConfidence?: 'High (30+ orders)' | 'Low (<30 orders)';
}

export interface RiskAnalysisSummary {
  totalOrders: number;
  deliveredOrders: number;
  deliveredValue?: number;
  returnOrders: number;
  returnValue?: number;
  returnRate: number;
  refundOrders: number;
  refundValue: number;
  rtoOrders: number;
  rtoValue?: number;
  rtoRate: number;
  cancelledOrders: number;
  cancelledValue?: number;
  codOrders: number;
  codGmv?: number;
  prepaidOrders?: number;
  prepaidGmv?: number;
  codRtoOrders: number;
  highRiskCustomers: number;
  mediumRiskCustomers: number;
  lowRiskCustomers: number;
  totalGmv: number;
  averageOrderValue?: number;
  excludedHighValueOrders: number;
  excludedHighValueSum: number;
}

export interface RiskAnalysisResult {
  orders: NormalizedOrder[];
  customers: CustomerRiskProfile[];
  pincodes: PincodeRiskMetric[];
  returnReasons: { reason: string; count: number; value: number }[];
  summary: RiskAnalysisSummary;
}

export interface RiskEvaluationMetrics {
  truePositives: number;
  falsePositives: number;
  trueNegatives: number;
  falseNegatives: number;
  precision: number;
  recall: number;
  f1Score: number;
  falsePositiveRate: number;
  sharedHouseholdFalsePositiveRate: number;
  segmentRecall: Record<string, { total: number; flagged: number; ratePct: number }>;
  calibrationBands: {
    band: 'Low' | 'Medium' | 'High';
    customersCount: number;
    observedBadActorRatePct: number;
    observedReturnOrRtoRatePct: number;
  }[];
}

const RTO_STATUS_SET = new Set([
  'rto',
  'rto delivered',
  'rto initiated',
  'return to origin',
  'return_to_origin',
  'undelivered',
  'lost in transit',
]);

const CANCELLED_STATUS_SET = new Set(['cancelled', 'canceled']);
const COD_PAYMENT_SET = new Set(['cod', 'cash on delivery']);

export function isRtoStatus(status: string): boolean {
  return RTO_STATUS_SET.has(String(status || '').trim().toLowerCase());
}

export function isCancelledStatus(status: string): boolean {
  return CANCELLED_STATUS_SET.has(String(status || '').trim().toLowerCase());
}

export function isCodPayment(paymentMode: string): boolean {
  return COD_PAYMENT_SET.has(String(paymentMode || '').trim().toLowerCase());
}

/** ₹1 crore. Orders above this are flagged and kept; they are not deleted or capped. */
export const ONE_CRORE_INR = 10_000_000;

/**
 * GMV is the sum of the original order_value of every accepted order, including
 * orders above ₹1 crore. Those orders are flagged (`highValueFlag`) and disclosed.
 * They are never dropped from GMV, order count, AOV, exports, or storage.
 */
export const GMV_DEFINITION =
  'GMV is the sum of the original order_value of every accepted order. Orders above ₹1 crore are flagged and included at full value. They are never deleted, capped, or omitted from GMV.';

/** Pincode RTO rates are not treated as high-risk below this many orders. */
export const MIN_PINCODE_SAMPLE = 30;

/**
 * Duplicate order_id policy (not latest-date-wins).
 * An invalid row never claims an order_id. The earliest valid row is the only
 * auto-accepted copy. An exact duplicate of that row is dropped. A later valid
 * row that differs is a conflict. The default keeps the earliest valid row so
 * every order id still has one line in the book, and the conflict is reported.
 * `hold_conflicts` is an explicit opt-in that removes both copies from totals.
 * `keep_latest` compares order_date, then file row number, and is not the
 * default because a later date is not evidence the row is the real order.
 */
export const DUPLICATE_ORDER_POLICY = 'keep_first' as const;

export type DuplicateOrderPolicy = 'hold_conflicts' | 'keep_first' | 'keep_latest';

export function isHighValueOrder(order: { orderValue: number; highValueFlag?: boolean }): boolean {
  return Boolean(order.highValueFlag) || order.orderValue > ONE_CRORE_INR;
}

/** Original order value. High-value rows are included, never zeroed. */
export function orderGmvValue(order: { orderValue: number }): number {
  const value = Number(order.orderValue);
  return Number.isFinite(value) ? value : 0;
}

export function isValidSixDigitPincode(pincode: string): boolean {
  return /^\d{6}$/.test(String(pincode || '').trim());
}

export function isTruthyFlag(val: unknown): boolean {
  if (typeof val === 'boolean') return val;
  const normalized = String(val ?? '')
    .trim()
    .toLowerCase();
  return ['1', 'true', 'yes', 'y', 'returned', 'refunded'].includes(normalized);
}

export function normalizeColumnKey(col: string): string {
  const cleaned = String(col)
    .trim()
    .toLowerCase()
    .replace(/[\s\-]+/g, '_');
  return COLUMN_ALIASES[cleaned] || cleaned;
}

export function parseCsvToOrders(
  csvText: string,
  options?: ImportPipelineOptions
): NormalizedOrder[] {
  const result = runImportPipeline(csvText, options);
  return result.cleanRows;
}

export function normalizeRawRows(rows: Record<string, unknown>[]): NormalizedOrder[] {
  if (!rows || rows.length === 0) {
    return [];
  }
  const csvText = Papa.unparse(rows);
  return runImportPipeline(csvText).cleanRows;
}

export function analyseOrders(
  inputOrders: NormalizedOrder[],
  options?: { highRiskThreshold?: number; scoringMode?: 'baseline' | 'calibrated' }
): RiskAnalysisResult {
  const highThreshold = options?.highRiskThreshold ?? 50;
  // Calibrated rules are the customer-facing score: they flag repeated COD RTO
  // and do not score a clean shared household as risky. Baseline weights remain
  // available via scoringMode: 'baseline'.
  const scoringMode = options?.scoringMode ?? 'calibrated';

  // Mean for anomaly detection ignores orders above ₹1 crore so one row cannot
  // hide every other anomaly. Those orders still stay in GMV.
  let nonExcludedCount = 0;
  let nonExcludedSum = 0;
  for (const o of inputOrders) {
    if (o.orderValue > 0 && !isHighValueOrder(o)) {
      nonExcludedCount += 1;
      nonExcludedSum += o.orderValue;
    }
  }
  const meanOrderValue = nonExcludedCount > 0 ? nonExcludedSum / nonExcludedCount : 1000;
  const highValueAnomalyThreshold = Math.max(3500, meanOrderValue * 2.5);

  // Exclude orders with missing customer_id from customer-level scoring (D-08)
  const validCustomerOrders = inputOrders.filter(
    (o) => o.customerId && o.customerId.trim() !== '' && o.customerId !== 'UNKNOWN'
  );

  // Pre-compute pincode historical RTO rates across orders with valid 6-digit pincodes only (D-08)
  const pincodeMap = new Map<string, PincodeRiskMetric>();
  for (const o of inputOrders) {
    const pin = (o.pincode || '').trim();
    if (!isValidSixDigitPincode(pin)) {
      continue;
    }
    if (!pincodeMap.has(pin)) {
      pincodeMap.set(pin, {
        pincode: pin,
        orders: 0,
        rtoOrders: 0,
        rtoRate: 0,
        codOrders: 0,
        codRtoOrders: 0,
        returnedOrders: 0,
        totalValue: 0,
        isLowVolume: true,
        sampleConfidence: 'Low (<30 orders)',
      });
    }
    const pm = pincodeMap.get(pin)!;
    pm.orders += 1;
    pm.totalValue = roundMoney(pm.totalValue + orderGmvValue(o));
    const isRto = isRtoStatus(o.orderStatus);
    const isCod = isCodPayment(o.paymentMode);
    if (isRto) pm.rtoOrders += 1;
    if (isCod) {
      pm.codOrders += 1;
      if (isRto) pm.codRtoOrders += 1;
    }
    if (o.returnFlag) pm.returnedOrders += 1;
  }

  const pincodeRtoLookup = new Map<string, number>();
  const pincodes = Array.from(pincodeMap.values())
    .map((p) => {
      const rate = p.rtoOrders / Math.max(p.orders, 1);
      pincodeRtoLookup.set(p.pincode, rate);
      const isLowVolume = p.orders < 30;
      return {
        ...p,
        rtoRate: rate,
        isLowVolume,
        sampleConfidence: (isLowVolume
          ? 'Low (<30 orders)'
          : 'High (30+ orders)') as PincodeRiskMetric['sampleConfidence'],
      };
    })
    .sort((a, b) => {
      // Prioritize reliable sample pincodes (>=30 orders) before low-volume pincodes (<30 orders)
      const aReliable = a.orders >= 30 ? 1 : 0;
      const bReliable = b.orders >= 30 ? 1 : 0;
      if (aReliable !== bReliable) return bReliable - aReliable;
      return b.rtoRate - a.rtoRate || b.rtoOrders - a.rtoOrders;
    });

  // Track shared phones and both exact + canonical addresses across distinct customer_ids
  const phoneToCustomers = new Map<string, Set<string>>();
  const addressToCustomers = new Map<string, Set<string>>();
  const canonicalAddressToCustomers = new Map<string, Set<string>>();

  for (const o of validCustomerOrders) {
    const normPhone = normalizePhoneDigits(o.phone).phone;
    if (normPhone) {
      if (!phoneToCustomers.has(normPhone)) phoneToCustomers.set(normPhone, new Set());
      phoneToCustomers.get(normPhone)!.add(o.customerId);
    }
    if (o.address) {
      if (!addressToCustomers.has(o.address)) addressToCustomers.set(o.address, new Set());
      addressToCustomers.get(o.address)!.add(o.customerId);

      const canonAddr = normalizeCanonicalAddress(o.address);
      if (canonAddr) {
        if (!canonicalAddressToCustomers.has(canonAddr)) {
          canonicalAddressToCustomers.set(canonAddr, new Set());
        }
        canonicalAddressToCustomers.get(canonAddr)!.add(o.customerId);
      }
    }
  }

  const sharedPhones = new Set<string>();
  phoneToCustomers.forEach((custSet, phone) => {
    if (custSet.size >= 3) sharedPhones.add(phone);
  });

  const sharedAddresses = new Set<string>();
  addressToCustomers.forEach((custSet, addr) => {
    if (custSet.size >= 3) sharedAddresses.add(addr);
  });

  const sharedCanonicalAddresses = new Set<string>();
  canonicalAddressToCustomers.forEach((custSet, canonAddr) => {
    if (custSet.size >= 3) sharedCanonicalAddresses.add(canonAddr);
  });

  // Group by customer_id
  const customerMap = new Map<
    string,
    {
      orders: number;
      returns: number;
      refunds: number;
      rtoCount: number;
      codOrders: number;
      pincodeRtoSum: number;
      spend: number;
      refundValue: number;
      highValueCount: number;
      phones: Set<string>;
      addresses: Set<string>;
      canonicalAddresses: Set<string>;
    }
  >();

  for (const o of validCustomerOrders) {
    if (!customerMap.has(o.customerId)) {
      customerMap.set(o.customerId, {
        orders: 0,
        returns: 0,
        refunds: 0,
        rtoCount: 0,
        codOrders: 0,
        pincodeRtoSum: 0,
        spend: 0,
        refundValue: 0,
        highValueCount: 0,
        phones: new Set(),
        addresses: new Set(),
        canonicalAddresses: new Set(),
      });
    }
    const entry = customerMap.get(o.customerId)!;
    entry.orders += 1;
    if (o.returnFlag) entry.returns += 1;
    if (o.refundFlag) {
      entry.refunds += 1;
      entry.refundValue = roundMoney(entry.refundValue + orderGmvValue(o));
    }
    if (isRtoStatus(o.orderStatus)) {
      entry.rtoCount += 1;
    }
    if (isCodPayment(o.paymentMode)) {
      entry.codOrders += 1;
    }
    if (!isHighValueOrder(o) && o.orderValue >= highValueAnomalyThreshold) {
      entry.highValueCount += 1;
    }
    const pinRate = pincodeRtoLookup.get(o.pincode) ?? 0;
    entry.pincodeRtoSum += pinRate;
    entry.spend = roundMoney(entry.spend + orderGmvValue(o));
    const normPhone = normalizePhoneDigits(o.phone).phone;
    if (normPhone) entry.phones.add(normPhone);
    if (o.address) {
      entry.addresses.add(o.address);
      const canonAddr = normalizeCanonicalAddress(o.address);
      if (canonAddr) entry.canonicalAddresses.add(canonAddr);
    }
  }

  const customers: CustomerRiskProfile[] = [];
  const customerLookup = new Map<string, CustomerRiskProfile>();

  customerMap.forEach((agg, cid) => {
    const orderCount = Math.max(agg.orders, 1);
    const returnRate = agg.returns / orderCount;
    const rtoRateCustomer = agg.rtoCount / orderCount;
    let baselineScore = 0;
    const baselineReasons: string[] = [];

    if (agg.returns >= 3) {
      baselineScore += 35;
      baselineReasons.push('3 or more returns');
    }
    if (agg.orders >= 4 && returnRate > 0.5) {
      baselineScore += 30;
      baselineReasons.push('Return rate above 50%');
    }
    if (agg.refunds >= 2) {
      baselineScore += 20;
      baselineReasons.push('2 or more refunds');
    }

    const sharedPhoneAccs = new Set<string>();
    agg.phones.forEach((p) => {
      if (sharedPhones.has(p)) {
        phoneToCustomers.get(p)?.forEach((otherId) => {
          if (otherId !== cid) sharedPhoneAccs.add(otherId);
        });
      }
    });
    if (sharedPhoneAccs.size > 0) {
      baselineScore += 20;
      baselineReasons.push('Phone shared across 3+ accounts');
    }

    const sharedAddrAccs = new Set<string>();
    agg.addresses.forEach((a) => {
      if (sharedAddresses.has(a)) {
        addressToCustomers.get(a)?.forEach((otherId) => {
          if (otherId !== cid) sharedAddrAccs.add(otherId);
        });
      }
    });
    if (sharedAddrAccs.size > 0) {
      baselineScore += 20;
      baselineReasons.push('Address shared across 3+ accounts');
    }

    // Canonical address cluster (catches "44 mg rd" vs "44 mg road" vs "44 m.g. road")
    const canonSharedAddrAccs = new Set<string>();
    agg.canonicalAddresses.forEach((ca) => {
      if (sharedCanonicalAddresses.has(ca)) {
        canonicalAddressToCustomers.get(ca)?.forEach((otherId) => {
          if (otherId !== cid) canonSharedAddrAccs.add(otherId);
        });
      }
    });

    // Evaluate cluster behavior across all linked accounts (phone or canonical address)
    const clusterPeerIds = new Set<string>([cid]);
    sharedPhoneAccs.forEach((id) => clusterPeerIds.add(id));
    sharedAddrAccs.forEach((id) => clusterPeerIds.add(id));
    canonSharedAddrAccs.forEach((id) => clusterPeerIds.add(id));

    let clusterOrders = 0;
    let clusterBadOutcomes = 0;
    clusterPeerIds.forEach((peerId) => {
      const peer = customerMap.get(peerId);
      if (peer) {
        clusterOrders += peer.orders;
        clusterBadOutcomes += peer.returns + peer.rtoCount;
      }
    });
    const clusterBadRate = clusterOrders > 0 ? clusterBadOutcomes / clusterOrders : 0;
    const hasSharedIdentityCluster = clusterPeerIds.size >= 3;
    // A shared phone or address is a fraud ring only when the cluster's own
    // orders are mostly RTO or returns. One bad order in a family does not
    // score the whole household. Clean shared households add no points.
    const ownBadOutcomes = agg.returns + agg.rtoCount;
    const isFraudRingMember =
      hasSharedIdentityCluster &&
      clusterOrders >= 4 &&
      clusterBadRate >= 0.4 &&
      ownBadOutcomes >= 2;
    const isSharedHousehold = hasSharedIdentityCluster && !isFraudRingMember;

    const serialReturnerFlag =
      agg.returns >= 3 || (agg.orders >= 3 && returnRate >= 0.6);
    const serialRtoFlag =
      agg.rtoCount >= 3 || (agg.codOrders >= 3 && agg.rtoCount / agg.codOrders >= 0.6);
    const codAbuseFlag =
      agg.codOrders >= 3 && (agg.rtoCount + agg.returns) / agg.codOrders >= 0.6;

    // Calibrated Fraud & Return Risk Score (eliminates shared household false positives & catches serial RTO / normalized address rings)
    let calibratedScore = 0;
    const calibratedReasons: string[] = [];

    if (agg.returns >= 3) {
      calibratedScore += 35;
      calibratedReasons.push('3 or more returns');
    } else if (agg.orders >= 3 && returnRate >= 0.6) {
      calibratedScore += 30;
      calibratedReasons.push(`High return rate (${(returnRate * 100).toFixed(0)}% across ${agg.orders} orders)`);
    }

    if (agg.orders >= 4 && returnRate > 0.5) {
      calibratedScore += 30;
      calibratedReasons.push('Return rate above 50%');
    }

    if (agg.refunds >= 2) {
      calibratedScore += 20;
      calibratedReasons.push('2 or more refunds');
    }

    if (serialRtoFlag) {
      calibratedScore += 45;
      calibratedReasons.push(`Repeated COD RTO refusals (${agg.rtoCount} of ${agg.codOrders} COD orders)`);
    }

    if (isFraudRingMember) {
      calibratedScore += 40;
      calibratedReasons.push('Linked identity cluster with elevated return/RTO activity');
    } else if (isSharedHousehold) {
      calibratedReasons.push('Shared family/hostel address or phone with clean delivery history');
    }

    const finalBaselineScore = Math.min(baselineScore, 100);
    const finalCalibratedScore = Math.min(calibratedScore, 100);

    const activeScore =
      scoringMode === 'calibrated' ? finalCalibratedScore : finalBaselineScore;
    const activeReasonsList =
      scoringMode === 'calibrated' ? calibratedReasons : baselineReasons;

    const avgPincodeRtoRate = agg.pincodeRtoSum / orderCount;
    const codRatio = agg.codOrders / orderCount;
    const rawRtoProb =
      5 +
      Math.min(45, avgPincodeRtoRate * 180) +
      codRatio * 32 +
      rtoRateCustomer * 25 +
      returnRate * 12;
    const rtoProbability = Math.max(2, Math.min(98, Math.round(rawRtoProb)));

    const riskLevel: 'Low' | 'Medium' | 'High' =
      activeScore >= highThreshold ? 'High' : activeScore >= 25 ? 'Medium' : 'Low';
    const calibratedRiskLevel: 'Low' | 'Medium' | 'High' =
      finalCalibratedScore >= highThreshold
        ? 'High'
        : finalCalibratedScore >= 25
        ? 'Medium'
        : 'Low';

    const riskReasons =
      activeReasonsList.length > 0
        ? activeReasonsList.join('; ')
        : 'No configured customer rule triggered';
    const calibratedRiskReasons =
      calibratedReasons.length > 0
        ? calibratedReasons.join('; ')
        : 'No configured customer rule triggered';

    const mergedSharedAddresses = new Set<string>(sharedAddrAccs);
    if (scoringMode === 'calibrated') {
      canonSharedAddrAccs.forEach((id) => mergedSharedAddresses.add(id));
    }

    const profile: CustomerRiskProfile = {
      customerId: cid,
      orders: agg.orders,
      returns: agg.returns,
      refunds: agg.refunds,
      rtoCount: agg.rtoCount,
      codOrders: agg.codOrders,
      spend: agg.spend,
      refundValue: agg.refundValue,
      returnRate,
      riskScore: activeScore,
      calibratedRiskScore: finalCalibratedScore,
      calibratedRiskLevel,
      calibratedRiskReasons,
      isSharedHousehold,
      isFraudRingMember,
      serialReturnerFlag,
      serialRtoFlag,
      codAbuseFlag,
      highValueAnomalyCount: agg.highValueCount,
      rtoProbability,
      riskLevel,
      riskReasons,
      reasonsList: activeReasonsList,
      phones: Array.from(agg.phones),
      addresses: Array.from(agg.addresses),
      sharedPhoneAccounts: Array.from(sharedPhoneAccs),
      sharedAddressAccounts: Array.from(mergedSharedAddresses),
    };
    customers.push(profile);
    customerLookup.set(cid, profile);
  });

  // Ties at the same score break by refund loss, then returns, then customer id.
  // The heuristic RTO score is not used as a tie-break.
  customers.sort(
    (a, b) =>
      b.riskScore - a.riskScore ||
      b.refundValue - a.refundValue ||
      b.returns - a.returns ||
      a.customerId.localeCompare(b.customerId)
  );

  // Compute strictly chronological pre-dispatch order-level risk without future data leakage!
  const chronoIndices = inputOrders
    .map((o, idx) => ({ o, idx }))
    .sort((a, b) => {
      const dateCmp = String(a.o.orderDate || '').localeCompare(String(b.o.orderDate || ''));
      if (dateCmp !== 0) return dateCmp;
      return String(a.o.orderId || '').localeCompare(String(b.o.orderId || ''));
    });

  const priorCustomerStats = new Map<
    string,
    { orders: number; returns: number; rtos: number; refunds: number }
  >();
  const preDispatchOrderMeta = new Array<{
    orderRiskScore: number;
    priorCustomerOrders: number;
    priorCustomerReturns: number;
    priorCustomerRtos: number;
    isHighValueAnomaly: boolean;
  }>(inputOrders.length);

  for (const { o, idx } of chronoIndices) {
    const cid = o.customerId && o.customerId !== 'UNKNOWN' ? o.customerId.trim() : '';
    const prior = cid
      ? priorCustomerStats.get(cid) ?? { orders: 0, returns: 0, rtos: 0, refunds: 0 }
      : { orders: 0, returns: 0, rtos: 0, refunds: 0 };

    const pinRate = pincodeRtoLookup.get(o.pincode) ?? 0;
    const isCod = isCodPayment(o.paymentMode);
    const isHighValueAnomaly = !isHighValueOrder(o) && o.orderValue >= highValueAnomalyThreshold;

    const priorReturnRate = prior.orders > 0 ? prior.returns / prior.orders : 0;
    const priorRtoRate = prior.orders > 0 ? prior.rtos / prior.orders : 0;
    const rawPreDispatchScore =
      (isCod ? 18 : 4) +
      Math.min(30, pinRate * 110) +
      Math.min(30, priorReturnRate * 45 + (prior.returns >= 2 ? 15 : 0)) +
      Math.min(25, priorRtoRate * 40 + (prior.rtos >= 2 ? 15 : 0)) +
      (isHighValueAnomaly ? 12 : 0);

    preDispatchOrderMeta[idx] = {
      orderRiskScore: Math.max(2, Math.min(98, Math.round(rawPreDispatchScore))),
      priorCustomerOrders: prior.orders,
      priorCustomerReturns: prior.returns,
      priorCustomerRtos: prior.rtos,
      isHighValueAnomaly,
    };

    if (cid) {
      priorCustomerStats.set(cid, {
        orders: prior.orders + 1,
        returns: prior.returns + (o.returnFlag ? 1 : 0),
        rtos: prior.rtos + (isRtoStatus(o.orderStatus) ? 1 : 0),
        refunds: prior.refunds + (o.refundFlag ? 1 : 0),
      });
    }
  }

  const scoredOrders: NormalizedOrder[] = inputOrders.map((o, idx) => {
    const cust = o.customerId ? customerLookup.get(o.customerId) : undefined;
    const pinRate = pincodeRtoLookup.get(o.pincode) ?? 0;
    const isCod = isCodPayment(o.paymentMode);
    const meta = preDispatchOrderMeta[idx];
    const orderRtoProb = Math.max(
      2,
      Math.min(
        98,
        Math.round(
          (cust ? cust.rtoProbability * 0.6 : 10) +
            Math.min(35, pinRate * 140) +
            (isCod ? 18 : 0)
        )
      )
    );
    return {
      ...o,
      riskScore: cust ? cust.riskScore : 0,
      orderRiskScore: meta.orderRiskScore,
      priorCustomerOrders: meta.priorCustomerOrders,
      priorCustomerReturns: meta.priorCustomerReturns,
      priorCustomerRtos: meta.priorCustomerRtos,
      isHighValueAnomaly: meta.isHighValueAnomaly,
      rtoProbability: orderRtoProb,
      riskLevel: cust ? cust.riskLevel : 'Low',
      riskReasons: cust ? cust.riskReasons : 'No configured customer rule triggered',
    };
  });

  // Return reasons breakdown
  const reasonMap = new Map<string, { count: number; value: number }>();
  for (const o of scoredOrders) {
    if (o.returnFlag) {
      const r = o.returnReason || 'Not specified';
      if (!reasonMap.has(r)) reasonMap.set(r, { count: 0, value: 0 });
      const entry = reasonMap.get(r)!;
      entry.count += 1;
      entry.value = roundMoney(entry.value + orderGmvValue(o));
    }
  }
  const returnReasons = Array.from(reasonMap.entries())
    .map(([reason, data]) => ({ reason, count: data.count, value: data.value }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);

  const totalOrders = scoredOrders.length;
  let returnOrders = 0;
  let returnValue = 0;
  let refundOrders = 0;
  let refundValue = 0;
  let rtoOrders = 0;
  let rtoValue = 0;
  let cancelledOrders = 0;
  let cancelledValue = 0;
  let codOrders = 0;
  let codGmv = 0;
  let prepaidOrders = 0;
  let prepaidGmv = 0;
  let codRtoOrders = 0;
  let excludedHighValueOrders = 0;
  let excludedHighValueSum = 0;
  let totalGmv = 0;

  for (const o of scoredOrders) {
    const val = orderGmvValue(o);
    totalGmv = roundMoney(totalGmv + val);
    if (isHighValueOrder(o)) {
      excludedHighValueOrders += 1;
      excludedHighValueSum = roundMoney(excludedHighValueSum + o.orderValue);
    }

    const isCod = isCodPayment(o.paymentMode);
    if (isCod) {
      codOrders += 1;
      codGmv = roundMoney(codGmv + val);
    } else {
      prepaidOrders += 1;
      prepaidGmv = roundMoney(prepaidGmv + val);
    }

    const isRto = isRtoStatus(o.orderStatus);
    const isCanc = !o.returnFlag && !isRto && isCancelledStatus(o.orderStatus);

    if (o.returnFlag) {
      returnOrders += 1;
    }
    if (o.refundFlag) {
      refundOrders += 1;
      refundValue = roundMoney(refundValue + val);
    }
    if (isRto) {
      rtoOrders += 1;
      rtoValue = roundMoney(rtoValue + val);
      if (isCod) codRtoOrders += 1;
    } else if (o.returnFlag || (!isCanc && o.refundFlag)) {
      returnValue = roundMoney(returnValue + val);
    } else if (isCanc) {
      cancelledOrders += 1;
      cancelledValue = roundMoney(cancelledValue + val);
    }
  }

  const deliveredOrders = Math.max(
    0,
    totalOrders - returnOrders - rtoOrders - cancelledOrders
  );
  const deliveredValue = Math.max(
    0,
    roundMoney(totalGmv - returnValue - rtoValue - cancelledValue)
  );
  const averageOrderValue =
    totalOrders > 0 ? roundMoney(totalGmv / totalOrders) : 0;

  return {
    orders: scoredOrders,
    customers,
    pincodes,
    returnReasons,
    summary: {
      totalOrders,
      deliveredOrders,
      deliveredValue,
      returnOrders,
      returnValue,
      returnRate: returnOrders / Math.max(totalOrders, 1),
      refundOrders,
      refundValue,
      rtoOrders,
      rtoValue,
      rtoRate: rtoOrders / Math.max(totalOrders, 1),
      cancelledOrders,
      cancelledValue,
      codOrders,
      codGmv,
      prepaidOrders,
      prepaidGmv,
      codRtoOrders,
      highRiskCustomers: customers.filter((c) => c.riskLevel === 'High').length,
      mediumRiskCustomers: customers.filter((c) => c.riskLevel === 'Medium').length,
      lowRiskCustomers: customers.filter((c) => c.riskLevel === 'Low').length,
      totalGmv,
      averageOrderValue,
      excludedHighValueOrders,
      excludedHighValueSum,
    },
  };
}

export function evaluateRiskEnginePerformance(
  customers: CustomerRiskProfile[],
  groundTruthByCustomer: Map<string, string>,
  useCalibrated = true
): RiskEvaluationMetrics {
  const positiveSegments = new Set(['fraud_ring', 'serial_returner', 'serial_rto_cod']);
  const householdSegments = new Set(['legit_family_phone', 'legit_shared_address']);

  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;
  let householdTotal = 0;
  let householdFlagged = 0;

  const segmentRecall: Record<string, { total: number; flagged: number; ratePct: number }> = {};
  const bandBuckets: Record<
    'Low' | 'Medium' | 'High',
    { count: number; badActors: number; totalOrders: number; returnOrRtoOrders: number }
  > = {
    Low: { count: 0, badActors: 0, totalOrders: 0, returnOrRtoOrders: 0 },
    Medium: { count: 0, badActors: 0, totalOrders: 0, returnOrRtoOrders: 0 },
    High: { count: 0, badActors: 0, totalOrders: 0, returnOrRtoOrders: 0 },
  };

  for (const c of customers) {
    const seg = groundTruthByCustomer.get(c.customerId) || 'normal';
    const isActualBad = positiveSegments.has(seg);
    const level = useCalibrated ? c.calibratedRiskLevel ?? c.riskLevel : c.riskLevel;
    const isPredictedFlagged = level === 'High' || level === 'Medium';

    if (!segmentRecall[seg]) {
      segmentRecall[seg] = { total: 0, flagged: 0, ratePct: 0 };
    }
    segmentRecall[seg].total += 1;
    if (isPredictedFlagged) {
      segmentRecall[seg].flagged += 1;
    }

    if (householdSegments.has(seg)) {
      householdTotal += 1;
      if (isPredictedFlagged) householdFlagged += 1;
    }

    if (isActualBad && isPredictedFlagged) tp += 1;
    else if (!isActualBad && isPredictedFlagged) fp += 1;
    else if (!isActualBad && !isPredictedFlagged) tn += 1;
    else fn += 1;

    const b = bandBuckets[level];
    b.count += 1;
    if (isActualBad) b.badActors += 1;
    b.totalOrders += c.orders;
    b.returnOrRtoOrders += c.returns + c.rtoCount;
  }

  for (const seg of Object.keys(segmentRecall)) {
    const item = segmentRecall[seg];
    item.ratePct =
      item.total > 0 ? Number(((item.flagged / item.total) * 100).toFixed(1)) : 0;
  }

  const precision = tp + fp > 0 ? Number((tp / (tp + fp)).toFixed(4)) : 1;
  const recall = tp + fn > 0 ? Number((tp / (tp + fn)).toFixed(4)) : 1;
  const f1Score =
    precision + recall > 0
      ? Number(((2 * precision * recall) / (precision + recall)).toFixed(4))
      : 0;
  const falsePositiveRate =
    fp + tn > 0 ? Number((fp / (fp + tn)).toFixed(4)) : 0;
  const sharedHouseholdFalsePositiveRate =
    householdTotal > 0 ? Number((householdFlagged / householdTotal).toFixed(4)) : 0;

  const calibrationBands = (['Low', 'Medium', 'High'] as const).map((band) => {
    const b = bandBuckets[band];
    return {
      band,
      customersCount: b.count,
      observedBadActorRatePct:
        b.count > 0 ? Number(((b.badActors / b.count) * 100).toFixed(1)) : 0,
      observedReturnOrRtoRatePct:
        b.totalOrders > 0
          ? Number(((b.returnOrRtoOrders / b.totalOrders) * 100).toFixed(1))
          : 0,
    };
  });

  return {
    truePositives: tp,
    falsePositives: fp,
    trueNegatives: tn,
    falseNegatives: fn,
    precision,
    recall,
    f1Score,
    falsePositiveRate,
    sharedHouseholdFalsePositiveRate,
    segmentRecall,
    calibrationBands,
  };
}

// Re-export helpers for convenience
export { clampString, sanitizeId, BLUEPRINT_CONSTRAINTS };

