import type { CanonicalOrderPayload } from './connectors.ts';

export type CheckoutDecision = 'ALLOW_COD' | 'VERIFY_WHATSAPP' | 'REQUIRE_PREPAID';

export interface CheckoutRiskInput {
  orderId?: string;
  customerId?: string;
  phone?: string;
  address?: string;
  pincode?: string;
  paymentMode?: string;
  orderValue?: number;
  highRiskThreshold?: number;
  rtoAlertThreshold?: number;
  highCodVerifyAmount?: number;
}

export interface CheckoutRiskResponse {
  decision: CheckoutDecision;
  score: number;
  riskBand: 'High' | 'Medium' | 'Low';
  reasons: string[];
  matchedCustomerOrders: number;
  matchedRingAccounts: string[];
  zoneStats: {
    pincode: string;
    totalOrders: number;
    rtoRatePct: number;
    sampleReliable: boolean;
  };
  evaluatedAt: string;
}

const MIN_RELIABLE_ZONE_ORDERS = 30;

function cleanDigits(raw: unknown): string {
  const d = String(raw ?? '').replace(/\D/g, '');
  if (d.length > 10 && (d.startsWith('91') || d.startsWith('0'))) {
    return d.slice(-10);
  }
  return d;
}

function cleanAddress(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function cleanPincode(raw: unknown): string {
  return String(raw ?? '').trim().toUpperCase();
}

export function evaluateCheckoutRisk(
  input: CheckoutRiskInput,
  ledger: CanonicalOrderPayload[]
): CheckoutRiskResponse {
  const highRiskThreshold = Math.min(90, Math.max(25, Number(input.highRiskThreshold ?? 50)));
  const rtoAlertThreshold = Math.min(80, Math.max(5, Number(input.rtoAlertThreshold ?? 20)));
  const highCodVerifyAmount = Math.max(0, Number(input.highCodVerifyAmount ?? 2500));

  const customerId = String(input.customerId || '').trim();
  const phone = cleanDigits(input.phone);
  const address = cleanAddress(input.address);
  const pincode = cleanPincode(input.pincode);
  const payModeRaw = String(input.paymentMode || 'COD').trim().toUpperCase();
  const isCod = payModeRaw === 'COD' || payModeRaw.includes('CASH');
  const orderValue = Math.max(0, Number(input.orderValue || 0));

  const customerOrders = customerId
    ? ledger.filter((o) => o.customerId.toLowerCase() === customerId.toLowerCase())
    : [];

  const matchedRingAccounts = new Set<string>();
  let ringNegativeOrders = 0;

  for (const ord of ledger) {
    const sameId =
      Boolean(customerId) && ord.customerId.toLowerCase() === customerId.toLowerCase();
    const ordPhone = cleanDigits(ord.phone);
    const ordAddress = cleanAddress(ord.address);

    const phoneMatch = Boolean(phone && phone.length >= 8 && ordPhone === phone);
    const addressMatch = Boolean(address && address.length >= 10 && ordAddress === address);

    if (!sameId && (phoneMatch || addressMatch)) {
      matchedRingAccounts.add(ord.customerId);
      if (ord.orderStatus === 'RTO' || ord.orderStatus === 'Returned' || ord.returnFlag) {
        ringNegativeOrders += 1;
      }
    }
  }

  let zoneTotal = 0;
  let zoneRto = 0;
  if (pincode) {
    for (const ord of ledger) {
      if (cleanPincode(ord.pincode) === pincode) {
        zoneTotal += 1;
        if (ord.orderStatus === 'RTO') {
          zoneRto += 1;
        }
      }
    }
  }
  const zoneRtoRatePct = zoneTotal > 0 ? Number(((zoneRto / zoneTotal) * 100).toFixed(1)) : 0;
  const sampleReliable = zoneTotal >= MIN_RELIABLE_ZONE_ORDERS;

  let score = 0;
  const reasons: string[] = [];

  if (customerOrders.length > 0) {
    const returnsCount = customerOrders.filter(
      (o) => o.returnFlag || o.orderStatus === 'Returned'
    ).length;
    const rtoCount = customerOrders.filter((o) => o.orderStatus === 'RTO').length;
    const negativeRate = (returnsCount + rtoCount) / customerOrders.length;

    if (rtoCount >= 2) {
      score += 45;
      reasons.push(`Repeat COD RTO history (${rtoCount} prior RTO orders)`);
    } else if (rtoCount === 1) {
      score += 22;
      reasons.push('1 prior COD RTO recorded on this customer ID');
    }

    if (returnsCount >= 2) {
      score += 30;
      reasons.push(`Repeat return pattern (${returnsCount} returns across ${customerOrders.length} orders)`);
    } else if (returnsCount === 1) {
      score += 12;
      reasons.push('1 prior return on customer profile');
    }

    if (customerOrders.length >= 3 && negativeRate >= 0.6) {
      score += 15;
      reasons.push(`High negative order ratio (${Math.round(negativeRate * 100)}%)`);
    }
  } else {
    reasons.push('First-time customer ID in active store ledger');
  }

  if (matchedRingAccounts.size > 0 && ringNegativeOrders > 0) {
    score += 40;
    reasons.push(
      `Shared phone/address ring linked to ${matchedRingAccounts.size} other account(s) with ${ringNegativeOrders} return/RTO event(s)`
    );
  }

  if (sampleReliable && zoneRtoRatePct >= rtoAlertThreshold) {
    score += 20;
    reasons.push(
      `Zone ${pincode} RTO rate is ${zoneRtoRatePct}% across ${zoneTotal} orders (above ${rtoAlertThreshold}% limit)`
    );
  }

  if (isCod && orderValue >= highCodVerifyAmount && highCodVerifyAmount > 0) {
    score += 12;
    reasons.push(`High-ticket COD order (${orderValue.toLocaleString()} >= ${highCodVerifyAmount.toLocaleString()})`);
  }

  const clampedScore = Math.min(100, Math.max(0, Math.round(score)));
  const riskBand: CheckoutRiskResponse['riskBand'] =
    clampedScore >= highRiskThreshold ? 'High' : clampedScore >= 25 ? 'Medium' : 'Low';

  let decision: CheckoutDecision = 'ALLOW_COD';
  if (!isCod) {
    decision = 'ALLOW_COD';
    reasons.unshift('Prepaid order carries zero doorstep COD refusal risk');
  } else if (
    clampedScore >= highRiskThreshold ||
    (matchedRingAccounts.size > 0 && ringNegativeOrders > 0) ||
    (sampleReliable && zoneRtoRatePct >= rtoAlertThreshold && clampedScore >= 25)
  ) {
    decision = 'REQUIRE_PREPAID';
  } else if (clampedScore >= 25 || (orderValue >= highCodVerifyAmount && highCodVerifyAmount > 0)) {
    decision = 'VERIFY_WHATSAPP';
  }

  return {
    decision,
    score: clampedScore,
    riskBand,
    reasons,
    matchedCustomerOrders: customerOrders.length,
    matchedRingAccounts: Array.from(matchedRingAccounts).slice(0, 10),
    zoneStats: {
      pincode,
      totalOrders: zoneTotal,
      rtoRatePct: zoneRtoRatePct,
      sampleReliable,
    },
    evaluatedAt: new Date().toISOString(),
  };
}
