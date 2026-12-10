import Papa from 'papaparse';
import {
  NormalizedOrder,
  REQUIRED_COLUMNS,
  CANONICAL_COLUMNS,
  normalizeColumnKey,
  normalizeCanonicalAddress,
  roundMoney,
} from './riskEngine';

export type InferredColumnType =
  | 'string'
  | 'numeric'
  | 'currency'
  | 'date'
  | 'boolean'
  | 'pincode'
  | 'phone'
  | 'email'
  | 'categorical';

export interface ColumnProfile {
  columnName: string;
  normalizedKey: string;
  inferredType: InferredColumnType;
  totalCount: number;
  nullCount: number;
  nullPct: number;
  uniqueCount: number;
  cardinalityRatio: number;
  duplicateCount: number;
  duplicatePct: number;
  invalidCount: number;
  minNumeric?: number;
  maxNumeric?: number;
  meanNumeric?: number;
  medianNumeric?: number;
  stdDevNumeric?: number;
  q25Numeric?: number;
  q75Numeric?: number;
  iqrNumeric?: number;
  outlierCountNumeric?: number;
  minDate?: string;
  maxDate?: string;
  datePatterns?: {
    isoCount: number;
    slashCount: number;
    dashCount: number;
    textMonthCount: number;
    ambiguousCount: number;
    invalidCount: number;
  };
  minTextLength: number;
  maxTextLength: number;
  sampleValues: string[];
}

export type SchemaMatchMethod =
  | 'exact'
  | 'alias'
  | 'fuzzy'
  | 'value_pattern'
  | 'user_override'
  | 'unmapped';

export interface ColumnSchemaMapping {
  sourceHeader: string;
  normalizedHeader: string;
  mappedCanonicalField: string | null;
  confidence: number;
  matchMethod: SchemaMatchMethod;
  requiresUserConfirmation: boolean;
  reason: string;
}

export interface SchemaInferenceReport {
  mappings: ColumnSchemaMapping[];
  missingCanonicalFields: string[];
  uncertainMappings: ColumnSchemaMapping[];
  extraSourceColumns: string[];
  hasAllRequiredColumns: boolean;
}

export type DuplicateResolutionPolicy =
  | 'auto_resolve'
  | 'manual_review'
  | 'retain_separate';

export type DuplicateClusterKind =
  | 'exact_duplicate_order'
  | 'conflicting_duplicate_order'
  | 'probable_transaction_duplicate'
  | 'linked_customer_household'
  | 'linked_customer_identity';

export interface EntityResolutionCluster {
  clusterId: string;
  kind: DuplicateClusterKind;
  primaryOrderId: string;
  relatedOrderIds: string[];
  rowNumbers: number[];
  confidence: number;
  policy: DuplicateResolutionPolicy;
  differingFields: string[];
  matchReason: string;
}

export type AnomalyClassification =
  | 'data_error'
  | 'statistical_outlier'
  | 'business_exception'
  | 'fraud_indicator';

export interface DetectedAnomalyRecord {
  rowNumber: number;
  orderId: string;
  field: string;
  rawValue: string;
  classification: AnomalyClassification;
  detector: 'iqr' | 'robust_zscore' | 'isolation_score' | 'shifted_column' | 'status_consistency' | 'date_range' | 'business_rule';
  score: number;
  reason: string;
}

export type CorrectionCategory =
  | 'A_SAFE_AUTO'
  | 'B_SUGGESTED_APPROVAL'
  | 'C_QUARANTINE'
  | 'D_BUSINESS_EXCEPTION';

export interface TransformationLogEntry {
  importId: string;
  rowNumber: number;
  orderId: string;
  field: string;
  originalValue: string;
  correctedValue: string;
  classification: CorrectionCategory;
  reason: string;
  ruleOrModel: string;
  confidence: number;
  timestamp: string;
}

export interface QualityDeduction {
  dimension:
    | 'completeness'
    | 'validity'
    | 'consistency'
    | 'uniqueness'
    | 'accuracyProxy'
    | 'referentialIntegrity';
  pointsDeducted: number;
  reason: string;
}

export interface DataQualityScorecard {
  overallScore: number;
  grade: 'A' | 'B' | 'C' | 'D' | 'F';
  completeness: number;
  validity: number;
  consistency: number;
  uniqueness: number;
  accuracyProxy: number;
  referentialIntegrity: number;
  deductions: QualityDeduction[];
  proxyDisclaimer: string;
}

export interface DataDriftReport {
  hasBaseline: boolean;
  addedColumns: string[];
  removedColumns: string[];
  orderValuePsi: number;
  returnRateDeltaPct: number;
  rtoRateDeltaPct: number;
  missingValueDeltaPct: number;
  driftSeverity: 'none' | 'low' | 'moderate' | 'high';
  driftAlerts: string[];
}

export interface RawIngestionMetadata {
  importId: string;
  datasetFingerprint: string;
  encodingDetected: 'UTF-8' | 'UTF-8-BOM' | 'UTF-8-REPLACEMENT-CHARS';
  delimiterDetected: string;
  rawRowCount: number;
  headerColumns: string[];
  malformedRowNumbers: number[];
  shiftedRowNumbers: number[];
}

export interface DataIntelligencePipelineReport {
  ingestion: RawIngestionMetadata;
  columnProfiles: ColumnProfile[];
  schemaInference: SchemaInferenceReport;
  entityResolution: EntityResolutionCluster[];
  anomalies: DetectedAnomalyRecord[];
  transformations: TransformationLogEntry[];
  qualityScorecard: DataQualityScorecard;
  driftReport: DataDriftReport;
}

const CANONICAL_SYNONYM_DICTIONARY: Record<string, string[]> = {
  order_id: [
    'order_id',
    'orderid',
    'order_number',
    'order_no',
    'order_code',
    'name',
    'shopify_order_name',
    'wc_order_id',
    'suborder_id',
    'suborder_code',
    'awb_order_id',
    'shopify_order_id',
    'channel_order_id',
    'shipment_id',
    'txn_id',
    'transaction_id',
  ],
  order_date: [
    'order_date',
    'orderdate',
    'date',
    'created_at',
    'paid_at',
    'date_created',
    'order_created_at',
    'order_created_date',
    'purchase_date',
    'transaction_date',
    'booking_date',
    'ordered_on',
  ],
  customer_id: [
    'customer_id',
    'customerid',
    'customer',
    'customer_code',
    'customer_name',
    'shipping_name',
    'buyer_id',
    'user_id',
    'client_id',
    'customer_email',
    'email',
    'email_address',
    'shopper_id',
  ],
  phone: [
    'phone',
    'phone_number',
    'shipping_phone',
    'customer_mobile',
    'mobile',
    'mobile_no',
    'mobile_number',
    'contact_number',
    'customer_phone',
    'buyer_phone',
    'whatsapp_number',
  ],
  address: [
    'address',
    'shipping_address',
    'shipping_street',
    'shipping_address1',
    'shipping_address_1',
    'address_1',
    'delivery_address',
    'street_address',
    'customer_address',
    'address_line_1',
    'full_address',
  ],
  pincode: [
    'pincode',
    'pin_code',
    'postal_code',
    'postcode',
    'shipping_zip',
    'shipping_postcode',
    'zip',
    'zipcode',
    'zip_code',
    'delivery_pincode',
    'shipping_pincode',
  ],
  payment_mode: ['payment_mode', 'payment', 'pay_mode', 'pay_method', 'payment_method', 'Payment Type', 'tender_type', 'cod_or_prepaid', 'financial_status', 'gateway'],
  order_value: [
    'order_value',
    'order_amount',
    'amount',
    'total',
    'total_inr',
    'subtotal',
    'total_amount',
    'grand_total',
    'gmv',
    'net_amount',
    'order_total',
    'collectable_amount',
  ],
  order_status: [
    'order_status',
    'status',
    'shipment_status',
    'delivery_status',
    'fulfillment_status',
    'wc_status',
    'current_status',
  ],
  return_flag: [
    'return_flag',
    'returned',
    'is_returned',
    'has_return',
    'return_status',
    'customer_return',
  ],
  refund_flag: [
    'refund_flag',
    'refunded',
    'is_refunded',
    'has_refund',
    'refund_status',
    'refund_issued',
  ],
  return_reason: [
    'return_reason',
    'reason',
    'cancellation_reason',
    'rto_reason',
    'refund_reason',
    'issue_reason',
  ],
  // Optional shipment columns (courier, charges, attempts).
  courier: [
    'courier',
    'courier_name',
    'courier_partner',
    'carrier',
    'carrier_name',
    'shipping_partner',
    'shipping_carrier',
    'logistics_partner',
    'delivery_partner',
    'courier_company',
  ],
  awb: ['awb', 'awb_number', 'awb_no', 'awb_code', 'tracking_number', 'tracking_id', 'tracking_no', 'waybill'],
  forward_freight: [
    'forward_freight',
    'forward_shipping_charge',
    'shipping_charge',
    'shipping_charges',
    'shipping_cost',
    'freight_charge',
    'freight_charges',
    'forward_charge',
  ],
  return_freight: [
    'return_freight',
    'return_shipping_charge',
    'rto_charge',
    'rto_charges',
    'rto_freight',
    'rto_cost',
    'rto_shipping_charge',
  ],
  cod_charge: ['cod_charge', 'cod_charges', 'cod_fee', 'cod_fees', 'cod_handling_charge'],
  delivery_attempts: [
    'delivery_attempts',
    'attempts',
    'attempt_count',
    'ndr_attempts',
    'no_of_attempts',
    'delivery_attempt_count',
  ],
};

/**
 * Computes a deterministic FNV-1a 32-bit hex fingerprint for idempotency & duplicate import detection.
 */
export function computeDatasetFingerprint(rawText: string): string {
  const normalized = String(rawText || '').replace(/\r\n/g, '\n').trim();
  let hash = 0x811c9dc5;
  for (let i = 0; i < normalized.length; i++) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  const unsigned = hash >>> 0;
  return `FP-${unsigned.toString(16).toUpperCase().padStart(8, '0')}-${normalized.length}`;
}

/**
 * Bigram Dice similarity (0..1) for fuzzy column header & entity matching.
 */
export function computeDiceSimilarity(a: string, b: string): number {
  const s1 = a.toLowerCase().replace(/[^a-z0-9]/g, '');
  const s2 = b.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!s1 && !s2) return 1;
  if (!s1 || !s2) return 0;
  if (s1 === s2) return 1;
  if (s1.length < 2 || s2.length < 2) {
    return s1 === s2 ? 1 : 0;
  }

  const bigrams1 = new Map<string, number>();
  for (let i = 0; i < s1.length - 1; i++) {
    const bg = s1.slice(i, i + 2);
    bigrams1.set(bg, (bigrams1.get(bg) || 0) + 1);
  }

  let intersection = 0;
  for (let i = 0; i < s2.length - 1; i++) {
    const bg = s2.slice(i, i + 2);
    const count = bigrams1.get(bg) || 0;
    if (count > 0) {
      bigrams1.set(bg, count - 1);
      intersection += 1;
    }
  }

  return roundMoney((2 * intersection) / (s1.length - 1 + (s2.length - 1)));
}

/**
 * Normalizes Unicode strings (NFKC), strips zero-width characters, and collapses whitespace.
 */
export function normalizeUnicodeText(raw: unknown): string {
  const s = String(raw ?? '');
  if (!s) return '';
  return s
    .normalize('NFKC')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Normalizes email addresses when present in customer_id or contact fields.
 */
export function normalizeEmailAddress(raw: unknown): {
  email: string;
  isValidEmail: boolean;
} {
  const cleaned = normalizeUnicodeText(raw).toLowerCase();
  const isValidEmail = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleaned);
  return { email: cleaned, isValidEmail };
}

/**
 * STAGE 2: Automatic Data Profiling across all raw columns.
 */
export function profileDatasetColumns(
  rows: Record<string, unknown>[],
  headers: string[]
): ColumnProfile[] {
  const totalCount = rows.length;
  return headers.map((header) => {
    const normalizedKey = normalizeColumnKey(header);
    let nullCount = 0;
    let minTextLength = Number.POSITIVE_INFINITY;
    let maxTextLength = 0;
    const freqMap = new Map<string, number>();
    const numericVals: number[] = [];
    const sampleValues: string[] = [];

    let isoDateCount = 0;
    let slashDateCount = 0;
    let dashDateCount = 0;
    let textMonthDateCount = 0;
    let ambiguousDateCount = 0;
    let dateCandidateCount = 0;
    let currencySymbolCount = 0;
    let boolCandidateCount = 0;
    let pincodeCandidateCount = 0;
    let phoneCandidateCount = 0;
    let emailCandidateCount = 0;
    const isoDatesSorted: string[] = [];

    for (let i = 0; i < totalCount; i++) {
      const rawVal = rows[i]?.[header];
      const strVal = normalizeUnicodeText(rawVal);
      if (!strVal) {
        nullCount += 1;
        continue;
      }

      if (strVal.length < minTextLength) minTextLength = strVal.length;
      if (strVal.length > maxTextLength) maxTextLength = strVal.length;

      freqMap.set(strVal, (freqMap.get(strVal) || 0) + 1);
      if (sampleValues.length < 5 && !sampleValues.includes(strVal)) {
        sampleValues.push(strVal);
      }

      // Check currency/numeric
      if (/[₹$€£]|^(?:rs\.?|inr|usd)/i.test(strVal)) {
        currencySymbolCount += 1;
      }
      const numCleaned = strVal
        .replace(/(?:rs\.?|inr|usd|aed|sar|gbp|eur)/gi, '')
        .replace(/[₹$€£,\s]/g, '');
      if (/^[+-]?\d+(\.\d+)?$/.test(numCleaned)) {
        const n = Number(numCleaned);
        if (Number.isFinite(n)) {
          numericVals.push(n);
        }
      }

      // Check boolean
      if (/^(?:0|1|true|false|yes|no|y|n|returned|refunded)$/i.test(strVal)) {
        boolCandidateCount += 1;
      }

      // Check 6-digit Indian pincode
      if (/^[1-9]\d{5}$/.test(strVal)) {
        pincodeCandidateCount += 1;
      }

      // Check Indian phone
      const digitsOnly = strVal.replace(/\D/g, '');
      if (
        (digitsOnly.length === 10 && /^[6-9]\d{9}$/.test(digitsOnly)) ||
        (digitsOnly.length === 12 && /^91[6-9]\d{9}$/.test(digitsOnly))
      ) {
        phoneCandidateCount += 1;
      }

      // Check Email
      if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(strVal)) {
        emailCandidateCount += 1;
      }

      // Check Date patterns
      if (/^\d{4}-\d{1,2}-\d{1,2}/.test(strVal)) {
        isoDateCount += 1;
        dateCandidateCount += 1;
        isoDatesSorted.push(strVal.slice(0, 10));
      } else if (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(strVal)) {
        slashDateCount += 1;
        dateCandidateCount += 1;
        const parts = strVal.split('/').map(Number);
        if (parts[0] <= 12 && parts[1] <= 12 && parts[0] !== parts[1]) {
          ambiguousDateCount += 1;
        }
      } else if (/^\d{1,2}-\d{1,2}-\d{4}$/.test(strVal)) {
        dashDateCount += 1;
        dateCandidateCount += 1;
      } else if (
        /^\d{1,2}[\s\-]+[A-Za-z]{3,9}[\s\-,]+\d{4}$/.test(strVal) ||
        /^[A-Za-z]{3,9}[\s\-]+\d{1,2},?[\s\-]+\d{4}$/.test(strVal)
      ) {
        textMonthDateCount += 1;
        dateCandidateCount += 1;
      }
    }

    const nonNullCount = totalCount - nullCount;
    const uniqueCount = freqMap.size;
    let duplicateCount = 0;
    for (const count of freqMap.values()) {
      if (count > 1) duplicateCount += count - 1;
    }

    // Infer column type
    let inferredType: InferredColumnType = 'string';
    if (nonNullCount > 0) {
      if (dateCandidateCount / nonNullCount >= 0.6 || normalizedKey === 'order_date') {
        inferredType = 'date';
      } else if (
        (pincodeCandidateCount / nonNullCount >= 0.6 && normalizedKey.includes('pin')) ||
        normalizedKey === 'pincode'
      ) {
        inferredType = 'pincode';
      } else if (
        (phoneCandidateCount / nonNullCount >= 0.6 && normalizedKey.includes('phone')) ||
        normalizedKey === 'phone'
      ) {
        inferredType = 'phone';
      } else if (emailCandidateCount / nonNullCount >= 0.6) {
        inferredType = 'email';
      } else if (
        boolCandidateCount / nonNullCount >= 0.8 &&
        (normalizedKey.includes('flag') ||
          normalizedKey.includes('return') ||
          normalizedKey.includes('refund'))
      ) {
        inferredType = 'boolean';
      } else if (
        numericVals.length / nonNullCount >= 0.7 &&
        (currencySymbolCount > 0 || normalizedKey === 'order_value')
      ) {
        inferredType = 'currency';
      } else if (numericVals.length / nonNullCount >= 0.8) {
        inferredType = 'numeric';
      } else if (uniqueCount <= Math.max(12, nonNullCount * 0.05)) {
        inferredType = 'categorical';
      }
    }

    // Compute numeric distribution & IQR outliers
    let minNumeric: number | undefined;
    let maxNumeric: number | undefined;
    let meanNumeric: number | undefined;
    let medianNumeric: number | undefined;
    let stdDevNumeric: number | undefined;
    let q25Numeric: number | undefined;
    let q75Numeric: number | undefined;
    let iqrNumeric: number | undefined;
    let outlierCountNumeric: number | undefined;

    if (
      (inferredType === 'numeric' || inferredType === 'currency') &&
      numericVals.length > 0
    ) {
      const sorted = [...numericVals].sort((a, b) => a - b);
      minNumeric = sorted[0];
      maxNumeric = sorted[sorted.length - 1];
      let sum = 0;
      for (let i = 0; i < sorted.length; i++) sum += sorted[i];
      meanNumeric = roundMoney(sum / sorted.length);

      const pct = (p: number) => {
        const idx = (sorted.length - 1) * p;
        const lo = Math.floor(idx);
        const hi = Math.ceil(idx);
        if (lo === hi) return sorted[lo];
        return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
      };
      q25Numeric = roundMoney(pct(0.25));
      medianNumeric = roundMoney(pct(0.5));
      q75Numeric = roundMoney(pct(0.75));
      iqrNumeric = roundMoney(q75Numeric - q25Numeric);

      let sqDiff = 0;
      const upperFence = q75Numeric + 1.5 * iqrNumeric;
      const lowerFence = q25Numeric - 1.5 * iqrNumeric;
      let outliers = 0;
      for (let i = 0; i < sorted.length; i++) {
        const d = sorted[i] - meanNumeric;
        sqDiff += d * d;
        if (sorted[i] > upperFence || sorted[i] < lowerFence) {
          outliers += 1;
        }
      }
      stdDevNumeric = roundMoney(Math.sqrt(sqDiff / sorted.length));
      outlierCountNumeric = outliers;
    }

    let invalidCount = 0;
    if (inferredType === 'date') {
      invalidCount = Math.max(0, nonNullCount - dateCandidateCount);
    } else if (inferredType === 'currency' || inferredType === 'numeric') {
      invalidCount = Math.max(0, nonNullCount - numericVals.length);
    } else if (inferredType === 'pincode') {
      invalidCount = Math.max(0, nonNullCount - pincodeCandidateCount);
    } else if (inferredType === 'boolean') {
      invalidCount = Math.max(0, nonNullCount - boolCandidateCount);
    }

    isoDatesSorted.sort();

    return {
      columnName: header,
      normalizedKey,
      inferredType,
      totalCount,
      nullCount,
      nullPct: totalCount > 0 ? roundMoney((nullCount / totalCount) * 100) : 0,
      uniqueCount,
      cardinalityRatio:
        nonNullCount > 0 ? roundMoney(uniqueCount / nonNullCount) : 0,
      duplicateCount,
      duplicatePct:
        nonNullCount > 0 ? roundMoney((duplicateCount / nonNullCount) * 100) : 0,
      invalidCount,
      minNumeric,
      maxNumeric,
      meanNumeric,
      medianNumeric,
      stdDevNumeric,
      q25Numeric,
      q75Numeric,
      iqrNumeric,
      outlierCountNumeric,
      minDate: isoDatesSorted[0],
      maxDate: isoDatesSorted[isoDatesSorted.length - 1],
      datePatterns:
        inferredType === 'date'
          ? {
              isoCount: isoDateCount,
              slashCount: slashDateCount,
              dashCount: dashDateCount,
              textMonthCount: textMonthDateCount,
              ambiguousCount: ambiguousDateCount,
              invalidCount: Math.max(0, nonNullCount - dateCandidateCount),
            }
          : undefined,
      minTextLength: Number.isFinite(minTextLength) ? minTextLength : 0,
      maxTextLength,
      sampleValues,
    };
  });
}

/**
 * STAGE 3: Semantic Schema Inference using dictionary, alias, fuzzy matching, and value-pattern analysis.
 */
export function inferSemanticSchema(
  headers: string[],
  profiles: ColumnProfile[],
  userColumnOverrides: Record<string, string> = {}
): SchemaInferenceReport {
  const assignedCanonical = new Set<string>();
  const mappings: ColumnSchemaMapping[] = [];

  for (let i = 0; i < headers.length; i++) {
    const rawHeader = headers[i];
    const cleanHeader = rawHeader
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_]/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_|_$/g, '');
    const profile = profiles[i];

    // 1. Explicit user override
    if (userColumnOverrides[rawHeader]) {
      const target = userColumnOverrides[rawHeader];
      assignedCanonical.add(target);
      mappings.push({
        sourceHeader: rawHeader,
        normalizedHeader: cleanHeader,
        mappedCanonicalField: target,
        confidence: 1.0,
        matchMethod: 'user_override',
        requiresUserConfirmation: false,
        reason: `Mapped to "${target}" by explicit user override.`,
      });
      continue;
    }

    // 2. Exact canonical name
    if (
      CANONICAL_COLUMNS.includes(cleanHeader) &&
      !assignedCanonical.has(cleanHeader)
    ) {
      assignedCanonical.add(cleanHeader);
      mappings.push({
        sourceHeader: rawHeader,
        normalizedHeader: cleanHeader,
        mappedCanonicalField: cleanHeader,
        confidence: 1.0,
        matchMethod: 'exact',
        requiresUserConfirmation: false,
        reason: `Exact canonical header match for "${cleanHeader}".`,
      });
      continue;
    }

    // 3. Dictionary synonym match
    let matchedAlias: string | null = null;
    for (const [canonical, synonyms] of Object.entries(CANONICAL_SYNONYM_DICTIONARY)) {
      if (!assignedCanonical.has(canonical) && synonyms.includes(cleanHeader)) {
        matchedAlias = canonical;
        break;
      }
    }
    if (matchedAlias) {
      assignedCanonical.add(matchedAlias);
      mappings.push({
        sourceHeader: rawHeader,
        normalizedHeader: cleanHeader,
        mappedCanonicalField: matchedAlias,
        confidence: 0.96,
        matchMethod: 'alias',
        requiresUserConfirmation: false,
        reason: `Dictionary alias match: "${rawHeader}" -> "${matchedAlias}".`,
      });
      continue;
    }

    // 4. Fuzzy similarity + value pattern reinforcement
    let bestCanonical: string | null = null;
    let bestScore = 0;
    let bestMethod: SchemaMatchMethod = 'fuzzy';

    for (const [canonical, synonyms] of Object.entries(CANONICAL_SYNONYM_DICTIONARY)) {
      if (assignedCanonical.has(canonical)) continue;
      for (const syn of synonyms) {
        const sim = computeDiceSimilarity(cleanHeader, syn);
        let boost = 0;
        if (profile) {
          if (canonical === 'order_date' && profile.inferredType === 'date') boost = 0.12;
          if (canonical === 'pincode' && profile.inferredType === 'pincode') boost = 0.15;
          if (canonical === 'phone' && profile.inferredType === 'phone') boost = 0.15;
          if (
            canonical === 'order_value' &&
            (profile.inferredType === 'currency' || profile.inferredType === 'numeric')
          ) {
            boost = 0.1;
          }
        }
        const combined = Math.min(0.94, roundMoney(sim + boost));
        if (combined > bestScore) {
          bestScore = combined;
          bestCanonical = canonical;
          bestMethod = boost > 0 && sim < 0.75 ? 'value_pattern' : 'fuzzy';
        }
      }
    }

    if (bestCanonical && bestScore >= 0.65) {
      const requiresConfirmation = bestScore < 0.85;
      if (!requiresConfirmation) {
        assignedCanonical.add(bestCanonical);
      }
      mappings.push({
        sourceHeader: rawHeader,
        normalizedHeader: cleanHeader,
        mappedCanonicalField: bestCanonical,
        confidence: bestScore,
        matchMethod: bestMethod,
        requiresUserConfirmation: requiresConfirmation,
        reason: requiresConfirmation
          ? `Suggested fuzzy match "${rawHeader}" -> "${bestCanonical}" (${Math.round(bestScore * 100)}% confidence); requires confirmation.`
          : `High-confidence match "${rawHeader}" -> "${bestCanonical}" (${Math.round(bestScore * 100)}% confidence).`,
      });
    } else {
      mappings.push({
        sourceHeader: rawHeader,
        normalizedHeader: cleanHeader,
        mappedCanonicalField: null,
        confidence: 0,
        matchMethod: 'unmapped',
        requiresUserConfirmation: false,
        reason: `Extra source column "${rawHeader}" retained in raw lineage.`,
      });
    }
  }

  const missingCanonicalFields = REQUIRED_COLUMNS.filter(
    (req) => !assignedCanonical.has(req)
  );
  const uncertainMappings = mappings.filter((m) => m.requiresUserConfirmation);
  const extraSourceColumns = mappings
    .filter((m) => m.mappedCanonicalField === null)
    .map((m) => m.sourceHeader);

  return {
    mappings,
    missingCanonicalFields,
    uncertainMappings,
    extraSourceColumns,
    hasAllRequiredColumns: missingCanonicalFields.length === 0,
  };
}

/**
 * STAGE 5: Probabilistic Entity Resolution across clean + duplicate records.
 */
export function resolveEntitiesAndDuplicates(
  cleanRows: NormalizedOrder[],
  exactDuplicateClusters: EntityResolutionCluster[],
  conflictDuplicateClusters: EntityResolutionCluster[]
): EntityResolutionCluster[] {
  const clusters: EntityResolutionCluster[] = [
    ...exactDuplicateClusters,
    ...conflictDuplicateClusters,
  ];

  // Detect probable transaction duplicates: distinct order_id, but identical customerId/phone + orderDate + orderValue + pincode
  const signatureGroups = new Map<string, NormalizedOrder[]>();
  for (let i = 0; i < cleanRows.length; i++) {
    const o = cleanRows[i];
    const identityKey = o.customerId || o.phone;
    if (!identityKey) continue;
    const sig = `${identityKey}|${o.orderDate}|${o.orderValue}|${o.pincode}|${o.paymentMode}`;
    const list = signatureGroups.get(sig);
    if (list) {
      list.push(o);
    } else {
      signatureGroups.set(sig, [o]);
    }
  }

  let probIdx = 1;
  for (const [, group] of signatureGroups.entries()) {
    if (group.length > 1) {
      clusters.push({
        clusterId: `DUP-PROB-${String(probIdx++).padStart(3, '0')}`,
        kind: 'probable_transaction_duplicate',
        primaryOrderId: group[0].orderId,
        relatedOrderIds: group.slice(1).map((x) => x.orderId),
        rowNumbers: [],
        confidence: 0.84,
        policy: 'manual_review',
        differingFields: ['order_id'],
        matchReason: `${group.length} distinct order IDs share identical buyer (${group[0].customerId || group[0].phone}), date (${group[0].orderDate}), value (${group[0].orderValue}), and pincode (${group[0].pincode}). Retained as separate orders pending manual review.`,
      });
    }
  }

  // Detect linked customer households / shared phone or canonical address across distinct customerIds
  const phoneToCustomers = new Map<string, { custIds: Set<string>; orderIds: string[]; badCount: number }>();
  const addrToCustomers = new Map<string, { custIds: Set<string>; orderIds: string[]; badCount: number }>();

  for (let i = 0; i < cleanRows.length; i++) {
    const o = cleanRows[i];
    if (!o.customerId) continue;
    const isBad = o.returnFlag || o.refundFlag || o.orderStatus === 'RTO';

    if (o.phone && o.phone.length >= 10) {
      let entry = phoneToCustomers.get(o.phone);
      if (!entry) {
        entry = { custIds: new Set(), orderIds: [], badCount: 0 };
        phoneToCustomers.set(o.phone, entry);
      }
      entry.custIds.add(o.customerId);
      if (entry.orderIds.length < 6) entry.orderIds.push(o.orderId);
      if (isBad) entry.badCount += 1;
    }

    const canonAddr = normalizeCanonicalAddress(o.address);
    if (canonAddr && canonAddr.length >= 8) {
      let entry = addrToCustomers.get(canonAddr);
      if (!entry) {
        entry = { custIds: new Set(), orderIds: [], badCount: 0 };
        addrToCustomers.set(canonAddr, entry);
      }
      entry.custIds.add(o.customerId);
      if (entry.orderIds.length < 6) entry.orderIds.push(o.orderId);
      if (isBad) entry.badCount += 1;
    }
  }

  let entityIdx = 1;
  for (const [phone, info] of phoneToCustomers.entries()) {
    if (info.custIds.size > 1) {
      const custArr = Array.from(info.custIds);
      const isSuspicious = info.badCount >= 2;
      clusters.push({
        clusterId: `ENT-PHN-${String(entityIdx++).padStart(3, '0')}`,
        kind: isSuspicious ? 'linked_customer_identity' : 'linked_customer_household',
        primaryOrderId: info.orderIds[0] || custArr[0],
        relatedOrderIds: info.orderIds.slice(1),
        rowNumbers: [],
        confidence: isSuspicious ? 0.89 : 0.62,
        policy: isSuspicious ? 'manual_review' : 'retain_separate',
        differingFields: ['customer_id'],
        matchReason: `Phone ${phone} shared across ${custArr.length} customer IDs (${custArr.slice(0, 4).join(', ')}). ${
          isSuspicious
            ? 'Elevated return/RTO activity across linked accounts — flagged for review.'
            : 'Clean delivery history — retained as separate household buyers.'
        }`,
      });
    }
  }

  for (const [addr, info] of addrToCustomers.entries()) {
    if (info.custIds.size > 1) {
      const custArr = Array.from(info.custIds);
      const isSuspicious = info.badCount >= 2;
      clusters.push({
        clusterId: `ENT-ADR-${String(entityIdx++).padStart(3, '0')}`,
        kind: isSuspicious ? 'linked_customer_identity' : 'linked_customer_household',
        primaryOrderId: info.orderIds[0] || custArr[0],
        relatedOrderIds: info.orderIds.slice(1),
        rowNumbers: [],
        confidence: isSuspicious ? 0.86 : 0.58,
        policy: isSuspicious ? 'manual_review' : 'retain_separate',
        differingFields: ['customer_id'],
        matchReason: `Canonical address "${addr}" shared across ${custArr.length} customer IDs (${custArr.slice(0, 4).join(', ')}). Never merged automatically.`,
      });
    }
  }

  return clusters;
}

/**
 * STAGE 6: Multi-detector Anomaly Detection (IQR, Robust Z-score via MAD, Isolation Score, Shifted Columns, Status Contradictions).
 */
export function detectDatasetAnomalies(
  cleanRows: NormalizedOrder[],
  shiftedAnomalies: DetectedAnomalyRecord[]
): DetectedAnomalyRecord[] {
  const anomalies: DetectedAnomalyRecord[] = [...shiftedAnomalies];
  if (cleanRows.length === 0) return anomalies;

  // Compute Median, IQR, and MAD (Median Absolute Deviation) for orderValue
  const values = cleanRows
    .map((o) => o.orderValue)
    .filter((v) => v <= 10_000_000)
    .sort((a, b) => a - b);
  if (values.length === 0) values.push(0);
  const pct = (arr: number[], p: number) => {
    const idx = (arr.length - 1) * p;
    const lo = Math.floor(idx);
    const hi = Math.ceil(idx);
    if (lo === hi) return arr[lo];
    return arr[lo] + (arr[hi] - arr[lo]) * (idx - lo);
  };

  const q25 = pct(values, 0.25);
  const median = pct(values, 0.5);
  const q75 = pct(values, 0.75);
  const iqr = Math.max(1, q75 - q25);
  const absDevs = values.map((v) => Math.abs(v - median)).sort((a, b) => a - b);
  const mad = Math.max(1, pct(absDevs, 0.5));

  const extremeIqrFence = q75 + 3.0 * iqr;

  for (let i = 0; i < cleanRows.length; i++) {
    const o = cleanRows[i];
    const robustZ = roundMoney(Math.abs(o.orderValue - median) / (1.4826 * mad));

    // 1. High-value statistical outlier vs data cap
    if (o.highValueFlag || o.orderValue > 10_000_000) {
      anomalies.push({
        rowNumber: i + 2,
        orderId: o.orderId,
        field: 'order_value',
        rawValue: String(o.orderValue),
        classification: 'business_exception',
        detector: 'business_rule',
        score: 70,
        reason: `Order value ${o.orderValue.toLocaleString()} is above ₹1 crore. Flagged and included in GMV at the original amount.`,
      });
    } else if (o.orderValue === 0) {
      anomalies.push({
        rowNumber: i + 2,
        orderId: o.orderId,
        field: 'order_value',
        rawValue: '0',
        classification: 'business_exception',
        detector: 'business_rule',
        score: 45,
        reason: 'Zero-value promotional or replacement order retained as a valid business exception.',
      });
    } else if (cleanRows.length >= 10 && o.orderValue > extremeIqrFence && robustZ >= 4.5) {
      // Deterministic isolation-style multivariate risk check (high value + COD + RTO/Refund)
      const isRiskyOutcome = o.paymentMode === 'COD' && (o.orderStatus === 'RTO' || o.refundFlag);
      anomalies.push({
        rowNumber: i + 2,
        orderId: o.orderId,
        field: 'order_value',
        rawValue: String(o.orderValue),
        classification: isRiskyOutcome ? 'fraud_indicator' : 'statistical_outlier',
        detector: robustZ >= 6 ? 'robust_zscore' : 'iqr',
        score: Math.min(98, Math.round(50 + robustZ * 5)),
        reason: isRiskyOutcome
          ? `High-value COD order (${o.orderValue.toLocaleString()}, Robust Z=${robustZ}) with RTO/Refund outcome.`
          : `Statistical high-value outlier (${o.orderValue.toLocaleString()}, Robust Z=${robustZ} > Q3+3*IQR); valid order kept in GMV.`,
      });
    }

    // 2. Out-of-range dates
    if (o.outOfRangeDate) {
      anomalies.push({
        rowNumber: i + 2,
        orderId: o.orderId,
        field: 'order_date',
        rawValue: o.orderDate,
        classification: 'data_error',
        detector: 'date_range',
        score: 80,
        reason: `Date "${o.orderDate}" is outside expected operating window (pre-2000 or future date).`,
      });
    }

    // 3. Status consistency checks
    if (o.orderStatus === 'Cancelled' && (o.returnFlag || o.refundFlag)) {
      anomalies.push({
        rowNumber: i + 2,
        orderId: o.orderId,
        field: 'order_status',
        rawValue: `${o.orderStatus} (return=${o.returnFlag}, refund=${o.refundFlag})`,
        classification: 'business_exception',
        detector: 'status_consistency',
        score: 60,
        reason: `Order marked Cancelled while return_flag=${o.returnFlag} or refund_flag=${o.refundFlag}; categorized as Cancelled in financial totals.`,
      });
    } else if (o.orderStatus === 'Delivered' && o.returnFlag && !o.refundFlag) {
      anomalies.push({
        rowNumber: i + 2,
        orderId: o.orderId,
        field: 'refund_flag',
        rawValue: 'return=true, refund=false',
        classification: 'business_exception',
        detector: 'status_consistency',
        score: 40,
        reason: 'Return recorded without refund_flag=true (pending refund inspection or exchange).',
      });
    }
  }

  return anomalies;
}

/**
 * STAGE 9: Transparent 6-Dimension Data Quality Scorecard.
 */
export function computeDataQualityScorecard(params: {
  rowsRead: number;
  rowsAccepted: number;
  rowsQuarantined: number;
  duplicatesRemoved: number;
  conflictingDuplicates: number;
    missingCustomerIdCount: number;
  missingPincodeCount: number;
  missingPhoneCount?: number;
  missingAddressCount?: number;
  invalidPincodeCount: number;
  repairedValueCount: number;
  outOfRangeDateCount: number;
  shiftedRowCount: number;
  statusContradictionCount: number;
}): DataQualityScorecard {
  const total = Math.max(1, params.rowsRead);
  const deductions: QualityDeduction[] = [];

  // 1. Completeness (0..100)
  const missingPhone = params.missingPhoneCount ?? 0;
  const missingAddress = params.missingAddressCount ?? 0;
  const missingCellsRatio =
    (params.missingCustomerIdCount +
      params.missingPincodeCount +
      missingPhone +
      missingAddress) /
    (total * 4);
  const completeness = Math.max(0, roundMoney(100 - missingCellsRatio * 100));
  if (completeness < 100) {
    deductions.push({
      dimension: 'completeness',
      pointsDeducted: roundMoney(100 - completeness),
      reason: `${params.missingCustomerIdCount} missing customer_id, ${params.missingPincodeCount} missing pincode, ${missingPhone} missing phone, and ${missingAddress} missing address values.`,
    });
  }

  // 2. Validity (0..100)
  const invalidRatio =
    (params.rowsQuarantined +
      params.invalidPincodeCount +
      params.repairedValueCount * 0.25) /
    total;
  const validity = Math.max(0, roundMoney(100 - Math.min(100, invalidRatio * 100)));
  if (validity < 100) {
    deductions.push({
      dimension: 'validity',
      pointsDeducted: roundMoney(100 - validity),
      reason: `${params.rowsQuarantined} quarantined rows, ${params.invalidPincodeCount} non-6-digit pincodes, and ${params.repairedValueCount} formatted currency strings repaired.`,
    });
  }

  // 3. Consistency (0..100)
  const consistencyPenalty =
    ((params.conflictingDuplicates * 3 + params.statusContradictionCount) / total) * 100;
  const consistency = Math.max(0, roundMoney(100 - Math.min(100, consistencyPenalty)));
  if (consistency < 100) {
    deductions.push({
      dimension: 'consistency',
      pointsDeducted: roundMoney(100 - consistency),
      reason: `${params.conflictingDuplicates} conflicting duplicate order IDs and ${params.statusContradictionCount} status/flag contradictions.`,
    });
  }

  // 4. Uniqueness (0..100)
  const duplicateRatio = params.duplicatesRemoved / total;
  const uniqueness = Math.max(0, roundMoney(100 - Math.min(100, duplicateRatio * 100)));
  if (uniqueness < 100) {
    deductions.push({
      dimension: 'uniqueness',
      pointsDeducted: roundMoney(100 - uniqueness),
      reason: `${params.duplicatesRemoved} duplicate order_id records detected.`,
    });
  }

  // 5. Statistical Accuracy Proxy (0..100)
  const proxyPenalty =
    ((params.outOfRangeDateCount * 2 + params.shiftedRowCount * 4) / total) * 100;
  const accuracyProxy = Math.max(0, roundMoney(100 - Math.min(100, proxyPenalty)));
  if (accuracyProxy < 100) {
    deductions.push({
      dimension: 'accuracyProxy',
      pointsDeducted: roundMoney(100 - accuracyProxy),
      reason: `${params.outOfRangeDateCount} out-of-range dates and ${params.shiftedRowCount} shifted-column records.`,
    });
  }

  // 6. Referential Integrity (0..100)
  const refPenalty =
    ((params.missingCustomerIdCount + params.invalidPincodeCount) / (total * 2)) * 100;
  const referentialIntegrity = Math.max(0, roundMoney(100 - Math.min(100, refPenalty)));
  if (referentialIntegrity < 100) {
    deductions.push({
      dimension: 'referentialIntegrity',
      pointsDeducted: roundMoney(100 - referentialIntegrity),
      reason: `Orders lacking linkable customer_id (${params.missingCustomerIdCount}) or valid 6-digit pincode (${params.invalidPincodeCount}).`,
    });
  }

  const overallScore = roundMoney(
    completeness * 0.2 +
      validity * 0.25 +
      consistency * 0.15 +
      uniqueness * 0.15 +
      accuracyProxy * 0.15 +
      referentialIntegrity * 0.1
  );

  const grade: 'A' | 'B' | 'C' | 'D' | 'F' =
    overallScore >= 92
      ? 'A'
      : overallScore >= 82
      ? 'B'
      : overallScore >= 70
      ? 'C'
      : overallScore >= 55
      ? 'D'
      : 'F';

  return {
    overallScore,
    grade,
    completeness,
    validity,
    consistency,
    uniqueness,
    accuracyProxy,
    referentialIntegrity,
    deductions,
    proxyDisclaimer:
      'Statistical data quality score measures schema conformance, completeness, uniqueness, and internal consistency proxies — not verified physical ground-truth accuracy.',
  };
}

/**
 * STAGE 10: Data Drift Detection using Population Stability Index (PSI) and distribution shifts.
 */
export function computeDataDriftReport(
  currentOrders: NormalizedOrder[],
  currentHeaders: string[],
  baselineOrders?: NormalizedOrder[],
  baselineHeaders?: string[]
): DataDriftReport {
  if (!baselineOrders || baselineOrders.length === 0) {
    return {
      hasBaseline: false,
      addedColumns: [],
      removedColumns: [],
      orderValuePsi: 0,
      returnRateDeltaPct: 0,
      rtoRateDeltaPct: 0,
      missingValueDeltaPct: 0,
      driftSeverity: 'none',
      driftAlerts: ['Initial baseline dataset established for drift monitoring.'],
    };
  }

  const currSet = new Set(currentHeaders.map(normalizeColumnKey));
  const baseSet = new Set((baselineHeaders || REQUIRED_COLUMNS).map(normalizeColumnKey));

  const addedColumns = Array.from(currSet).filter((c) => !baseSet.has(c));
  const removedColumns = Array.from(baseSet).filter((c) => !currSet.has(c));

  // Compute PSI over 4 order_value brackets: <1000, 1000-1999, 2000-3499, >=3500
  const bucketProportions = (orders: NormalizedOrder[]) => {
    const counts = [0, 0, 0, 0];
    const n = Math.max(1, orders.length);
    for (let i = 0; i < orders.length; i++) {
      const v = orders[i].orderValue;
      if (v < 1000) counts[0] += 1;
      else if (v < 2000) counts[1] += 1;
      else if (v < 3500) counts[2] += 1;
      else counts[3] += 1;
    }
    return counts.map((c) => Math.max(0.0001, c / n));
  };

  const pCurr = bucketProportions(currentOrders);
  const pBase = bucketProportions(baselineOrders);
  let psi = 0;
  for (let b = 0; b < 4; b++) {
    psi += (pCurr[b] - pBase[b]) * Math.log(pCurr[b] / pBase[b]);
  }
  const orderValuePsi = roundMoney(Math.max(0, psi));

  const rateStats = (orders: NormalizedOrder[]) => {
    const n = Math.max(1, orders.length);
    let ret = 0;
    let rto = 0;
    let missing = 0;
    for (let i = 0; i < orders.length; i++) {
      const o = orders[i];
      if (o.returnFlag) ret += 1;
      if (o.orderStatus === 'RTO') rto += 1;
      if (!o.customerId || !o.pincode) missing += 1;
    }
    return {
      retPct: (ret / n) * 100,
      rtoPct: (rto / n) * 100,
      missingPct: (missing / n) * 100,
    };
  };

  const currStats = rateStats(currentOrders);
  const baseStats = rateStats(baselineOrders);

  const returnRateDeltaPct = roundMoney(currStats.retPct - baseStats.retPct);
  const rtoRateDeltaPct = roundMoney(currStats.rtoPct - baseStats.rtoPct);
  const missingValueDeltaPct = roundMoney(currStats.missingPct - baseStats.missingPct);

  const driftAlerts: string[] = [];
  if (addedColumns.length > 0) {
    driftAlerts.push(`New columns detected: ${addedColumns.join(', ')}`);
  }
  if (removedColumns.length > 0) {
    driftAlerts.push(`Removed columns compared to previous import: ${removedColumns.join(', ')}`);
  }
  if (orderValuePsi >= 0.25) {
    driftAlerts.push(
      `Significant order-value distribution shift detected (PSI = ${orderValuePsi} >= 0.25).`
    );
  } else if (orderValuePsi >= 0.1) {
    driftAlerts.push(
      `Moderate order-value distribution shift detected (PSI = ${orderValuePsi}).`
    );
  }
  if (Math.abs(returnRateDeltaPct) >= 5) {
    driftAlerts.push(
      `Return rate shifted by ${returnRateDeltaPct > 0 ? '+' : ''}${returnRateDeltaPct}% vs baseline.`
    );
  }
  if (Math.abs(rtoRateDeltaPct) >= 5) {
    driftAlerts.push(
      `RTO rate shifted by ${rtoRateDeltaPct > 0 ? '+' : ''}${rtoRateDeltaPct}% vs baseline.`
    );
  }
  if (missingValueDeltaPct >= 5) {
    driftAlerts.push(
      `Missing customer/pincode rate increased by +${missingValueDeltaPct}% vs baseline.`
    );
  }

  let driftSeverity: 'none' | 'low' | 'moderate' | 'high' = 'none';
  if (
    orderValuePsi >= 0.25 ||
    Math.abs(returnRateDeltaPct) >= 10 ||
    Math.abs(rtoRateDeltaPct) >= 10 ||
    removedColumns.length > 0
  ) {
    driftSeverity = 'high';
  } else if (
    orderValuePsi >= 0.1 ||
    Math.abs(returnRateDeltaPct) >= 5 ||
    Math.abs(rtoRateDeltaPct) >= 5 ||
    missingValueDeltaPct >= 5
  ) {
    driftSeverity = 'moderate';
  } else if (addedColumns.length > 0 || orderValuePsi >= 0.05) {
    driftSeverity = 'low';
  }

  return {
    hasBaseline: true,
    addedColumns,
    removedColumns,
    orderValuePsi,
    returnRateDeltaPct,
    rtoRateDeltaPct,
    missingValueDeltaPct,
    driftSeverity,
    driftAlerts,
  };
}

/**
 * STAGE 1 & PERFORMANCE: Chunked / Streaming CSV processor with progress tracking and cancellation support
 * for large datasets (10k, 100k, 500k+ rows).
 */
export async function processCsvInChunks(
  rawCsvText: string,
  options: {
    chunkSize?: number;
    onProgress?: (processedRows: number) => void;
    signal?: AbortSignal;
  } = {}
): Promise<{
  rows: Record<string, unknown>[];
  fields: string[];
  delimiter: string;
}> {
  const chunkSize = options.chunkSize ?? 10000;
  const rows: Record<string, unknown>[] = [];
  let fields: string[] = [];
  let delimiter = ',';

  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(new Error('CSV import cancelled by user.'));
      return;
    }

    const parsed = Papa.parse<Record<string, unknown>>(rawCsvText.trim(), {
      header: true,
      skipEmptyLines: true,
      delimitersToGuess: [',', ';', '\t', '|'],
    });

    fields = parsed.meta.fields || [];
    delimiter = parsed.meta.delimiter || ',';
    const allRows = parsed.data;

    let idx = 0;
    const step = () => {
      if (options.signal?.aborted) {
        reject(new Error('CSV import cancelled by user.'));
        return;
      }
      const end = Math.min(idx + chunkSize, allRows.length);
      for (let i = idx; i < end; i++) {
        rows.push(allRows[i]);
      }
      idx = end;
      if (options.onProgress) {
        options.onProgress(idx);
      }
      if (idx < allRows.length) {
        setTimeout(step, 0);
      } else {
        resolve({ rows, fields, delimiter });
      }
    };

    step();
  });
}
