import { describe, expect, it } from 'vitest';
import { runImportPipeline } from './importPipeline';
import {
  computeDatasetFingerprint,
  normalizeEmailAddress,
  normalizeUnicodeText,
  processCsvInChunks,
} from './dataCleaningEngine';
import { analyseOrders } from './riskEngine';
import { computeSalesBreakdown } from './salesMetrics';
import {
  buildQuarantinedRowsCsvString,
  buildScoredOrdersCsvString,
  buildTransformationAuditCsvString,
} from './exportReports';
import {
  clearWorkspaceStorage,
  loadImportHistory,
  recordImportHistoryEntry,
  saveWorkspaceDataset,
} from './persistence';

describe('12-Stage Enterprise Data Intelligence & Cleaning Engine', () => {
  it('Stage 1–4: Ingests, profiles, infers semantic schema, and normalizes messy multi-platform CSVs', async () => {
    const messyPlatformCsv = [
      '\uFEFFsuborder_code,purchase_date,buyer_id,whatsapp_number,delivery_address,shipping_pincode,payment_mode,collectable_amount,shipment_status,customer_return,refund_issued,issue_reason',
      'ORD-901,03-04-2026,CUST_ALPHA,+91-98765 43210,"44 M.G. Rd, Apt 2",560001,Cash on Delivery,"₹1,499.50",Return to Origin,0,0,Doorstep refusal',
      'ORD-902,3 Apr 2026,CUST_BETA,09123456789,"12 Park Street",400001,UPI,"Rs. 2,500",Delivered,No,No,',
      'ORD-903,2026-04-05,CUST_GAMMA,9988776655,"88 Residency Road",110001,Prepaid,1800,Returned,Yes,Yes,Size mismatch',
    ].join('\n');

    const res = runImportPipeline(messyPlatformCsv, { slashDateFormat: 'dd/mm/yyyy' }, 'platform_export.csv');

    // Stage 1: Ingestion & BOM/fingerprint
    expect(res.report.hadUtf8Bom).toBe(true);
    expect(res.intelligence.ingestion.encodingDetected).toBe('UTF-8-BOM');
    expect(res.intelligence.ingestion.rawRowCount).toBe(3);
    expect(res.report.datasetFingerprint).toMatch(/^FP-[0-9A-F]{8}-\d+$/);

    // Stage 2: Column Profiling
    const amountProfile = res.intelligence.columnProfiles.find(
      (p) => p.columnName === 'collectable_amount'
    );
    expect(amountProfile).toBeDefined();
    expect(amountProfile?.inferredType).toBe('currency');
    expect(amountProfile?.minNumeric).toBe(1499.5);
    expect(amountProfile?.maxNumeric).toBe(2500);

    // Stage 3: Semantic Schema Inference (mapped non-standard platform headers)
    expect(res.intelligence.schemaInference.hasAllRequiredColumns).toBe(true);
    expect(res.report.rowsAccepted).toBe(3);
    expect(res.report.rowsQuarantined).toBe(0);

    // Stage 4: Advanced Normalization
    expect(res.cleanRows[0].orderDate).toBe('2026-04-03');
    expect(res.cleanRows[0].phone).toBe('9876543210');
    expect(res.cleanRows[0].orderValue).toBe(1499.5);
    expect(res.cleanRows[0].orderStatus).toBe('RTO');
    expect(res.cleanRows[1].orderDate).toBe('2026-04-03');
    expect(res.cleanRows[1].phone).toBe('9123456789');

    // Unicode & Email helpers
    expect(normalizeUnicodeText('  Urban\u200BLoom   D2C  ')).toBe('UrbanLoom D2C');
    expect(normalizeEmailAddress('  BUYER@Example.com ').email).toBe('buyer@example.com');
    expect(normalizeEmailAddress('  BUYER@Example.com ').isValidEmail).toBe(true);

    // Chunked streaming helper
    let progressCalled = 0;
    const chunked = await processCsvInChunks(messyPlatformCsv, {
      chunkSize: 2,
      onProgress: (n) => {
        progressCalled = n;
      },
    });
    expect(chunked.rows.length).toBe(3);
    expect(progressCalled).toBe(3);
  });

  it('Stage 5–8: Detects exact/conflicting/probable duplicates, shifted columns, anomalies, zero-value promos, and logs full lineage', () => {
    const complexCsv = [
      'order_id,order_date,customer_id,phone,address,pincode,payment_mode,order_value,order_status,return_flag,refund_flag,return_reason',
      // Clean baseline rows
      'ORD-1001,2026-04-01,C100,9876543210,10 MG Road,560001,PREPAID,1200,Delivered,0,0,',
      // Exact duplicate of ORD-1001
      'ORD-1001,2026-04-01,C100,9876543210,10 MG Road,560001,PREPAID,1200,Delivered,0,0,',
      // Conflicting duplicate of ORD-1001 (different order_value and status)
      'ORD-1001,2026-04-01,C100,9876543210,10 MG Road,560001,PREPAID,2900,Returned,1,1,Damaged',
      // Probable transaction duplicate (different order_id ORD-1002, same buyer/date/value/pincode/payment_mode)
      'ORD-1002,2026-04-01,C100,9876543210,10 MG Road,560001,PREPAID,1200,Delivered,0,0,',
      'ORD-1002B,2026-04-01,C100,9876543210,10 MG Road,560001,PREPAID,1200,Delivered,0,0,',
      // Shared household buyer (same phone & canonical address, clean delivery)
      'ORD-1003,2026-04-02,C101,9876543210,"10 M.G. Rd.",560001,PREPAID,1500,Delivered,0,0,',
      // Normal rows to establish tight IQR distribution around 1200-1500
      'ORD-1004,2026-04-02,C102,9123456780,22 Link Road,400001,PREPAID,1250,Delivered,0,0,',
      'ORD-1005,2026-04-03,C103,9123456781,23 Link Road,400001,PREPAID,1300,Delivered,0,0,',
      'ORD-1006,2026-04-03,C104,9123456782,24 Link Road,400001,PREPAID,1350,Delivered,0,0,',
      'ORD-1007,2026-04-04,C105,9123456783,25 Link Road,400001,PREPAID,1400,Delivered,0,0,',
      'ORD-1008,2026-04-04,C106,9123456784,26 Link Road,400001,PREPAID,1450,Delivered,0,0,',
      'ORD-1009,2026-04-05,C107,9123456785,27 Link Road,400001,PREPAID,1320,Delivered,0,0,',
      // High-value statistical outlier (kept in GMV, never capped)
      'ORD-1010,2026-04-05,C108,9123456786,88 Luxury Enclave,110001,PREPAID,85000,Delivered,0,0,',
      // Extreme >1e7 value (accepted, flagged, included in GMV, never capped)
      'ORD-1011,2026-04-05,C109,9123456787,99 Corp Tower,110001,PREPAID,25000000,Delivered,0,0,',
      // Zero-value promotional order
      'ORD-ZERO,2026-04-06,C110,9123456788,45 Gift Lane,500001,PREPAID,0,Delivered,0,0,',
      // Negative order value (always quarantined)
      'ORD-NEG,2026-04-06,C111,9123456789,46 Bad Lane,500001,PREPAID,-500,Delivered,0,0,',
      // Shifted column row (payment_mode has pincode 560001 and order_value has PREPAID)
      'ORD-SHIFT,2026-04-06,C112,9123456790,Flat 4,MG Road,560001,PREPAID,1400,Delivered,0,0',
    ].join('\n');

    // Run 1: Default strict mode (zero-value quarantined by default)
    const strictRes = runImportPipeline(complexCsv, { allowZeroValueOrders: false });
    expect(strictRes.report.duplicatesRemoved).toBe(2);
    expect(strictRes.report.conflictingDuplicates).toBe(1);
    expect(strictRes.report.shiftedColumnRowCount).toBe(1);
    expect(strictRes.report.zeroValueOrderCount).toBe(1);
    expect(strictRes.report.rowsQuarantined).toBe(3); // ORD-ZERO, ORD-NEG, ORD-SHIFT

    // Verify probable transaction duplicate & household clusters
    const clusterKinds = strictRes.intelligence.entityResolution.map((c) => c.kind);
    expect(clusterKinds).toContain('exact_duplicate_order');
    expect(clusterKinds).toContain('conflicting_duplicate_order');
    expect(clusterKinds).toContain('probable_transaction_duplicate');
    expect(clusterKinds).toContain('linked_customer_household');

    // Verify Probable Duplicate is retained as separate record (never merged automatically)
    expect(strictRes.cleanRows.find((r) => r.orderId === 'ORD-1001')?.orderValue).toBe(1200);
    expect(strictRes.cleanRows.some((r) => r.orderId === 'ORD-1002')).toBe(true);
    expect(strictRes.cleanRows.some((r) => r.orderId === 'ORD-1002B')).toBe(true);

    // Verify Statistical Outlier (ORD-1010 = 85,000) is kept in GMV and detected as statistical_outlier
    const outlierAnomaly = strictRes.intelligence.anomalies.find(
      (a) => a.orderId === 'ORD-1010'
    );
    expect(outlierAnomaly).toBeDefined();
    expect(outlierAnomaly?.classification).toBe('statistical_outlier');

    // Verify Shifted Column is detected as data_error with detector='shifted_column'
    const shiftedAnomaly = strictRes.intelligence.anomalies.find(
      (a) => a.orderId === 'ORD-SHIFT'
    );
    expect(shiftedAnomaly?.detector).toBe('shifted_column');
    expect(shiftedAnomaly?.classification).toBe('data_error');

    // Run 2: With allowZeroValueOrders = true (Zero-value promotional order approved)
    const promoRes = runImportPipeline(complexCsv, { allowZeroValueOrders: true });
    expect(promoRes.report.rowsQuarantined).toBe(2); // ORD-NEG and ORD-SHIFT
    const zeroOrder = promoRes.cleanRows.find((r) => r.orderId === 'ORD-ZERO');
    expect(zeroOrder).toBeDefined();
    expect(zeroOrder?.orderValue).toBe(0);

    // Every transformation is traceable
    expect(promoRes.intelligence.transformations.length).toBeGreaterThan(0);
    for (const t of promoRes.intelligence.transformations) {
      expect(t.importId).toMatch(/^IMP-/);
      expect(t.ruleOrModel.length).toBeGreaterThan(0);
      expect(t.reason.length).toBeGreaterThan(0);
    }
  });

  it('Stage 9–12: Computes 6-Dimension Quality Scorecard, PSI Data Drift, Canonical Reconciliation, and Idempotent Import History', () => {
    const baselineCsv = [
      'order_id,order_date,customer_id,phone,address,pincode,payment_mode,order_value,order_status,return_flag,refund_flag,return_reason',
      'B-1,2026-03-01,C1,9876543210,Addr 1,560001,PREPAID,800,Delivered,0,0,',
      'B-2,2026-03-02,C2,9876543211,Addr 2,560001,PREPAID,900,Delivered,0,0,',
      'B-3,2026-03-03,C3,9876543212,Addr 3,560001,PREPAID,850,Delivered,0,0,',
      'B-4,2026-03-04,C4,9876543213,Addr 4,560001,PREPAID,950,Delivered,0,0,',
    ].join('\n');

    const driftedCsv = [
      'order_id,order_date,customer_id,phone,address,pincode,payment_mode,order_value,order_status,return_flag,refund_flag,return_reason,warehouse_code',
      'D-1,2026-04-01,C1,9876543210,Addr 1,560001,COD,4500,RTO,0,0,Refused,WH-BLR',
      'D-2,2026-04-02,C2,9876543211,Addr 2,560001,COD,5200,Returned,1,1,Damaged,WH-BLR',
      'D-3,2026-04-03,,9876543212,Addr 3,,COD,4800,RTO,0,0,Doorstep refusal,WH-DEL',
      'D-4,2026-04-04,C4,9876543213,Addr 4,560001,PREPAID,4900,Delivered,0,0,,WH-MUM',
    ].join('\n');

    const baseRes = runImportPipeline(baselineCsv);
    const driftRes = runImportPipeline(driftedCsv, {
      baselineOrders: baseRes.cleanRows,
    });

    // Stage 9: Data Quality Scorecard
    const sc = driftRes.intelligence.qualityScorecard;
    expect(sc.overallScore).toBeGreaterThan(0);
    expect(sc.overallScore).toBeLessThan(100);
    expect(sc.completeness).toBeLessThan(100); // Missing customer_id & pincode on D-3
    expect(sc.proxyDisclaimer).toContain('not verified physical ground-truth accuracy');

    // Stage 10: Data Drift Report (PSI & rate shifts & new column warehouse_code)
    const dr = driftRes.intelligence.driftReport;
    expect(dr.hasBaseline).toBe(true);
    expect(dr.addedColumns).toContain('warehouse_code');
    expect(dr.orderValuePsi).toBeGreaterThan(0.25);
    expect(dr.rtoRateDeltaPct).toBe(50);
    expect(dr.returnRateDeltaPct).toBe(25);
    expect(dr.driftSeverity).toBe('high');

    // Stage 12: Canonical Dataset Reconciliation across Risk Engine, Sales Breakdown, and CSV Exports
    const analysis = analyseOrders(driftRes.cleanRows);
    const sales = computeSalesBreakdown(driftRes.cleanRows, analysis.summary);
    expect(analysis.summary.totalGmv).toBe(sales.grossSales);
    expect(analysis.summary.deliveredValue).toBe(sales.netRealizedSales);
    expect(analysis.summary.returnValue).toBe(sales.lostToReturns);
    expect(analysis.summary.rtoValue).toBe(sales.lostToRto);

    const auditCsv = buildTransformationAuditCsvString(
      driftRes.intelligence.transformations
    );
    const scoredCsv = buildScoredOrdersCsvString(analysis.orders, 'INR', false);
    const quarantCsv = buildQuarantinedRowsCsvString(driftRes.quarantinedRows);
    expect(scoredCsv).toContain('D-1');
    expect(typeof auditCsv).toBe('string');
    expect(typeof quarantCsv).toBe('string');

    // Idempotent Reprocessing Guard: uploading the exact same file twice does not create duplicate import history entries
    clearWorkspaceStorage('test_owner_1', 'TestStore');
    const fp = computeDatasetFingerprint(driftedCsv);
    saveWorkspaceDataset('test_owner_1', 'TestStore', driftRes.cleanRows, fp);
    const snap2 = saveWorkspaceDataset('test_owner_1', 'TestStore', driftRes.cleanRows, fp);
    expect(snap2.version).toBe(1); // Version not incremented for identical fingerprint

    recordImportHistoryEntry('test_owner_1', 'TestStore', {
      fileName: 'drifted.csv',
      datasetFingerprint: fp,
      qualityScore: sc.overallScore,
      rowsRead: driftRes.report.rowsRead,
      rowsAccepted: driftRes.report.rowsAccepted,
      rowsQuarantined: driftRes.report.rowsQuarantined,
      duplicatesRemoved: 0,
      conflictingDuplicates: 0,
      repairedValueCount: 0,
      quarantinedSample: [],
    });
    recordImportHistoryEntry('test_owner_1', 'TestStore', {
      fileName: 'drifted.csv',
      datasetFingerprint: fp,
      qualityScore: sc.overallScore,
      rowsRead: driftRes.report.rowsRead,
      rowsAccepted: driftRes.report.rowsAccepted,
      rowsQuarantined: driftRes.report.rowsQuarantined,
      duplicatesRemoved: 0,
      conflictingDuplicates: 0,
      repairedValueCount: 0,
      quarantinedSample: [],
    });

    const history = loadImportHistory('test_owner_1', 'TestStore');
    expect(history.length).toBe(1);
  });
});
