import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ensureTestDataFiles } from '../../scripts/ensureTestData';
import {
  analyseOrders,
  evaluateRiskEnginePerformance,
  NormalizedOrder,
  parseCsvToOrders,
} from './riskEngine';
import { parseStrictOrderDate, runImportPipeline } from './importPipeline';
import { computeMarketPulseMetrics, computeSalesBreakdown, DEFAULT_UNIT_ECONOMICS_CONFIG } from './salesMetrics';
import {
  buildCustomerRiskCsvString,
  buildQuarantinedRowsCsvString,
  buildRiskSummaryPdfTableSpec,
  buildScoredOrdersCsvString,
} from './exportReports';
import {
  clearWorkspaceStorage,
  loadImportHistory,
  loadWorkspaceDataset,
  recordImportHistoryEntry,
  saveWorkspaceDataset,
} from './persistence';

describe('Master Regression Suite — All 18 Core Scenarios', () => {
  const { cleanPath, messyPath, groundTruthPath } = ensureTestDataFiles();

  it('1–5: Clean, Messy, Adversarial, Duplicate, and Conflicting Duplicate Datasets', () => {
    const cleanCsv = fs.readFileSync(cleanPath, 'utf8');
    const messyCsv = fs.readFileSync(messyPath, 'utf8');

    const cleanRes = analyseOrders(parseCsvToOrders(cleanCsv));
    const messyPipe = runImportPipeline(messyCsv, { slashDateFormat: 'dd/mm/yyyy' });
    const messyRes = analyseOrders(messyPipe.cleanRows);

    // Exact oracle match between Clean and Messy datasets
    expect(messyRes.summary.totalOrders).toBe(cleanRes.summary.totalOrders);
    expect(messyRes.summary.totalGmv).toBe(cleanRes.summary.totalGmv);
    expect(messyRes.summary.deliveredOrders).toBe(cleanRes.summary.deliveredOrders);
    expect(messyRes.summary.returnOrders).toBe(cleanRes.summary.returnOrders);
    expect(messyRes.summary.refundOrders).toBe(cleanRes.summary.refundOrders);
    expect(messyRes.summary.rtoOrders).toBe(cleanRes.summary.rtoOrders);
    expect(messyRes.summary.cancelledOrders).toBe(cleanRes.summary.cancelledOrders);
    expect(messyPipe.report.duplicatesRemoved).toBe(30);

    // Duplicate & Conflicting Duplicate Records
    const dupCsv = [
      'order_id,order_date,customer_id,phone,address,pincode,payment_mode,order_value,order_status,return_flag,refund_flag,return_reason',
      'ORD-DUP-1,2026-04-03,C1,9876543210,12 Main Road,560001,PREPAID,1200,Delivered,no,no,',
      'ORD-DUP-1,2026-04-03,C1,9876543210,12 Main Road,560001,PREPAID,1200,Delivered,no,no,',
      'ORD-DUP-2,2026-04-04,C2,9876543211,14 Main Road,560001,COD,1500,Delivered,no,no,',
      'ORD-DUP-2,2026-04-04,C2,9876543211,14 Main Road,560001,COD,2900,RTO,no,no,',
    ].join('\n');
    const dupPipe = runImportPipeline(dupCsv);
    expect(dupPipe.report.rowsRead).toBe(4);
    expect(dupPipe.report.rowsAccepted).toBe(2);
    expect(dupPipe.cleanRows.find((r) => r.orderId === 'ORD-DUP-2')?.orderValue).toBe(1500);
    expect(dupPipe.report.duplicatesRemoved).toBe(2);
    expect(dupPipe.report.conflictingDuplicates).toBe(1);
    expect(dupPipe.report.conflicts[0].orderId).toBe('ORD-DUP-2');
  });

  it('6–7: Invalid Dates, Ambiguous Dates, DD-MM-YYYY, "3 Apr 2026", and "03 Apr 2026"', () => {
    // Supported date formats
    expect(parseStrictOrderDate('2026-04-03').isoDate).toBe('2026-04-03');
    expect(parseStrictOrderDate('03/04/2026', 'dd/mm/yyyy').isoDate).toBe('2026-04-03');
    expect(parseStrictOrderDate('03/04/2026', 'mm/dd/yyyy').isoDate).toBe('2026-03-04');
    expect(parseStrictOrderDate('03/04/2026', 'dd/mm/yyyy').isAmbiguous).toBe(true);
    expect(parseStrictOrderDate('25/04/2026', 'dd/mm/yyyy').isAmbiguous).toBe(false);
    expect(parseStrictOrderDate('03-04-2026', 'dd/mm/yyyy').isoDate).toBe('2026-04-03');
    expect(parseStrictOrderDate('3 Apr 2026').isoDate).toBe('2026-04-03');
    expect(parseStrictOrderDate('03 Apr 2026').isoDate).toBe('2026-04-03');
    expect(parseStrictOrderDate('03 April 2026').isoDate).toBe('2026-04-03');

    // Invalid calendar dates
    expect(parseStrictOrderDate('31/04/2026', 'dd/mm/yyyy').isoDate).toBeNull();
    expect(parseStrictOrderDate('29/02/2025', 'dd/mm/yyyy').isoDate).toBeNull();
    expect(parseStrictOrderDate('not-a-date').isoDate).toBeNull();
  });

  it('8–11: Missing Customer Info, Zero-Value, Negative-Value, High-Value Orders, and Downloadable Error Report', () => {
    const csv = [
      'order_id,order_date,customer_id,phone,address,pincode,payment_mode,order_value,order_status,return_flag,refund_flag,return_reason',
      'ORD-VALID-1,03 Apr 2026,,9876543210,10 Park St,56001,COD,"₹1,499.50",Delivered,no,no,',
      'ORD-VALID-2,03-04-2026,C200,9876543211,11 Park St,560001,PREPAID,500.25,Returned,yes,yes,Damaged',
      'ORD-HUGE,2026-04-03,C201,9876543212,12 Park St,560001,PREPAID,25000000,Delivered,no,no,',
      'ORD-ZERO,2026-04-03,C202,9876543213,13 Park St,560001,COD,0,Delivered,no,no,',
      'ORD-NEG,2026-04-03,C203,9876543214,14 Park St,560001,COD,-250,Delivered,no,no,',
    ].join('\n');

    const pipe = runImportPipeline(csv);
    expect(pipe.report.rowsAccepted).toBe(3);
    expect(pipe.report.rowsQuarantined).toBe(2);
    expect(pipe.report.missingCustomerIdCount).toBe(1);
    expect(pipe.report.fiveDigitPincodeCount).toBe(1);
    expect(pipe.report.highValueExclusionCount).toBe(1);

    const errorCsv = buildQuarantinedRowsCsvString(pipe.quarantinedRows);
    expect(errorCsv).toContain('ORD-ZERO');
    expect(errorCsv).toContain('ORD-NEG');

    const res = analyseOrders(pipe.cleanRows);
    // ₹2,50,00,000 is flagged and included. Delivered value keeps that order plus ₹1,499.50.
    expect(res.summary.totalGmv).toBe(25001999.75);
    expect(res.summary.deliveredValue).toBe(25001499.5);
    expect(res.summary.returnValue).toBe(500.25);
    expect(res.summary.refundValue).toBe(500.25);
  });

  it('12–13: Fraud Rings vs Legitimate Shared Households, Pre-Dispatch Leak Prevention, and Precision/Recall/F1 Calibration', () => {
    const cleanCsv = fs.readFileSync(cleanPath, 'utf8');
    const gtLines = fs.readFileSync(groundTruthPath, 'utf8').trim().split('\n').slice(1);
    const gtMap = new Map<string, string>();
    for (const line of gtLines) {
      const [cid, seg] = line.trim().split(',');
      if (cid && seg) gtMap.set(cid, seg);
    }

    const calibratedRes = analyseOrders(parseCsvToOrders(cleanCsv), {
      scoringMode: 'calibrated',
    });
    const evalMetrics = evaluateRiskEnginePerformance(calibratedRes.customers, gtMap, true);

    // 100% recall on Fraud Rings, Serial Returners, and Serial RTO COD abusers
    expect(evalMetrics.segmentRecall.fraud_ring.ratePct).toBe(100);
    expect(evalMetrics.segmentRecall.serial_returner.ratePct).toBe(100);
    expect(evalMetrics.segmentRecall.serial_rto_cod.ratePct).toBe(100);

    // 0% False Positive Rate on Legitimate Shared Households (family phones & student hostels)
    expect(evalMetrics.segmentRecall.legit_family_phone.ratePct).toBe(0);
    expect(evalMetrics.segmentRecall.legit_shared_address.ratePct).toBe(0);
    expect(evalMetrics.sharedHouseholdFalsePositiveRate).toBe(0);
    expect(evalMetrics.precision).toBeGreaterThanOrEqual(0.99);
    expect(evalMetrics.recall).toBe(1);
    expect(evalMetrics.f1Score).toBeGreaterThanOrEqual(0.99);

    // Verify Pre-Dispatch Chronological Order Risk has ZERO future data leakage
    const custC0001Orders = calibratedRes.orders
      .filter((o) => o.customerId === 'CUST0001')
      .sort((a, b) => a.orderDate.localeCompare(b.orderDate) || a.orderId.localeCompare(b.orderId));
    expect(custC0001Orders[0].priorCustomerOrders).toBe(0);
    expect(custC0001Orders[0].priorCustomerReturns).toBe(0);
    expect(custC0001Orders[1].priorCustomerOrders).toBe(1);
    expect(custC0001Orders[2].priorCustomerOrders).toBe(2);
  });

  it('14–15: CSV and PDF Exports Reconcile Exactly With Shared Financial Engine', () => {
    const cleanCsv = fs.readFileSync(cleanPath, 'utf8');
    const res = analyseOrders(parseCsvToOrders(cleanCsv));
    const sales = computeSalesBreakdown(res.orders, res.summary);

    const ordersCsv = buildScoredOrdersCsvString(res.orders, 'INR', true);
    const customerCsv = buildCustomerRiskCsvString(res.customers, 'INR', true);
    const pdfSpec = buildRiskSummaryPdfTableSpec(res.customers, 'INR', true);

    expect(ordersCsv.trim().split('\n').length - 1).toBe(res.summary.totalOrders);
    expect(customerCsv.trim().split('\n').length - 1).toBe(res.customers.length);
    expect(pdfSpec.body.length).toBe(15);
    expect(res.summary.deliveredValue).toBe(sales.netRealizedSales);
    expect(res.summary.returnValue).toBe(sales.lostToReturns);
    expect(res.summary.rtoValue).toBe(sales.lostToRto);
    expect(res.summary.cancelledValue).toBe(sales.lostToCancelled);
  });

  it('16–17: Browser Refresh Persistence & Multi-User / Multi-Store Isolation', () => {
    clearWorkspaceStorage('user_alpha', 'Store Alpha');
    clearWorkspaceStorage('user_beta', 'Store Beta');

    const alphaOrders: NormalizedOrder[] = [
      {
        orderId: 'ORD-A1',
        orderDate: '2026-04-01',
        customerId: 'CA1',
        phone: '9800000001',
        address: '10 alpha road',
        pincode: '560001',
        paymentMode: 'PREPAID',
        orderValue: 1800,
        orderStatus: 'Delivered',
        returnFlag: false,
        refundFlag: false,
        returnReason: '',
      },
    ];
    const betaOrders: NormalizedOrder[] = [
      {
        orderId: 'ORD-B1',
        orderDate: '2026-04-02',
        customerId: 'CB1',
        phone: '9800000002',
        address: '20 beta road',
        pincode: '400001',
        paymentMode: 'COD',
        orderValue: 3200,
        orderStatus: 'RTO',
        returnFlag: false,
        refundFlag: false,
        returnReason: '',
      },
    ];

    saveWorkspaceDataset('user_alpha', 'Store Alpha', alphaOrders);
    saveWorkspaceDataset('user_beta', 'Store Beta', betaOrders);
    recordImportHistoryEntry('user_alpha', 'Store Alpha', {
      fileName: 'alpha.csv',
      rowsRead: 1,
      rowsAccepted: 1,
      rowsQuarantined: 0,
      duplicatesRemoved: 0,
      conflictingDuplicates: 0,
      repairedValueCount: 0,
      quarantinedSample: [],
    });

    const loadedAlpha = loadWorkspaceDataset('user_alpha', 'Store Alpha');
    const loadedBeta = loadWorkspaceDataset('user_beta', 'Store Beta');
    const alphaHistory = loadImportHistory('user_alpha', 'Store Alpha');
    const betaHistory = loadImportHistory('user_beta', 'Store Beta');

    expect(loadedAlpha?.orders).toHaveLength(1);
    expect(loadedAlpha?.orders[0].orderId).toBe('ORD-A1');
    expect(loadedBeta?.orders).toHaveLength(1);
    expect(loadedBeta?.orders[0].orderId).toBe('ORD-B1');
    expect(alphaHistory).toHaveLength(1);
    expect(betaHistory).toHaveLength(0);
  });

  it('18: Large Dataset Performance & Accuracy (50,000 Orders)', () => {
    const largeOrders: NormalizedOrder[] = [];
    const pins = ['560001', '110001', '400001', '500001', '600001', '530003'];
    for (let i = 1; i <= 50000; i++) {
      const isCod = i % 2 === 0;
      const isRto = isCod && i % 10 === 0;
      const isRet = !isRto && i % 15 === 0;
      largeOrders.push({
        orderId: `ORDL${String(i).padStart(6, '0')}`,
        orderDate: `2026-08-${String((i % 28) + 1).padStart(2, '0')}`,
        customerId: `CUSTL${String((i % 5000) + 1).padStart(5, '0')}`,
        phone: `98${String(10000000 + (i % 5000)).slice(0, 8)}`,
        address: `${(i % 200) + 1} main road`,
        pincode: pins[i % pins.length],
        paymentMode: isCod ? 'COD' : 'PREPAID',
        orderValue: 1000 + (i % 500),
        orderStatus: isRto ? 'RTO' : isRet ? 'Returned' : 'Delivered',
        returnFlag: isRet,
        refundFlag: isRet,
        returnReason: isRet ? 'Size issue' : '',
      });
    }

    const t0 = Date.now();
    const res = analyseOrders(largeOrders, { highRiskThreshold: 50 });
    const sales = computeSalesBreakdown(res.orders, res.summary);
    const pulse = computeMarketPulseMetrics(
      res.orders,
      res.customers,
      res.pincodes,
      res.summary,
      DEFAULT_UNIT_ECONOMICS_CONFIG
    );
    const elapsedMs = Date.now() - t0;

    expect(res.summary.totalOrders).toBe(50000);
    expect(
      res.summary.deliveredOrders +
        res.summary.returnOrders +
        res.summary.rtoOrders +
        res.summary.cancelledOrders
    ).toBe(50000);
    expect(sales.grossSales).toBe(res.summary.totalGmv);
    expect(pulse.netRealizedRevenue).toBe(sales.netRealizedSales);
    expect(elapsedMs).toBeLessThan(5000);
  });
});
