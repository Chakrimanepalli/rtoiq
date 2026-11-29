export const INDIAN_STATE_CODES: Record<string, string> = {
  '01': 'Jammu & Kashmir',
  '02': 'Himachal Pradesh',
  '03': 'Punjab',
  '04': 'Chandigarh',
  '05': 'Uttarakhand',
  '06': 'Haryana',
  '07': 'Delhi',
  '08': 'Rajasthan',
  '09': 'Uttar Pradesh',
  '10': 'Bihar',
  '11': 'Sikkim',
  '12': 'Arunachal Pradesh',
  '13': 'Nagaland',
  '14': 'Manipur',
  '15': 'Mizoram',
  '16': 'Tripura',
  '17': 'Meghalaya',
  '18': 'Assam',
  '19': 'West Bengal',
  '20': 'Jharkhand',
  '21': 'Odisha',
  '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh',
  '24': 'Gujarat',
  '25': 'Daman & Diu',
  '26': 'Dadra & Nagar Haveli and Daman & Diu',
  '27': 'Maharashtra',
  '28': 'Andhra Pradesh (Pre-division)',
  '29': 'Karnataka',
  '30': 'Goa',
  '31': 'Lakshadweep',
  '32': 'Kerala',
  '33': 'Tamil Nadu',
  '34': 'Puducherry',
  '35': 'Andaman & Nicobar Islands',
  '36': 'Telangana',
  '37': 'Andhra Pradesh',
  '38': 'Ladakh',
  '97': 'Other Territory',
};

export const INDIAN_STATES_LIST: Array<{ code: string; name: string }> = Object.entries(
  INDIAN_STATE_CODES
)
  .map(([code, name]) => ({ code, name }))
  .sort((a, b) => a.code.localeCompare(b.code));

const GSTIN_CHARSET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const GSTIN_FORMAT_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
const PAN_FORMAT_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;

export type GstTaxType = 'CGST_SGST' | 'IGST' | 'NONE';

export interface GstBreakdown {
  subtotalMinor: number;
  taxRatePercent: number;
  taxType: GstTaxType;
  cgstMinor: number;
  sgstMinor: number;
  igstMinor: number;
  taxAmountMinor: number;
  totalAmountMinor: number;
  placeOfSupplyCode: string;
  placeOfSupplyName: string;
}

export function normalizeStateCode(
  input: string | undefined | null
): { code: string; name: string } | null {
  const clean = String(input || '').trim();
  if (!clean) return null;

  const padded = /^\d{1,2}$/.test(clean) ? clean.padStart(2, '0') : '';
  if (padded && INDIAN_STATE_CODES[padded]) {
    return { code: padded, name: INDIAN_STATE_CODES[padded] };
  }

  const lower = clean.toLowerCase();
  for (const [code, name] of Object.entries(INDIAN_STATE_CODES)) {
    if (name.toLowerCase() === lower) {
      return { code, name };
    }
  }
  return null;
}

export function computeGstinChecksum(first14: string): string {
  const upper = String(first14 || '').trim().toUpperCase();
  if (upper.length !== 14) {
    throw new Error('GSTIN prefix must be 14 characters.');
  }
  let sum = 0;
  for (let i = 0; i < 14; i += 1) {
    const codePoint = GSTIN_CHARSET.indexOf(upper[i]);
    if (codePoint < 0) {
      throw new Error(`Invalid character "${upper[i]}" in GSTIN.`);
    }
    const factor = i % 2 === 0 ? 1 : 2;
    const product = codePoint * factor;
    sum += Math.floor(product / 36) + (product % 36);
  }
  const checkIndex = (36 - (sum % 36)) % 36;
  return GSTIN_CHARSET[checkIndex];
}

export function validateIndianGstin(rawGstin: string): {
  valid: boolean;
  normalized: string;
  stateCode: string;
  stateName: string;
  error?: string;
} {
  const normalized = String(rawGstin || '').trim().toUpperCase();
  if (!normalized) {
    return { valid: true, normalized: '', stateCode: '', stateName: '' };
  }

  if (!GSTIN_FORMAT_RE.test(normalized)) {
    return {
      valid: false,
      normalized,
      stateCode: '',
      stateName: '',
      error: 'GSTIN must be a valid 15-character alphanumeric Indian GST number.',
    };
  }

  const stateCode = normalized.slice(0, 2);
  const stateName = INDIAN_STATE_CODES[stateCode];
  if (!stateName) {
    return {
      valid: false,
      normalized,
      stateCode,
      stateName: '',
      error: `Invalid GST state prefix "${stateCode}" in GSTIN.`,
    };
  }

  const expectedChecksum = computeGstinChecksum(normalized.slice(0, 14));
  if (normalized[14] !== expectedChecksum) {
    return {
      valid: false,
      normalized,
      stateCode,
      stateName,
      error: 'GSTIN checksum verification failed.',
    };
  }

  return { valid: true, normalized, stateCode, stateName };
}

export function validateIndianPan(rawPan: string): {
  valid: boolean;
  normalized: string;
  error?: string;
} {
  const normalized = String(rawPan || '').trim().toUpperCase();
  if (!normalized) return { valid: true, normalized: '' };
  if (!PAN_FORMAT_RE.test(normalized)) {
    return {
      valid: false,
      normalized,
      error: 'PAN must match 10-character format (e.g. AAAAA9999A).',
    };
  }
  return { valid: true, normalized };
}

/**
 * Computes Indian Financial Year label (April 1 to March 31 in Asia/Kolkata IST).
 * Example: 2026-04-01 IST -> "2026-27", 2026-03-31 IST -> "2025-26".
 */
export function getIndianFinancialYear(dateInput: Date | string = new Date()): string {
  const dt = dateInput instanceof Date ? dateInput : new Date(dateInput);
  const validDate = Number.isNaN(dt.getTime()) ? new Date() : dt;

  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(validDate);

  const year = Number(parts.find((p) => p.type === 'year')?.value || validDate.getUTCFullYear());
  const month = Number(parts.find((p) => p.type === 'month')?.value || validDate.getUTCMonth() + 1);

  const startYear = month >= 4 ? year : year - 1;
  const endYearShort = String(startYear + 1).slice(-2);
  return `${startYear}-${endYearShort}`;
}

export function formatGstDocumentNumber(
  prefix: string,
  financialYear: string,
  sequenceNumber: number,
  docType: 'INVOICE' | 'CREDIT_NOTE' = 'INVOICE'
): string {
  const cleanPrefix = String(prefix || 'RTOIQ')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '') || 'RTOIQ';
  const docTag = docType === 'CREDIT_NOTE' ? `${cleanPrefix}-CN` : cleanPrefix;
  return `${docTag}/${financialYear}/${String(Math.max(1, sequenceNumber)).padStart(5, '0')}`;
}

export function calculateGstBreakdown(params: {
  subtotalMinor: number;
  gstRatePercent: number;
  sellerStateCode: string;
  customerStateCode?: string;
  customerGstin?: string;
}): GstBreakdown {
  const subtotalMinor = Math.max(0, Math.round(params.subtotalMinor));
  const rate = Math.max(0, Math.min(100, Number(params.gstRatePercent ?? 18)));
  const sellerState = normalizeStateCode(params.sellerStateCode);

  const explicitCustState = normalizeStateCode(params.customerStateCode);
  const gstinState =
    !explicitCustState && params.customerGstin
      ? normalizeStateCode(params.customerGstin.trim().slice(0, 2))
      : null;
  const customerState = explicitCustState || gstinState;

  if (subtotalMinor === 0 || rate === 0) {
    return {
      subtotalMinor,
      taxRatePercent: rate,
      taxType: 'NONE',
      cgstMinor: 0,
      sgstMinor: 0,
      igstMinor: 0,
      taxAmountMinor: 0,
      totalAmountMinor: subtotalMinor,
      placeOfSupplyCode: customerState?.code || sellerState?.code || '',
      placeOfSupplyName: customerState?.name || sellerState?.name || '',
    };
  }

  const taxAmountMinor = Math.round((subtotalMinor * rate) / 100);
  const isIntraState = Boolean(
    sellerState?.code && customerState?.code && sellerState.code === customerState.code
  );

  if (isIntraState) {
    const cgstMinor = Math.floor(taxAmountMinor / 2);
    const sgstMinor = taxAmountMinor - cgstMinor;
    return {
      subtotalMinor,
      taxRatePercent: rate,
      taxType: 'CGST_SGST',
      cgstMinor,
      sgstMinor,
      igstMinor: 0,
      taxAmountMinor,
      totalAmountMinor: subtotalMinor + taxAmountMinor,
      placeOfSupplyCode: customerState!.code,
      placeOfSupplyName: customerState!.name,
    };
  }

  return {
    subtotalMinor,
    taxRatePercent: rate,
    taxType: 'IGST',
    cgstMinor: 0,
    sgstMinor: 0,
    igstMinor: taxAmountMinor,
    taxAmountMinor,
    totalAmountMinor: subtotalMinor + taxAmountMinor,
    placeOfSupplyCode: customerState?.code || '',
    placeOfSupplyName: customerState?.name || 'Inter-State / Unspecified',
  };
}
