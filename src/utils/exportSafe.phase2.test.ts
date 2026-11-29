import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { sanitizeCsvCell, sanitizeCsvRecord, sanitizeCsvRows } from './exportSafe';
import {
  buildScoredOrdersCsvString,
  buildCustomerRiskCsvString,
  buildRiskSummaryPdfTableSpec,
  formatLocalIsoDate,
} from './exportReports';
import { parseCsvToOrders, analyseOrders } from './riskEngine';
import { SAMPLE_ORDERS_CSV } from '../data/sampleOrders';
import { buildAlertsFromAnalysis } from './datasetAlerts';
import { IS_PUBLIC_DEMO, firestoreNetworkCalls, isPublicDemoMode, googleProvider } from '../firebase';

describe('Phase 2 - Export Safety & Public-Release Gates (D-07, D-09, D-10, D-14, D-23..D-28)', () => {
  const sampleOrders = parseCsvToOrders(SAMPLE_ORDERS_CSV);

  it('D-07: escapes CSV formula injection payloads (=, +, -, @, tab, CR) while keeping numbers unescaped', () => {
    expect(sanitizeCsvCell('=CMD("calc")')).toBe('\'=CMD("calc")');
    expect(sanitizeCsvCell('+1+1')).toBe("'+1+1");
    expect(sanitizeCsvCell('-2+3')).toBe("'-2+3");
    expect(sanitizeCsvCell('@SUM(A1:A2)')).toBe("'@SUM(A1:A2)");
    expect(sanitizeCsvCell('\t=1')).toBe("'\t=1");
    expect(sanitizeCsvCell('\r=1')).toBe("'\r=1");

    // Numeric columns (including negative numbers) stay numeric
    expect(sanitizeCsvCell(-500)).toBe(-500);
    expect(sanitizeCsvCell(1299)).toBe(1299);

    const rows = sanitizeCsvRows([
      {
        customer_id: '=HYPERLINK("http://evil.example","Click")',
        shipping_address: '@SUM(1,2)',
        total_spent: 1500,
        delta: -25,
      },
    ]);
    expect(rows[0].customer_id).toBe('\'=HYPERLINK("http://evil.example","Click")');
    expect(rows[0].shipping_address).toBe("'@SUM(1,2)");
    expect(rows[0].total_spent).toBe(1500);
    expect(rows[0].delta).toBe(-25);

    const single = sanitizeCsvRecord({ note: '+cmd|calc' });
    expect(single.note).toBe("'+cmd|calc");
  });

  it('D-27 & D-07: CSV export uses pincode column (not postal_code) and escapes formula cells', () => {
    const poisonedOrders = [
      {
        ...sampleOrders[0],
        orderId: '=1+1',
        customerId: '@evil',
        pincode: '530001',
      },
    ];
    const result = analyseOrders(poisonedOrders);
    const ordersCsv = buildScoredOrdersCsvString(result.orders);
    const headerLine = ordersCsv.split(/\r?\n/)[0];

    expect(headerLine).toContain('pincode');
    expect(headerLine).not.toContain('postal_code');
    expect(ordersCsv).toContain("'=1+1");
    expect(ordersCsv).toContain("'@evil");

    const customersCsv = buildCustomerRiskCsvString(result.customers);
    expect(customersCsv).toContain("'@evil");
  });

  it('D-26: PDF table spec uses "Refund value (INR)", preserves full untruncated Reasons text, and formats local ISO date', () => {
    const result = analyseOrders(sampleOrders);
    const spec = buildRiskSummaryPdfTableSpec(result.customers, 'INR');

    expect(formatLocalIsoDate(new Date(2025, 2, 15, 23, 30, 0))).toBe('2025-03-15');
    expect(formatLocalIsoDate(new Date(2025, 0, 5))).toBe('2025-01-05');
    expect(spec.head[0]).toContain('Refund value (INR)');
    expect(spec.head[0]).not.toContain('Refunded');

    // Verify no reason string is truncated at 75 chars with '...'
    const c001 = result.customers.find(c => c.customerId === 'C001');
    expect(c001).toBeDefined();
    const longReasonText =
      '3+ returns; Return rate > 50%; Multiple refunds (2+); 3+ accounts on same address; High RTO pincode (>30%)';
    expect(longReasonText.length).toBeGreaterThan(75);

    const specWithLongReason = buildRiskSummaryPdfTableSpec(
      [{ ...c001!, riskReasons: longReasonText }],
      'INR'
    );
    const c001Row = specWithLongReason.body.find(r => r[0] === 'C001');
    expect(c001Row).toBeDefined();
    expect(c001Row![6]).toBe(longReasonText);
    expect(c001Row![6].endsWith('...')).toBe(false);
  });

  it('D-09: Live Google Auth + Firestore mode is enabled by default and makes 0 Firestore network calls in Node tests', () => {
    expect(IS_PUBLIC_DEMO).toBe(false);
    expect(isPublicDemoMode('true')).toBe(true);
    expect(isPublicDemoMode('false')).toBe(false);
    expect(googleProvider.providerId).toBe('google.com');
    expect(firestoreNetworkCalls).toBe(0);
  });

  it('D-10: Dataset alerts are generated dynamically from the active dataset rather than hardcoded C001/53002', () => {
    const cleanCsvPath = path.resolve(__dirname, '../../test-data/refund_orders_5000.csv');
    const cleanOrders = parseCsvToOrders(fs.readFileSync(cleanCsvPath, 'utf-8'));
    const cleanResult = analyseOrders(cleanOrders);
    const alerts = buildAlertsFromAnalysis(
      cleanResult,
      (v: number) => `₹${v.toLocaleString('en-IN')}`
    );

    expect(alerts.length).toBeGreaterThan(0);
    // Clean 5,000-row dataset has customer IDs like CUST00001 and 6-digit pincodes, never C001 or 53002
    for (const a of alerts) {
      expect(a.id).not.toContain('C001');
      expect(a.id).not.toContain('53002');
      expect(a.title).not.toContain('C001');
      expect(a.title).not.toContain('53002');
      expect(a.message).not.toContain('C001');
      expect(a.message).not.toContain('53002');
    }
  });

  it('D-25 & D-28: favicon.svg exists and is linked in index.html, and vercel.json defines security headers', () => {
    const rootDir = path.resolve(__dirname, '../..');
    const faviconPath = path.join(rootDir, 'public/favicon.svg');
    const indexHtmlPath = path.join(rootDir, 'index.html');
    const vercelJsonPath = path.join(rootDir, 'vercel.json');

    expect(fs.existsSync(faviconPath)).toBe(true);
    const indexHtml = fs.readFileSync(indexHtmlPath, 'utf-8');
    expect(indexHtml).toContain('rel="icon"');
    expect(indexHtml).toContain('/favicon.svg');

    expect(fs.existsSync(vercelJsonPath)).toBe(true);
    const vercelConfig = JSON.parse(fs.readFileSync(vercelJsonPath, 'utf-8'));
    const headerKeys = vercelConfig.headers[0].headers.map((h: { key: string }) => h.key);
    expect(headerKeys).toContain('X-Content-Type-Options');
    expect(headerKeys).toContain('X-Frame-Options');
    expect(headerKeys).toContain('Referrer-Policy');
    expect(headerKeys).toContain('Content-Security-Policy');
  });
});
