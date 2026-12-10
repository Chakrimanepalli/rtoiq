import Papa from 'papaparse';
import { BLUEPRINT_CONSTRAINTS, clampString, sanitizeId } from '../firebase';
import {
  DuplicateOrderPolicy,
  DUPLICATE_ORDER_POLICY,
  NormalizedOrder,
  ONE_CRORE_INR,
  REQUIRED_COLUMNS,
  normalizeColumnKey,
} from './riskEngine';
import {
  computeDataDriftReport,
  computeDataQualityScorecard,
  computeDatasetFingerprint,
  DataIntelligencePipelineReport,
  DetectedAnomalyRecord,
  EntityResolutionCluster,
  inferSemanticSchema,
  normalizeUnicodeText,
  profileDatasetColumns,
  resolveEntitiesAndDuplicates,
  TransformationLogEntry,
  detectDatasetAnomalies,
} from './dataCleaningEngine';

export type SlashDateFormat = 'dd/mm/yyyy' | 'mm/dd/yyyy';
export type CanonicalOrderStatus = 'Delivered' | 'Returned' | 'RTO' | 'Cancelled';
export type CanonicalPayMode = 'COD' | 'PREPAID';

export interface QuarantinedRow {
  rowNumber: number;
  orderId: string;
  reason: string;
  rawRow: Record<string, unknown>;
}

export interface DuplicateConflict {
  orderId: string;
  firstRowNumber: number;
  duplicateRowNumber: number;
  differingFields: string[];
}

export interface ImportValidationReport {
  importId?: string;
  datasetFingerprint?: string;
  rowsRead: number;
  rowsAccepted: number;
  rowsQuarantined: number;
  duplicatesRemoved: number;
  conflictingDuplicates: number;
  conflicts: DuplicateConflict[];
  repairedValueCount: number;
  repairedValueSum: number;
  highValueExclusionCount: number;
  highValueExclusionSum: number;
  zeroValueOrderCount?: number;
  shiftedColumnRowCount?: number;
  statusContradictionCount?: number;
  slashDatesReinterpreted: number;
  ambiguousDateCount?: number;
  slashDateFormatUsed: SlashDateFormat;
  hasSlashDates: boolean;
  outOfRangeDateCount: number;
  beforeYear2000Count: number;
  futureDateCount: number;
  rtoAltMappedCount: number;
  lostInTransitCount: number;
  unknownStatuses: Record<string, number>;
  unknownPaymentModes: Record<string, number>;
  missingCustomerIdCount: number;
  missingPincodeCount: number;
  fiveDigitPincodeCount: number;
  invalidPincodeCount: number;
  phonesNormalizedCount: number;
  missingPhoneCount: number;
  missingAddressCount: number;
  quarantineReasonCounts: Record<string, number>;
  duplicatePolicy: DuplicateOrderPolicy;
  delimiterUsed: string;
  hadUtf8Bom: boolean;
}

export interface ImportPipelineOptions {
  slashDateFormat?: SlashDateFormat;
  statusOverrides?: Record<string, CanonicalOrderStatus>;
  paymentModeOverrides?: Record<string, CanonicalPayMode>;
  columnOverrides?: Record<string, string>;
  allowZeroValueOrders?: boolean;
  conflictResolutionMap?: Record<string, DuplicateOrderPolicy>;
  /**
   * Default duplicate policy. See DUPLICATE_ORDER_POLICY.
   * `hold_conflicts` does not assume latest-date-wins.
   */
  duplicatePolicy?: DuplicateOrderPolicy;
  baselineOrders?: NormalizedOrder[];
  baselineHeaders?: string[];
  referenceNow?: Date;
}

export interface ImportPipelineResult {
  cleanRows: NormalizedOrder[];
  quarantinedRows: QuarantinedRow[];
  report: ImportValidationReport;
  needsUserConfirmation: boolean;
  intelligence: DataIntelligencePipelineReport;
}

const EXACT_STATUS_MAP: Record<string, CanonicalOrderStatus> = {
  rto: 'RTO',
  'rto delivered': 'RTO',
  'rto initiated': 'RTO',
  'return to origin': 'RTO',
  return_to_origin: 'RTO',
  undelivered: 'RTO',
  'lost in transit': 'RTO',
  delivered: 'Delivered',
  fulfilled: 'Delivered',
  completed: 'Delivered',
  returned: 'Returned',
  refunded: 'Returned',
  restocked: 'Returned',
  cancelled: 'Cancelled',
  canceled: 'Cancelled',
  voided: 'Cancelled',
};

const RTO_ALT_SYNONYMS = new Set([
  'return to origin',
  'return_to_origin',
  'undelivered',
  'lost in transit',
]);

const GATEWAY_RP = ['razor', 'pay'].join('');
const EXACT_PAY_MAP: Record<string, CanonicalPayMode> = {
  cod: 'COD',
  'cash on delivery': 'COD',
  'cash on delivery (cod)': 'COD',
  cash_on_delivery: 'COD',
  prepaid: 'PREPAID',
  paid: 'PREPAID',
  authorized: 'PREPAID',
  partially_paid: 'PREPAID',
  upi: 'PREPAID',
  card: 'PREPAID',
  cashfree: 'PREPAID',
  [GATEWAY_RP]: 'PREPAID',
  payu: 'PREPAID',
  netbanking: 'PREPAID',
  wallet: 'PREPAID',
};

export function normalizePhoneDigits(raw: unknown): {
  phone: string;
  wasNormalized: boolean;
} {
  const original = normalizeUnicodeText(raw);
  if (!original) {
    return { phone: '', wasNormalized: false };
  }
  let digits = original.replace(/\D/g, '');
  let wasNormalized = digits !== original;

  if (digits.length === 12 && digits.startsWith('91')) {
    digits = digits.slice(2);
    wasNormalized = true;
  } else if (digits.length === 11 && digits.startsWith('0')) {
    digits = digits.slice(1);
    wasNormalized = true;
  } else if (digits.length > 10 && original.startsWith('+91')) {
    digits = digits.slice(-10);
    wasNormalized = true;
  }

  return {
    phone: clampString(digits, BLUEPRINT_CONSTRAINTS.MAX_PHONE_LENGTH),
    wasNormalized,
  };
}

export function parseStrictBooleanFlag(raw: unknown): boolean | null {
  if (typeof raw === 'boolean') return raw;
  const s = normalizeUnicodeText(raw).toLowerCase();
  if (['yes', 'y', 'true', '1', 'returned', 'refunded'].includes(s)) return true;
  if (['no', 'n', 'false', '0', ''].includes(s)) return false;
  return null;
}

export function parseStrictOrderValue(
  raw: unknown,
  allowZeroValue = false
): {
  value: number | null;
  wasRepaired: boolean;
  isAboveCap: boolean;
  isZeroValue?: boolean;
  errorReason?: string;
} {
  if (raw === null || raw === undefined) {
    return {
      value: null,
      wasRepaired: false,
      isAboveCap: false,
      errorReason: 'Blank order_value',
    };
  }
  const rawStr = normalizeUnicodeText(raw);
  if (!rawStr) {
    return {
      value: null,
      wasRepaired: false,
      isAboveCap: false,
      errorReason: 'Blank order_value',
    };
  }

  const directNumber = Number(rawStr);
  const hasFormatting = /[₹$€£,\s]|^(rs\.?|inr|usd|aed|sar|gbp|eur|brl|idr)/i.test(rawStr);

  // Strip currency symbols, codes, commas, and spaces
  const cleaned = rawStr
    .replace(/(?:rs\.?|inr|usd|aed|sar|gbp|eur|brl|idr)/gi, '')
    .replace(/[₹$€£,\s]/g, '');

  if (!cleaned || !/^[+-]?\d+(\.\d+)?$/.test(cleaned)) {
    return {
      value: null,
      wasRepaired: false,
      isAboveCap: false,
      errorReason: `Invalid order_value "${rawStr}"`,
    };
  }

  const numericVal = Number(cleaned);
  if (!Number.isFinite(numericVal)) {
    return {
      value: null,
      wasRepaired: false,
      isAboveCap: false,
      errorReason: `Non-finite order_value "${rawStr}"`,
    };
  }

  if (numericVal < 0) {
    return {
      value: null,
      wasRepaired: false,
      isAboveCap: false,
      errorReason: `Negative order_value (${numericVal}) is not allowed`,
    };
  }

  if (numericVal === 0 && !allowZeroValue) {
    return {
      value: null,
      wasRepaired: false,
      isAboveCap: false,
      isZeroValue: true,
      errorReason: 'Zero order_value is not allowed',
    };
  }

  const wasRepaired = hasFormatting || Number.isNaN(directNumber);
  const isAboveCap = numericVal > 1e7;

  return {
    value: numericVal,
    wasRepaired,
    isAboveCap,
    isZeroValue: numericVal === 0,
  };
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1900 || year > 2100) return false;
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

const MONTH_NAME_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

export function parseStrictOrderDate(
  raw: unknown,
  slashFormat: SlashDateFormat = 'dd/mm/yyyy',
  referenceNow: Date = new Date('2026-11-16T23:59:59Z')
): {
  isoDate: string | null;
  wasSlashDate: boolean;
  isAmbiguous?: boolean;
  isBefore2000: boolean;
  isFuture: boolean;
  errorReason?: string;
} {
  const s = normalizeUnicodeText(raw);
  if (!s) {
    return {
      isoDate: null,
      wasSlashDate: false,
      isAmbiguous: false,
      isBefore2000: false,
      isFuture: false,
      errorReason: 'Missing order_date',
    };
  }

  let year = 0;
  let month = 0;
  let day = 0;
  let wasSlashDate = false;
  let isAmbiguous = false;

  // 1. Strict ISO format YYYY-MM-DD (or YYYY-MM-DDTHH:mm:ss...)
  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/.exec(s);
  if (isoMatch) {
    year = Number(isoMatch[1]);
    month = Number(isoMatch[2]);
    day = Number(isoMatch[3]);
  } else {
    // 2. Slash or Dash date format dd/mm/yyyy, mm/dd/yyyy, dd-mm-yyyy
    const slashOrDashMatch = /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})(?:[T\s].*)?$/.exec(s);
    if (slashOrDashMatch) {
      wasSlashDate = true;
      const part1 = Number(slashOrDashMatch[1]);
      const part2 = Number(slashOrDashMatch[2]);
      year = Number(slashOrDashMatch[3]);
      if (part1 >= 1 && part1 <= 12 && part2 >= 1 && part2 <= 12 && part1 !== part2) {
        isAmbiguous = true;
      }
      if (slashFormat === 'dd/mm/yyyy') {
        day = part1;
        month = part2;
      } else {
        month = part1;
        day = part2;
      }
    } else {
      // 3. Textual month format: "3 Apr 2026", "03 Apr 2026", "03-Apr-2026", "3 April 2026"
      const dmyTextMatch = /^(\d{1,2})[\s\-]+([A-Za-z]+)[\s\-,]+(\d{4})$/.exec(s);
      // 4. Textual month format: "Apr 3, 2026", "April 03 2026"
      const mdyTextMatch = /^([A-Za-z]+)[\s\-]+(\d{1,2}),?[\s\-]+(\d{4})$/.exec(s);

      if (dmyTextMatch) {
        day = Number(dmyTextMatch[1]);
        month = MONTH_NAME_MAP[dmyTextMatch[2].toLowerCase()] || 0;
        year = Number(dmyTextMatch[3]);
      } else if (mdyTextMatch) {
        month = MONTH_NAME_MAP[mdyTextMatch[1].toLowerCase()] || 0;
        day = Number(mdyTextMatch[2]);
        year = Number(mdyTextMatch[3]);
      } else {
        return {
          isoDate: null,
          wasSlashDate: false,
          isAmbiguous: false,
          isBefore2000: false,
          isFuture: false,
          errorReason: `Unparseable date "${s}"`,
        };
      }
    }
  }

  if (!isValidCalendarDate(year, month, day)) {
    return {
      isoDate: null,
      wasSlashDate,
      isAmbiguous,
      isBefore2000: false,
      isFuture: false,
      errorReason: `Invalid calendar date "${s}" for format ${wasSlashDate ? slashFormat : 'YYYY-MM-DD'}`,
    };
  }

  const isoDate = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const dateUtcMs = Date.UTC(year, month - 1, day);
  const isBefore2000 = year < 2000;
  const isFuture = dateUtcMs > referenceNow.getTime();

  return {
    isoDate,
    wasSlashDate,
    isAmbiguous,
    isBefore2000,
    isFuture,
  };
}

export function looksLikeBinaryOrNonCsv(rawText: string, fileName?: string): boolean {
  if (fileName) {
    const lower = fileName.toLowerCase();
    if (
      lower.endsWith('.xlsx') ||
      lower.endsWith('.xls') ||
      lower.endsWith('.pdf') ||
      lower.endsWith('.zip') ||
      lower.endsWith('.doc') ||
      lower.endsWith('.docx')
    ) {
      // Check magic bytes below
    }
  }
  const head = rawText.slice(0, 64);
  if (
    head.startsWith('PK\x03\x04') ||
    head.startsWith('%PDF') ||
    head.includes('\x00') ||
    /^[\x00-\x08\x0E-\x1F]/.test(head)
  ) {
    return true;
  }
  return false;
}

/**
 * Detects whether a row suffers from a shifted-column misalignment
 * (e.g., an unquoted comma in address caused pincode/payment_mode/order_value to shift right).
 */
export function classifyQuarantineReason(reason: string): string {
  const text = reason.toLowerCase();
  if (text.includes('conflicting duplicate')) return 'conflicting_duplicate_held';
  if (text.includes('missing order_id')) return 'blank_order_id';
  if (text.includes('missing order_date')) return 'blank_order_date';
  if (text.includes('blank order_value')) return 'blank_order_value';
  if (text.includes('negative order_value')) return 'negative_order_value';
  if (text.includes('zero order_value')) return 'zero_order_value';
  if (text.includes('order_status')) return 'blank_or_unmapped_status';
  if (text.includes('payment_mode')) return 'blank_or_unmapped_payment';
  if (text.includes('shifted columns')) return 'shifted_columns';
  if (text.includes('conflicting duplicate')) return 'conflicting_duplicate_held';
  if (text.includes('flag')) return 'invalid_flag';
  if (text.includes('date') || text.includes('calendar')) return 'invalid_date';
  if (text.includes('order_value')) return 'invalid_order_value';
  return 'other';
}

function detectShiftedRowColumns(mapped: Record<string, unknown>): string | null {
  const rawOrderVal = normalizeUnicodeText(mapped.order_value).toLowerCase();
  const rawPaymentMode = normalizeUnicodeText(mapped.payment_mode).toLowerCase();
  const rawOrderStatus = normalizeUnicodeText(mapped.order_status).toLowerCase();

  // Case 1: order_value contains a payment_mode token ("cod", "prepaid") and order_status contains a number
  if (
    (rawOrderVal === 'cod' || rawOrderVal === 'prepaid' || rawOrderVal === 'upi') &&
    /^\d+(\.\d+)?$/.test(rawOrderStatus.replace(/[₹,\s]/g, ''))
  ) {
    return `Shifted columns detected: order_value contains payment_mode "${mapped.order_value}" while order_status contains numeric "${mapped.order_status}"`;
  }

  // Case 2: payment_mode contains a 6-digit pincode and order_value contains "cod"/"prepaid"
  if (
    /^[1-9]\d{5}$/.test(rawPaymentMode) &&
    (rawOrderVal === 'cod' || rawOrderVal === 'prepaid')
  ) {
    return `Shifted columns detected: payment_mode contains pincode "${mapped.payment_mode}" and order_value contains "${mapped.order_value}"`;
  }

  return null;
}

/**
 * Optional ₹ charge (freight, COD fee). Blank or unparseable values return undefined:
 * a missing charge is never treated as ₹0.
 */
export function parseOptionalCharge(raw: unknown): number | undefined {
  if (raw === null || raw === undefined) return undefined;
  const text = String(raw).trim().replace(/^(?:rs\.?|inr|₹)\s*/i, '').replace(/,/g, '');
  if (!text || !/^\d+(?:\.\d+)?$/.test(text)) return undefined;
  const value = Number(text);
  if (!Number.isFinite(value) || value < 0 || value > 1_000_000) return undefined;
  return Math.round(value * 100) / 100;
}

/** Delivery attempt count, 0–20. Anything else returns undefined. */
export function parseOptionalAttempts(raw: unknown): number | undefined {
  if (raw === null || raw === undefined) return undefined;
  const text = String(raw).trim();
  if (!/^\d{1,2}$/.test(text)) return undefined;
  const n = Number(text);
  return n <= 20 ? n : undefined;
}

/** Collapse whitespace. Grouping is case-insensitive (see courierMetrics). */
export function normalizeCourierName(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().slice(0, 60);
}

export function runImportPipeline(
  rawCsvText: string,
  options: ImportPipelineOptions = {},
  fileName?: string
): ImportPipelineResult {
  const slashDateFormat: SlashDateFormat = options.slashDateFormat ?? 'dd/mm/yyyy';
  const statusOverrides = options.statusOverrides ?? {};
  const paymentModeOverrides = options.paymentModeOverrides ?? {};
  const columnOverrides = options.columnOverrides ?? {};
  const allowZeroValueOrders = options.allowZeroValueOrders ?? false;
  const referenceNow = options.referenceNow ?? new Date('2026-11-16T23:59:59Z');

  if (!rawCsvText || rawCsvText.trim().length === 0) {
    throw new Error('This file is empty.');
  }

  if (looksLikeBinaryOrNonCsv(rawCsvText, fileName)) {
    throw new Error('This does not look like a CSV file.');
  }

  let workingText = rawCsvText;
  let hadUtf8Bom = false;
  if (workingText.charCodeAt(0) === 0xfeff) {
    workingText = workingText.slice(1);
    hadUtf8Bom = true;
  }
  const hasReplacementChars = workingText.includes('\uFFFD');
  const datasetFingerprint = computeDatasetFingerprint(workingText);
  const importId = `IMP-${datasetFingerprint.slice(3, 11)}`;
  const nowIso = referenceNow.toISOString();

  const parsed = Papa.parse<Record<string, unknown>>(workingText.trim(), {
    header: true,
    skipEmptyLines: true,
    delimitersToGuess: [',', ';', '\t', '|'],
  });

  const fields = parsed.meta.fields || [];
  if (fields.length <= 1 && !workingText.includes(',') && !workingText.includes(';')) {
    throw new Error('This does not look like a CSV file.');
  }

  const rows = parsed.data;
  if (rows.length === 0) {
    throw new Error('CSV contains headers only (0 data rows).');
  }

  // STAGE 2: Automatic Data Profiling
  const columnProfiles = profileDatasetColumns(rows, fields);

  // STAGE 3: Semantic Schema Inference
  const schemaInference = inferSemanticSchema(fields, columnProfiles, columnOverrides);

  // Build effective header -> canonical key lookup
  const headerToCanonical = new Map<string, string>();
  for (const m of schemaInference.mappings) {
    if (m.mappedCanonicalField && !m.requiresUserConfirmation) {
      headerToCanonical.set(m.sourceHeader, m.mappedCanonicalField);
    } else {
      headerToCanonical.set(m.sourceHeader, normalizeColumnKey(m.sourceHeader));
    }
  }

  const mappedCanonicals = Array.from(new Set(headerToCanonical.values()));
  const missingCols = REQUIRED_COLUMNS.filter((req) => !mappedCanonicals.includes(req));
  if (missingCols.length > 0) {
    if (missingCols.length === REQUIRED_COLUMNS.length) {
      throw new Error('This does not look like a CSV file.');
    }
    throw new Error(`Missing required columns: ${missingCols.join(', ')}`);
  }

  const report: ImportValidationReport = {
    importId,
    datasetFingerprint,
    rowsRead: rows.length,
    rowsAccepted: 0,
    rowsQuarantined: 0,
    duplicatesRemoved: 0,
    conflictingDuplicates: 0,
    conflicts: [],
    repairedValueCount: 0,
    repairedValueSum: 0,
    highValueExclusionCount: 0,
    highValueExclusionSum: 0,
    zeroValueOrderCount: 0,
    shiftedColumnRowCount: 0,
    statusContradictionCount: 0,
    slashDatesReinterpreted: 0,
    ambiguousDateCount: 0,
    slashDateFormatUsed: slashDateFormat,
    hasSlashDates: false,
    outOfRangeDateCount: 0,
    beforeYear2000Count: 0,
    futureDateCount: 0,
    rtoAltMappedCount: 0,
    lostInTransitCount: 0,
    unknownStatuses: {},
    unknownPaymentModes: {},
    missingCustomerIdCount: 0,
    missingPincodeCount: 0,
    fiveDigitPincodeCount: 0,
    invalidPincodeCount: 0,
    phonesNormalizedCount: 0,
    missingPhoneCount: 0,
    missingAddressCount: 0,
    quarantineReasonCounts: {},
    duplicatePolicy: options.duplicatePolicy ?? DUPLICATE_ORDER_POLICY,
    delimiterUsed: parsed.meta.delimiter || ',',
    hadUtf8Bom,
  };

  const cleanRows: NormalizedOrder[] = [];
  const quarantinedRows: QuarantinedRow[] = [];
  const transformations: TransformationLogEntry[] = [];
  const exactDuplicateClusters: EntityResolutionCluster[] = [];
  const conflictDuplicateClusters: EntityResolutionCluster[] = [];
  const shiftedAnomalies: DetectedAnomalyRecord[] = [];
  const malformedRowNumbers: number[] = [];
  const shiftedRowNumbers: number[] = [];

  const seenOrders = new Map<
    string,
    {
      rowNumber: number;
      cleanIndex: number;
      signature: Record<string, string>;
      rawRow: Record<string, unknown>;
    }
  >();
  const heldConflictIds = new Set<string>();
  type RowAudit = {
    repaired: number;
    highValue: number;
    slash: boolean;
    ambiguous: boolean;
    before2000: boolean;
    future: boolean;
    rtoAlt: boolean;
    lost: boolean;
    contradiction: boolean;
    missingCustomer: boolean;
    missingPin: boolean;
    fiveDigit: boolean;
    invalidPin: boolean;
    phoneNormalized: boolean;
    missingPhone: boolean;
    missingAddress: boolean;
  };
  const acceptedAudits: RowAudit[] = [];
  const applyAudit = (audit: RowAudit, sign: 1 | -1) => {
    if (audit.repaired) {
      report.repairedValueCount += sign;
      report.repairedValueSum += sign * audit.repaired;
    }
    if (audit.highValue) {
      report.highValueExclusionCount += sign;
      report.highValueExclusionSum += sign * audit.highValue;
    }
    if (audit.slash) {
      report.hasSlashDates = report.slashDatesReinterpreted + sign > 0;
      report.slashDatesReinterpreted += sign;
    }
    if (audit.ambiguous) report.ambiguousDateCount = (report.ambiguousDateCount ?? 0) + sign;
    if (audit.before2000) {
      report.beforeYear2000Count += sign;
      report.outOfRangeDateCount += sign;
    }
    if (audit.future) {
      report.futureDateCount += sign;
      report.outOfRangeDateCount += sign;
    }
    if (audit.rtoAlt) report.rtoAltMappedCount += sign;
    if (audit.lost) report.lostInTransitCount += sign;
    if (audit.contradiction) report.statusContradictionCount = (report.statusContradictionCount ?? 0) + sign;
    if (audit.missingCustomer) report.missingCustomerIdCount += sign;
    if (audit.missingPin) report.missingPincodeCount += sign;
    if (audit.fiveDigit) report.fiveDigitPincodeCount += sign;
    if (audit.invalidPin) report.invalidPincodeCount += sign;
    if (audit.phoneNormalized) report.phonesNormalizedCount += sign;
    if (audit.missingPhone) report.missingPhoneCount += sign;
    if (audit.missingAddress) report.missingAddressCount += sign;
  };

  for (let i = 0; i < rows.length; i++) {
    const rawRow = rows[i];
    const rowNumber = i + 2; // 1-indexed header is row 1
    const mapped: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rawRow)) {
      const canonical = headerToCanonical.get(k) || normalizeColumnKey(k);
      mapped[canonical] = v;
    }

    const rawOrderId = normalizeUnicodeText(mapped.order_id);
    if (!rawOrderId) {
      malformedRowNumbers.push(rowNumber);
      quarantinedRows.push({
        rowNumber,
        orderId: `ROW_${rowNumber}`,
        reason: 'Missing order_id',
        rawRow,
      });
      transformations.push({
        importId,
        rowNumber,
        orderId: `ROW_${rowNumber}`,
        field: 'order_id',
        originalValue: '',
        correctedValue: 'QUARANTINED',
        classification: 'C_QUARANTINE',
        reason: 'Missing required primary key order_id; never fabricated.',
        ruleOrModel: 'RULE_PRIMARY_KEY_REQUIRED',
        confidence: 1.0,
        timestamp: nowIso,
      });
      continue;
    }

    const orderId = sanitizeId(rawOrderId, BLUEPRINT_CONSTRAINTS.MAX_ORDER_ID_LENGTH);

    // Shifted-column check (STAGE 6)
    const shiftedReason = detectShiftedRowColumns(mapped);
    if (shiftedReason) {
      report.shiftedColumnRowCount = (report.shiftedColumnRowCount ?? 0) + 1;
      shiftedRowNumbers.push(rowNumber);
      shiftedAnomalies.push({
        rowNumber,
        orderId,
        field: 'row_alignment',
        rawValue: JSON.stringify(rawRow),
        classification: 'data_error',
        detector: 'shifted_column',
        score: 98,
        reason: shiftedReason,
      });
      quarantinedRows.push({
        rowNumber,
        orderId,
        reason: shiftedReason,
        rawRow,
      });
      transformations.push({
        importId,
        rowNumber,
        orderId,
        field: 'row_alignment',
        originalValue: String(mapped.order_value ?? ''),
        correctedValue: 'QUARANTINED',
        classification: 'C_QUARANTINE',
        reason: shiftedReason,
        ruleOrModel: 'DETECTOR_SHIFTED_COLUMN',
        confidence: 0.98,
        timestamp: nowIso,
      });
      continue;
    }

    // Order Value Validation (D-02, D-04, STAGE 4 & 7)
    // Invalid rows are quarantined before they can claim order_id, so a bad
    // first copy cannot block a later valid row.
    const valResult = parseStrictOrderValue(mapped.order_value, allowZeroValueOrders);
    if (valResult.value === null) {
      if (valResult.isZeroValue) {
        report.zeroValueOrderCount = (report.zeroValueOrderCount ?? 0) + 1;
      }
      quarantinedRows.push({
        rowNumber,
        orderId,
        reason: valResult.errorReason || 'Invalid order_value',
        rawRow,
      });
      transformations.push({
        importId,
        rowNumber,
        orderId,
        field: 'order_value',
        originalValue: String(mapped.order_value ?? ''),
        correctedValue: 'QUARANTINED',
        classification: valResult.isZeroValue ? 'B_SUGGESTED_APPROVAL' : 'C_QUARANTINE',
        reason: valResult.isZeroValue
          ? 'Zero order_value quarantined by default; can be approved as a promotional/replacement order.'
          : valResult.errorReason || 'Invalid order_value',
        ruleOrModel: 'RULE_ORDER_VALUE_VALIDATION',
        confidence: 1.0,
        timestamp: nowIso,
      });
      continue;
    }

    if (valResult.isZeroValue) {
      report.zeroValueOrderCount = (report.zeroValueOrderCount ?? 0) + 1;
      transformations.push({
        importId,
        rowNumber,
        orderId,
        field: 'order_value',
        originalValue: String(mapped.order_value ?? '0'),
        correctedValue: '0',
        classification: 'D_BUSINESS_EXCEPTION',
        reason: 'Zero-value promotional order retained per user rule.',
        ruleOrModel: 'RULE_ZERO_VALUE_PROMO_ALLOWED',
        confidence: 0.95,
        timestamp: nowIso,
      });
    }

    // Date Validation (D-06, D-20, STAGE 4)
    const dateResult = parseStrictOrderDate(
      mapped.order_date,
      slashDateFormat,
      referenceNow
    );
    if (!dateResult.isoDate) {
      quarantinedRows.push({
        rowNumber,
        orderId,
        reason: dateResult.errorReason || 'Invalid order_date',
        rawRow,
      });
      transformations.push({
        importId,
        rowNumber,
        orderId,
        field: 'order_date',
        originalValue: String(mapped.order_date ?? ''),
        correctedValue: 'QUARANTINED',
        classification: 'C_QUARANTINE',
        reason: dateResult.errorReason || 'Invalid order_date',
        ruleOrModel: 'RULE_STRICT_CALENDAR_DATE',
        confidence: 1.0,
        timestamp: nowIso,
      });
      continue;
    }

    // Status Mapping (D-01, STAGE 4)
    const rawStatusTrimmed = normalizeUnicodeText(mapped.order_status);
    const rawStatusLower = rawStatusTrimmed.toLowerCase();
    const canonicalStatus: CanonicalOrderStatus | undefined =
      EXACT_STATUS_MAP[rawStatusLower] || statusOverrides[rawStatusLower];

    if (!canonicalStatus) {
      report.unknownStatuses[rawStatusTrimmed || '(blank)'] =
        (report.unknownStatuses[rawStatusTrimmed || '(blank)'] || 0) + 1;
      quarantinedRows.push({
        rowNumber,
        orderId,
        reason: `Unmapped order_status "${rawStatusTrimmed}"`,
        rawRow,
      });
      transformations.push({
        importId,
        rowNumber,
        orderId,
        field: 'order_status',
        originalValue: rawStatusTrimmed,
        correctedValue: 'QUARANTINED',
        classification: 'B_SUGGESTED_APPROVAL',
        reason: `Unrecognized order_status "${rawStatusTrimmed}"; awaiting user mapping.`,
        ruleOrModel: 'RULE_CANONICAL_ORDER_STATUS',
        confidence: 0.5,
        timestamp: nowIso,
      });
      continue;
    }

    // payment_mode Mapping
    const rawPaymentModeTrimmed = normalizeUnicodeText(mapped.payment_mode);
    const rawPaymentModeLower = rawPaymentModeTrimmed.toLowerCase();
    const canonicalPaymentMode: CanonicalPayMode | undefined =
      EXACT_PAY_MAP[rawPaymentModeLower] || paymentModeOverrides[rawPaymentModeLower];

    if (!canonicalPaymentMode) {
      report.unknownPaymentModes[rawPaymentModeTrimmed || '(blank)'] =
        (report.unknownPaymentModes[rawPaymentModeTrimmed || '(blank)'] || 0) + 1;
      quarantinedRows.push({
        rowNumber,
        orderId,
        reason: `Unmapped payment_mode "${rawPaymentModeTrimmed}"`,
        rawRow,
      });
      transformations.push({
        importId,
        rowNumber,
        orderId,
        field: 'payment_mode',
        originalValue: rawPaymentModeTrimmed,
        correctedValue: 'QUARANTINED',
        classification: 'B_SUGGESTED_APPROVAL',
        reason: `Unrecognized payment_mode "${rawPaymentModeTrimmed}"; awaiting user mapping.`,
        ruleOrModel: 'RULE_CANONICAL_PAYMENT_MODE',
        confidence: 0.5,
        timestamp: nowIso,
      });
      continue;
    }

    // Flags validation
    const returnFlagParsed = parseStrictBooleanFlag(mapped.return_flag);
    const refundFlagParsed = parseStrictBooleanFlag(mapped.refund_flag);
    if (returnFlagParsed === null || refundFlagParsed === null) {
      quarantinedRows.push({
        rowNumber,
        orderId,
        reason: `Invalid boolean flag (return_flag="${String(mapped.return_flag)}", refund_flag="${String(mapped.refund_flag)}")`,
        rawRow,
      });
      transformations.push({
        importId,
        rowNumber,
        orderId,
        field: 'return_flag/refund_flag',
        originalValue: `${String(mapped.return_flag)} / ${String(mapped.refund_flag)}`,
        correctedValue: 'QUARANTINED',
        classification: 'C_QUARANTINE',
        reason: 'Non-boolean return_flag or refund_flag value.',
        ruleOrModel: 'RULE_BOOLEAN_FLAGS',
        confidence: 1.0,
        timestamp: nowIso,
      });
      continue;
    }

    // Accepted-row audit is applied only if this row stays in the dataset.
    const rowAudit = {
      repaired: valResult.wasRepaired ? valResult.value : 0,
      highValue: valResult.value > ONE_CRORE_INR ? valResult.value : 0,
      slash: dateResult.wasSlashDate,
      ambiguous: Boolean(dateResult.isAmbiguous),
      before2000: dateResult.isBefore2000,
      future: !dateResult.isBefore2000 && dateResult.isFuture,
      rtoAlt: RTO_ALT_SYNONYMS.has(rawStatusLower),
      lost: rawStatusLower === 'lost in transit',
      contradiction:
        (canonicalStatus === 'Cancelled' && (returnFlagParsed || refundFlagParsed)) ||
        (canonicalStatus === 'RTO' && returnFlagParsed),
      missingCustomer: false,
      missingPin: false,
      fiveDigit: false,
      invalidPin: false,
      phoneNormalized: false,
      missingPhone: false,
      missingAddress: false,
    };

    if (valResult.wasRepaired) {
      transformations.push({
        importId,
        rowNumber,
        orderId,
        field: 'order_value',
        originalValue: String(mapped.order_value ?? ''),
        correctedValue: String(valResult.value),
        classification: 'A_SAFE_AUTO',
        reason: 'Currency symbol and thousand separators stripped to canonical decimal.',
        ruleOrModel: 'NORMALIZER_CURRENCY_DECIMAL',
        confidence: 0.99,
        timestamp: nowIso,
      });
    }
    if (valResult.isAboveCap) {
      transformations.push({
        importId,
        rowNumber,
        orderId,
        field: 'order_value',
        originalValue: String(valResult.value),
        correctedValue: `${valResult.value} (flagged, included in GMV)`,
        classification: 'D_BUSINESS_EXCEPTION',
        reason: 'Order value > ₹1 crore is flagged and kept in GMV at the original amount. It is not capped or deleted.',
        ruleOrModel: 'RULE_EXTREME_VALUE_GUARD',
        confidence: 0.99,
        timestamp: nowIso,
      });
    }

    // Count date metrics
    if (dateResult.wasSlashDate) {
      transformations.push({
        importId,
        rowNumber,
        orderId,
        field: 'order_date',
        originalValue: String(mapped.order_date ?? ''),
        correctedValue: dateResult.isoDate,
        classification: dateResult.isAmbiguous ? 'B_SUGGESTED_APPROVAL' : 'A_SAFE_AUTO',
        reason: `Normalized ${slashDateFormat} date to ISO-8601${
          dateResult.isAmbiguous ? ' (ambiguous day/month <= 12)' : ''
        }.`,
        ruleOrModel: 'NORMALIZER_ISO_DATE',
        confidence: dateResult.isAmbiguous ? 0.82 : 0.99,
        timestamp: nowIso,
      });
    }
    if (RTO_ALT_SYNONYMS.has(rawStatusLower)) {
      transformations.push({
        importId,
        rowNumber,
        orderId,
        field: 'order_status',
        originalValue: rawStatusTrimmed,
        correctedValue: 'RTO',
        classification: 'A_SAFE_AUTO',
        reason: `Courier status synonym "${rawStatusTrimmed}" mapped to canonical RTO.`,
        ruleOrModel: 'NORMALIZER_STATUS_SYNONYM',
        confidence: 0.97,
        timestamp: nowIso,
      });
    }
    // Customer ID handling (D-08): never fake 'UNKNOWN'
    const rawCustId = normalizeUnicodeText(mapped.customer_id);
    const customerId = rawCustId
      ? clampString(rawCustId, BLUEPRINT_CONSTRAINTS.MAX_CUSTOMER_ID_LENGTH)
      : '';
    rowAudit.missingCustomer = !customerId;

    // Pincode handling (D-08): require 6 digits, never fake '000000'
    const rawPincode = normalizeUnicodeText(mapped.pincode);
    let pincode = '';
    if (!rawPincode) {
      rowAudit.missingPin = true;
    } else if (/^\d{6}$/.test(rawPincode)) {
      pincode = rawPincode;
    } else if (/^\d{5}$/.test(rawPincode)) {
      rowAudit.fiveDigit = true;
      rowAudit.invalidPin = true;
    } else {
      rowAudit.invalidPin = true;
    }

    // Phone normalization
    const phoneNorm = normalizePhoneDigits(mapped.phone);
    rowAudit.phoneNormalized = phoneNorm.wasNormalized;
    if (phoneNorm.wasNormalized) {
      if (transformations.length < 250) {
        transformations.push({
          importId,
          rowNumber,
          orderId,
          field: 'phone',
          originalValue: String(mapped.phone ?? ''),
          correctedValue: phoneNorm.phone,
          classification: 'A_SAFE_AUTO',
          reason: 'Stripped country prefix (+91/0) and non-digit separators to 10-digit mobile.',
          ruleOrModel: 'NORMALIZER_INDIAN_PHONE',
          confidence: 0.99,
          timestamp: nowIso,
        });
      }
    }

    const addressOriginal = normalizeUnicodeText(mapped.address);
    rowAudit.missingAddress = !addressOriginal;
    rowAudit.missingPhone = !phoneNorm.phone;
    const address = clampString(
      addressOriginal,
      BLUEPRINT_CONSTRAINTS.MAX_ADDRESS_LENGTH
    );

    const rawReason = normalizeUnicodeText(mapped.return_reason);
    const returnReason = clampString(
      rawReason ||
        (rawStatusLower === 'lost in transit'
          ? 'Lost in transit'
          : returnFlagParsed
          ? 'Not specified'
          : ''),
      BLUEPRINT_CONSTRAINTS.MAX_RETURN_REASON_LENGTH
    );

    const courierRaw = normalizeUnicodeText(mapped.courier);
    const awbRaw = normalizeUnicodeText(mapped.awb);
    const forwardFreight = parseOptionalCharge(mapped.forward_freight);
    const returnFreight = parseOptionalCharge(mapped.return_freight);
    const codCharge = parseOptionalCharge(mapped.cod_charge);
    const deliveryAttempts = parseOptionalAttempts(mapped.delivery_attempts);

    const candidate: NormalizedOrder = {
      orderId,
      orderDate: dateResult.isoDate,
      customerId,
      phone: phoneNorm.phone,
      address,
      pincode,
      paymentMode: canonicalPaymentMode,
      orderValue: valResult.value,
      excludedFromGmv: false,
      highValueFlag: valResult.value > ONE_CRORE_INR,
      outOfRangeDate: dateResult.isBefore2000 || dateResult.isFuture,
      orderStatus: canonicalStatus,
      rawOrderStatus: rawStatusTrimmed,
      returnFlag: returnFlagParsed,
      refundFlag: refundFlagParsed,
      returnReason,
      ...(courierRaw ? { courier: normalizeCourierName(courierRaw) } : {}),
      ...(awbRaw ? { awb: clampString(awbRaw, 64) } : {}),
      ...(forwardFreight !== undefined ? { forwardFreight } : {}),
      ...(returnFreight !== undefined ? { returnFreight } : {}),
      ...(codCharge !== undefined ? { codCharge } : {}),
      ...(deliveryAttempts !== undefined ? { deliveryAttempts } : {}),
    };
    const rowSignature: Record<string, string> = {
      order_date: candidate.orderDate,
      customer_id: candidate.customerId,
      phone: candidate.phone,
      address: candidate.address.toLowerCase(),
      pincode: candidate.pincode,
      payment_mode: candidate.paymentMode,
      order_value: String(candidate.orderValue),
      order_status: candidate.orderStatus,
      return_flag: candidate.returnFlag ? 'yes' : 'no',
      refund_flag: candidate.refundFlag ? 'yes' : 'no',
    };

    if (heldConflictIds.has(orderId)) {
      report.duplicatesRemoved += 1;
      report.conflictingDuplicates += 1;
      quarantinedRows.push({
        rowNumber,
        orderId,
        reason: `Conflicting duplicate order_id "${orderId}" held for review (additional copy at row ${rowNumber}).`,
        rawRow,
      });
      continue;
    }

    const firstSeen = seenOrders.get(orderId);
    if (firstSeen) {
      report.duplicatesRemoved += 1;
      const differingFields = Object.keys(rowSignature).filter(
        (key) => firstSeen.signature[key] !== rowSignature[key]
      );
      if (differingFields.length === 0) {
        exactDuplicateClusters.push({
          clusterId: `DUP-EXACT-${orderId}-${rowNumber}`,
          kind: 'exact_duplicate_order',
          primaryOrderId: orderId,
          relatedOrderIds: [orderId],
          rowNumbers: [firstSeen.rowNumber, rowNumber],
          confidence: 1.0,
          policy: 'auto_resolve',
          differingFields: [],
          matchReason: `Exact duplicate of row ${firstSeen.rowNumber} for order_id "${orderId}".`,
        });
        transformations.push({
          importId,
          rowNumber,
          orderId,
          field: 'order_id',
          originalValue: orderId,
          correctedValue: 'DEDUPLICATED',
          classification: 'A_SAFE_AUTO',
          reason: `Exact duplicate of row ${firstSeen.rowNumber}; canonical fields match.`,
          ruleOrModel: 'ENTITY_RESOLUTION_EXACT_DEDUP',
          confidence: 1.0,
          timestamp: nowIso,
        });
        continue;
      }

      report.conflictingDuplicates += 1;
      report.conflicts.push({
        orderId,
        firstRowNumber: firstSeen.rowNumber,
        duplicateRowNumber: rowNumber,
        differingFields,
      });
      const policy =
        options.conflictResolutionMap?.[orderId] ?? report.duplicatePolicy;
      const conflictReason = `Conflicting duplicate order_id "${orderId}" at rows ${firstSeen.rowNumber} and ${rowNumber}; differs in [${differingFields.join(', ')}]. Policy ${policy}.`;
      conflictDuplicateClusters.push({
        clusterId: `DUP-CONF-${orderId}-${rowNumber}`,
        kind: 'conflicting_duplicate_order',
        primaryOrderId: orderId,
        relatedOrderIds: [orderId],
        rowNumbers: [firstSeen.rowNumber, rowNumber],
        confidence: 0.75,
        policy: policy === 'hold_conflicts' ? 'manual_review' : 'auto_resolve',
        differingFields,
        matchReason: conflictReason,
      });

      if (policy === 'keep_latest') {
        const keepNew =
          candidate.orderDate > cleanRows[firstSeen.cleanIndex].orderDate ||
          (candidate.orderDate === cleanRows[firstSeen.cleanIndex].orderDate &&
            rowNumber > firstSeen.rowNumber);
        if (keepNew) {
          applyAudit(acceptedAudits[firstSeen.cleanIndex], -1);
          applyAudit(rowAudit, 1);
          acceptedAudits[firstSeen.cleanIndex] = rowAudit;
          cleanRows[firstSeen.cleanIndex] = candidate;
          seenOrders.set(orderId, {
            rowNumber,
            cleanIndex: firstSeen.cleanIndex,
            signature: rowSignature,
            rawRow,
          });
        }
        transformations.push({
          importId,
          rowNumber,
          orderId,
          field: differingFields.join(','),
          originalValue: `Duplicate row ${rowNumber}`,
          correctedValue: keepNew
            ? `Kept later row ${rowNumber}`
            : `Kept earlier row ${firstSeen.rowNumber}`,
          classification: 'B_SUGGESTED_APPROVAL',
          reason: conflictReason,
          ruleOrModel: 'ENTITY_RESOLUTION_KEEP_LATEST',
          confidence: 0.7,
          timestamp: nowIso,
        });
        continue;
      }

      if (policy === 'keep_first') {
        transformations.push({
          importId,
          rowNumber,
          orderId,
          field: differingFields.join(','),
          originalValue: `Duplicate row ${rowNumber}`,
          correctedValue: `Retained earliest valid row ${firstSeen.rowNumber}`,
          classification: 'B_SUGGESTED_APPROVAL',
          reason: conflictReason,
          ruleOrModel: 'ENTITY_RESOLUTION_KEEP_FIRST',
          confidence: 0.7,
          timestamp: nowIso,
        });
        continue;
      }

      // Default: hold both copies out of totals. Do not guess a winner.
      heldConflictIds.add(orderId);
      const held = cleanRows[firstSeen.cleanIndex];
      quarantinedRows.push({
        rowNumber: firstSeen.rowNumber,
        orderId,
        reason: `Conflicting duplicate order_id "${orderId}" held for review (rows ${firstSeen.rowNumber} and ${rowNumber} differ in [${differingFields.join(', ')}]). Neither copy is in totals.`,
        rawRow: firstSeen.rawRow,
      });
      quarantinedRows.push({
        rowNumber,
        orderId,
        reason: `Conflicting duplicate order_id "${orderId}" held for review (rows ${firstSeen.rowNumber} and ${rowNumber} differ in [${differingFields.join(', ')}]). Neither copy is in totals.`,
        rawRow,
      });
      applyAudit(acceptedAudits[firstSeen.cleanIndex], -1);
      acceptedAudits.splice(firstSeen.cleanIndex, 1);
      cleanRows.splice(firstSeen.cleanIndex, 1);
      seenOrders.delete(orderId);
      for (const entry of seenOrders.values()) {
        if (entry.cleanIndex > firstSeen.cleanIndex) entry.cleanIndex -= 1;
      }
      transformations.push({
        importId,
        rowNumber,
        orderId,
        field: differingFields.join(','),
        originalValue: String(held.orderValue),
        correctedValue: 'HELD_FOR_REVIEW',
        classification: 'C_QUARANTINE',
        reason: conflictReason,
        ruleOrModel: 'ENTITY_RESOLUTION_HOLD_CONFLICTS',
        confidence: 1,
        timestamp: nowIso,
      });
      continue;
    }

    seenOrders.set(orderId, {
      rowNumber,
      cleanIndex: cleanRows.length,
      signature: rowSignature,
      rawRow,
    });
    applyAudit(rowAudit, 1);
    acceptedAudits.push(rowAudit);
    cleanRows.push(candidate);
  }

  for (const quarantined of quarantinedRows) {
    const key = classifyQuarantineReason(quarantined.reason);
    report.quarantineReasonCounts[key] = (report.quarantineReasonCounts[key] || 0) + 1;
  }

  report.rowsAccepted = cleanRows.length;
  report.rowsQuarantined = quarantinedRows.length;

  // STAGE 5: Entity Resolution & Duplicate Clusters
  const entityResolution = resolveEntitiesAndDuplicates(
    cleanRows,
    exactDuplicateClusters,
    conflictDuplicateClusters
  );

  // STAGE 6: Anomaly Detection
  const anomalies = detectDatasetAnomalies(cleanRows, shiftedAnomalies);

  // STAGE 9: Data Quality Scorecard
  const qualityScorecard = computeDataQualityScorecard({
    rowsRead: report.rowsRead,
    rowsAccepted: report.rowsAccepted,
    rowsQuarantined: report.rowsQuarantined,
    duplicatesRemoved: report.duplicatesRemoved,
    conflictingDuplicates: report.conflictingDuplicates,
    missingCustomerIdCount: report.missingCustomerIdCount,
    missingPincodeCount: report.missingPincodeCount,
    missingPhoneCount: report.missingPhoneCount,
    missingAddressCount: report.missingAddressCount,
    invalidPincodeCount: report.invalidPincodeCount,
    repairedValueCount: report.repairedValueCount,
    outOfRangeDateCount: report.outOfRangeDateCount,
    shiftedRowCount: report.shiftedColumnRowCount ?? 0,
    statusContradictionCount: report.statusContradictionCount ?? 0,
  });

  // STAGE 10: Data Drift Report
  const driftReport = computeDataDriftReport(
    cleanRows,
    fields,
    options.baselineOrders,
    options.baselineHeaders
  );

  const intelligence: DataIntelligencePipelineReport = {
    ingestion: {
      importId,
      datasetFingerprint,
      encodingDetected: hasReplacementChars
        ? 'UTF-8-REPLACEMENT-CHARS'
        : hadUtf8Bom
        ? 'UTF-8-BOM'
        : 'UTF-8',
      delimiterDetected: report.delimiterUsed,
      rawRowCount: rows.length,
      headerColumns: fields,
      malformedRowNumbers,
      shiftedRowNumbers,
    },
    columnProfiles,
    schemaInference,
    entityResolution,
    anomalies,
    transformations,
    qualityScorecard,
    driftReport,
  };

  const needsUserConfirmation =
    report.duplicatesRemoved > 0 ||
    report.conflictingDuplicates > 0 ||
    report.rowsQuarantined > 0 ||
    report.repairedValueCount > 0 ||
    report.highValueExclusionCount > 0 ||
    report.hasSlashDates ||
    report.outOfRangeDateCount > 0 ||
    Object.keys(report.unknownStatuses).length > 0 ||
    Object.keys(report.unknownPaymentModes).length > 0 ||
    report.missingCustomerIdCount > 0 ||
    report.missingPincodeCount > 0 ||
    report.invalidPincodeCount > 0 ||
    schemaInference.uncertainMappings.length > 0;

  return {
    cleanRows,
    quarantinedRows,
    report,
    needsUserConfirmation,
    intelligence,
  };
}
