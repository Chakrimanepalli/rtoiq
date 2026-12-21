export type CurrencyCode =
  | 'INR'
  | 'AED'
  | 'SAR'
  | 'USD'
  | 'GBP'
  | 'EUR'
  | 'BRL'
  | 'IDR';

export interface CurrencyConfig {
  code: CurrencyCode;
  symbol: string;
  name: string;
  countryRegion: string;
  marketFocus: 'Primary COD & RTO Market' | 'High Return & Wardrobing Market';
  regionalStrategy: string;
  locale: string;
  /** Conversion multiplier from base INR sample values so sample dataset looks realistic in every currency */
  rateFromInr: number;
  decimals: number;
  postalLabel: string;
  prepaidRailLabel: string;
  privacyRegulation: string;
}

/**
 * Curated list of the 8 highest-ROI global e-commerce markets for Return & RTO Risk Analytics.
 * Excludes low-relevance regions to keep operational focus sharp.
 */
export const WORLD_CURRENCIES: CurrencyConfig[] = [
  {
    code: 'INR',
    symbol: '₹',
    name: 'Indian Rupee',
    countryRegion: 'India (D2C & COD Hub)',
    marketFocus: 'Primary COD & RTO Market',
    regionalStrategy: 'Over 60% COD volume. Focus on pre-dispatch WhatsApp confirmation and UPI conversion.',
    locale: 'en-IN',
    rateFromInr: 1,
    decimals: 0,
    postalLabel: 'Pincode',
    prepaidRailLabel: 'UPI / Card / Netbanking',
    privacyRegulation: 'India DPDP Act 2023',
  },
  {
    code: 'AED',
    symbol: 'AED ',
    name: 'UAE Dirham',
    countryRegion: 'United Arab Emirates (GCC)',
    marketFocus: 'Primary COD & RTO Market',
    regionalStrategy: 'High order value with COD and Tabby BNPL. Focus on courier refusal and multi-account checks.',
    locale: 'en-AE',
    rateFromInr: 0.044,
    decimals: 2,
    postalLabel: 'Area / Makani Code',
    prepaidRailLabel: 'Card / Apple Pay / Tabby',
    privacyRegulation: 'UAE PDPL (Federal Decree-Law No. 45)',
  },
  {
    code: 'SAR',
    symbol: 'SAR ',
    name: 'Saudi Riyal',
    countryRegion: 'Saudi Arabia (GCC)',
    marketFocus: 'Primary COD & RTO Market',
    regionalStrategy: 'High Salla and Zid COD volume. Focus on National Address verification and Mada digital checkout.',
    locale: 'en-SA',
    rateFromInr: 0.045,
    decimals: 2,
    postalLabel: 'National Address / Postal',
    prepaidRailLabel: 'Mada / Apple Pay / Tamara',
    privacyRegulation: 'Saudi PDPL (SDAIA)',
  },
  {
    code: 'USD',
    symbol: '$',
    name: 'US Dollar',
    countryRegion: 'United States',
    marketFocus: 'High Return & Wardrobing Market',
    regionalStrategy: 'High apparel return and refund abuse. Focus on serial returners, size bracketing, and shared addresses.',
    locale: 'en-US',
    rateFromInr: 0.012,
    decimals: 2,
    postalLabel: 'ZIP Code',
    prepaidRailLabel: 'Card / Apple Pay / Shop Pay',
    privacyRegulation: 'CCPA / CPRA (US State Privacy)',
  },
  {
    code: 'GBP',
    symbol: '£',
    name: 'British Pound',
    countryRegion: 'United Kingdom',
    marketFocus: 'High Return & Wardrobing Market',
    regionalStrategy: 'Over 30% fashion return rates. Focus on repeat refund claims and warehouse inspection before refund.',
    locale: 'en-GB',
    rateFromInr: 0.0095,
    decimals: 2,
    postalLabel: 'Postcode',
    prepaidRailLabel: 'Card / Apple Pay / Open Banking',
    privacyRegulation: 'UK GDPR & Data Protection Act',
  },
  {
    code: 'EUR',
    symbol: '€',
    name: 'Euro',
    countryRegion: 'European Union (DE / NL / EU)',
    marketFocus: 'High Return & Wardrobing Market',
    regionalStrategy: 'High Klarna and BNPL return rates. Focus on 14-day return abuse and BNPL credit gating.',
    locale: 'de-DE',
    rateFromInr: 0.011,
    decimals: 2,
    postalLabel: 'Postal Code',
    prepaidRailLabel: 'SEPA / iDEAL / Card',
    privacyRegulation: 'EU GDPR (General Data Protection Regulation)',
  },
  {
    code: 'BRL',
    symbol: 'R$',
    name: 'Brazilian Real',
    countryRegion: 'Brazil (LatAm)',
    marketFocus: 'Primary COD & RTO Market',
    regionalStrategy: 'Boleto and last-mile carrier refusals. Focus on instant PIX conversion at checkout.',
    locale: 'pt-BR',
    rateFromInr: 0.06,
    decimals: 2,
    postalLabel: 'CEP Code',
    prepaidRailLabel: 'PIX / Card',
    privacyRegulation: 'Brazil LGPD',
  },
  {
    code: 'IDR',
    symbol: 'Rp ',
    name: 'Indonesian Rupiah',
    countryRegion: 'Indonesia (Southeast Asia)',
    marketFocus: 'Primary COD & RTO Market',
    regionalStrategy: 'High outer-island COD refusal rate. Focus on QRIS or GoPay digital checkout and phone verification.',
    locale: 'id-ID',
    rateFromInr: 190,
    decimals: 0,
    postalLabel: 'Kode Pos',
    prepaidRailLabel: 'QRIS / GoPay / OVO',
    privacyRegulation: 'Indonesia PDP Law (UU PDP)',
  },
];

/** Markets RTOIQ is live in. The others stay configured but are not offered. */
export const LIVE_CURRENCY_CODES: CurrencyCode[] = ['INR'];
export const LIVE_CURRENCIES: CurrencyConfig[] = WORLD_CURRENCIES.filter((c) =>
  LIVE_CURRENCY_CODES.includes(c.code)
);

export function getCurrencyConfig(code: CurrencyCode): CurrencyConfig {
  return (
    WORLD_CURRENCIES.find((c) => c.code === code) ||
    WORLD_CURRENCIES[0]
  );
}

/**
 * Formats an order/refund value into the active world currency.
 * When `convertFromBase` is true (default for built-in sample dataset), converts from base INR.
 * When `convertFromBase` is false (1:1 mode for custom uploaded CSVs), formats the raw number directly.
 */
export function formatMoney(
  rawAmount: number,
  code: CurrencyCode,
  convertFromBase = true
): string {
  const cfg = getCurrencyConfig(code);
  const converted = convertFromBase ? rawAmount * cfg.rateFromInr : rawAmount;
  const hasFraction = Math.abs(converted - Math.round(converted)) > 0.005;
  const decimals = hasFraction ? 2 : cfg.decimals;

  const formattedNum = converted.toLocaleString(cfg.locale, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });

  return `${cfg.symbol}${formattedNum}`;
}

/**
 * Formats an amount for PDF reports where Unicode symbols like ₹ may not render in standard Helvetica.
 */
export function formatMoneyAscii(
  rawAmount: number,
  code: CurrencyCode,
  convertFromBase = true
): string {
  const cfg = getCurrencyConfig(code);
  const converted = convertFromBase ? rawAmount * cfg.rateFromInr : rawAmount;
  const hasFraction = Math.abs(converted - Math.round(converted)) > 0.005;
  const decimals = hasFraction ? 2 : cfg.decimals;

  const formattedNum = converted.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });

  return `${cfg.code} ${formattedNum}`;
}

/**
 * Masks phone numbers for GDPR / DPDP / PDPL privacy compliance when PII masking is enabled.
 */
export function maskPhone(phone: string, maskEnabled: boolean): string {
  if (!maskEnabled || !phone || phone === 'None') return phone || 'None';
  const clean = phone.trim();
  if (clean.length <= 4) return 'Hidden';
  return `${clean.slice(0, 2)}xxxx${clean.slice(-2)}`;
}

/**
 * Masks street addresses for GDPR / DPDP / PDPL privacy compliance when PII masking is enabled.
 */
export function maskAddress(address: string, maskEnabled: boolean): string {
  if (!maskEnabled || !address || address === 'None') return address || 'None';
  const parts = address.trim().split(/\s+/);
  if (parts.length <= 2) return '[Address Hidden]';
  return `[Hidden] ${parts.slice(-2).join(' ')}`;
}
