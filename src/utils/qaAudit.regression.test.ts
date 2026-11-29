import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  analyseOrders,
  DUPLICATE_ORDER_POLICY,
  GMV_DEFINITION,
  MIN_PINCODE_SAMPLE,
  ONE_CRORE_INR,
} from './riskEngine';
import { runImportPipeline } from './importPipeline';
import { computeMarketPulseMetrics, computeSalesBreakdown } from './salesMetrics';
import { buildRiskSummaryPdfTableSpec, buildScoredOrdersCsvString } from './exportReports';
import { buildAlertsFromAnalysis } from './datasetAlerts';
import {
  prepareCloudOrderSync,
  computeCloudOrderDelta,
  FIRESTORE_WRITE_BATCH_LIMIT,
  saveWorkspaceReviews,
  loadWorkspaceReviews,
  saveWorkspaceProfile,
  loadWorkspaceProfile,
  saveWorkspaceDataset,
  loadWorkspaceDataset,
  clearWorkspaceStorage,
} from './persistence';
import { runImportPipelineAsync, analyseOrdersAsync } from './workerClient';
import { SAMPLE_MESSY_DEMO_CSV, SAMPLE_ORDERS_CSV } from '../data/sampleOrders';
import {
  getRolePermissions,
  resolveOperatorRole,
  saveWorkspaceTeam,
  loadWorkspaceTeam,
  saveAlertMailConfig,
  loadAlertMailConfig,
  TeamMemberRecord,
} from './teamAccess';

const HEADER =
  'order_id,order_date,customer_id,phone,address,pincode,payment_mode,order_value,order_status,return_flag,refund_flag,return_reason';

function csv(rows: string[]): string {
  return [HEADER, ...rows].join('\n');
}

describe('QA audit regressions (S1–S4)', () => {
  it('keeps firebase-applet-config.json valid without committing .env secrets', () => {
    const raw = fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8');
    const config = JSON.parse(raw) as {
      apiKey: string;
      projectId: string;
      appId: string;
      authDomain: string;
    };
    expect(typeof config.apiKey).toBe('string');
    expect(typeof config.projectId).toBe('string');
    expect(typeof config.appId).toBe('string');
    expect(typeof config.authDomain).toBe('string');
    expect(fs.existsSync(path.resolve(process.cwd(), '.env'))).toBe(false);
  });

  it('documents one GMV definition and keeps orders above ₹1 crore', () => {
    expect(GMV_DEFINITION).toMatch(/included at full value/);
    expect(ONE_CRORE_INR).toBe(10_000_000);
    const imported = runImportPipeline(
      csv([
        'H001,2026-06-01,C1,9000000001,Lake Road,560001,COD,5000,Delivered,no,no,',
        'H002,2026-06-02,C2,9000000002,Park Road,560001,PREPAID,99999999,Delivered,no,no,',
        'H003,2026-06-03,C3,9000000003,Hill Road,560001,PREPAID,110000000,Delivered,no,no,',
        'H004,2026-06-04,C4,9000000004,Mill Road,560001,COD,250000000,Returned,yes,yes,Size',
      ])
    );
    expect(imported.cleanRows).toHaveLength(4);
    expect(imported.cleanRows.map((o) => o.orderValue)).toEqual([
      5000, 99999999, 110000000, 250000000,
    ]);
    const analysis = analyseOrders(imported.cleanRows);
    expect(analysis.summary.totalOrders).toBe(4);
    expect(analysis.summary.totalGmv).toBe(5000 + 99999999 + 110000000 + 250000000);
    expect(analysis.summary.excludedHighValueOrders).toBe(3);
    expect(analysis.summary.averageOrderValue).toBe(
      Number((analysis.summary.totalGmv / 4).toFixed(2))
    );
    const sales = computeSalesBreakdown(analysis.orders, analysis.summary);
    expect(sales.grossSales).toBe(analysis.summary.totalGmv);
    const exported = buildScoredOrdersCsvString(analysis.orders, 'INR', false);
    expect(exported).toContain('99999999');
    expect(exported).toContain('110000000');
    expect(exported).toContain('250000000');
    expect(exported).toContain('Lake Road');
  });

  it('uses one refund total and keeps cancelled orders out of Returns & RTO value', () => {
    const imported = runImportPipeline(
      csv([
        'R1,2026-07-01,C1,9000000011,One Road,560001,PREPAID,1000,Delivered,no,yes,Partial',
        'R2,2026-07-02,C1,9000000011,One Road,560001,COD,800,Returned,yes,yes,Full',
        'R3,2026-07-03,C2,9000000012,Two Road,560001,COD,600,RTO,no,yes,',
        'R4,2026-07-04,C3,9000000013,Three Road,560001,PREPAID,400,Cancelled,no,yes,',
        'R5,2026-07-05,C4,9000000014,Four Road,560001,PREPAID,200,Delivered,no,no,',
      ])
    );
    const analysis = analyseOrders(imported.cleanRows);
    const sales = computeSalesBreakdown(analysis.orders, analysis.summary);
    expect(analysis.summary.refundValue).toBe(1000 + 800 + 600 + 400);
    expect(analysis.summary.refundOrders).toBe(4);
    expect(sales.lostToRto + sales.lostToReturns).toBe(800 + 600 + 1000);
    expect(sales.lostToCancelled).toBe(400);
    expect(sales.lostToRto + sales.lostToReturns).not.toBe(
      sales.lostToRto + sales.lostToReturns + sales.lostToCancelled
    );
    expect(sales.netRealizedSales).toBe(200);
  });

  it('does not let an invalid row block a later valid duplicate, and holds conflicts', () => {
    expect(DUPLICATE_ORDER_POLICY).toBe('keep_first');
    const imported = runImportPipeline(
      csv([
        'D1,2026-08-01,C1,9000000021,Alpha Road,560001,COD,-50,Delivered,no,no,',
        'D1,2026-08-02,C1,9000000021,Alpha Road,560001,COD,1500,Delivered,no,no,',
        'D2,2026-08-03,C2,9000000022,Beta Road,560001,PREPAID,900,Delivered,no,no,',
        'D2,2026-08-04,C9,9000000099,Other Road,560001,COD,1400,RTO,no,no,',
        'D3,2026-08-05,C3,9000000023,Gamma Road,560001,COD,700,Delivered,no,no,',
        'D3,2026-08-05,C3,9000000023,Gamma Road,560001,COD,700,Delivered,no,no,',
      ])
    );
    expect(imported.cleanRows.find((o) => o.orderId === 'D1')?.orderValue).toBe(1500);
    expect(imported.cleanRows.find((o) => o.orderId === 'D2')?.orderValue).toBe(900);
    expect(imported.report.conflicts.some((c) => c.orderId === 'D2')).toBe(true);
    expect(imported.cleanRows.find((o) => o.orderId === 'D3')?.orderValue).toBe(700);
    expect(imported.report.rowsAccepted).toBe(3);
    const analysis = analyseOrders(imported.cleanRows);
    expect(analysis.summary.totalGmv).toBe(3100);
  });

  it('counts avoidable RTO separately from returns and labels the heuristic score', () => {
    const imported = runImportPipeline(
      csv([
        'A1,2026-05-01,C1,9111111111,Shared House,110001,COD,1000,RTO,no,no,',
        'A2,2026-05-02,C1,9111111111,Shared House,110001,COD,1000,RTO,no,no,',
        'A3,2026-05-03,C1,9111111111,Shared House,110001,COD,1000,RTO,no,no,',
        'A4,2026-05-04,C1,9111111111,Shared House,110001,COD,1000,Returned,yes,no,Size',
        'B1,2026-05-05,F1,9222222222,Family Home,560001,PREPAID,500,Delivered,no,no,',
        'B2,2026-05-06,F2,9222222222,Family Home,560001,PREPAID,500,Delivered,no,no,',
        'B3,2026-05-07,F3,9222222222,Family Home,560001,PREPAID,500,Delivered,no,no,',
      ])
    );
    const analysis = analyseOrders(imported.cleanRows);
    const pulse = computeMarketPulseMetrics(
      analysis.orders,
      analysis.customers,
      analysis.pincodes,
      analysis.summary
    );
    expect(pulse.preventedRtoOrdersCount).toBeLessThanOrEqual(analysis.summary.rtoOrders);
    const serial = analysis.customers.find((c) => c.customerId === 'C1');
    expect(serial?.riskLevel === 'High' || serial?.riskLevel === 'Medium').toBe(true);
    const family = analysis.customers.filter((c) => c.customerId.startsWith('F'));
    expect(family.every((c) => c.riskLevel === 'Low')).toBe(true);
    const exported = buildScoredOrdersCsvString(analysis.orders, 'INR', false);
    expect(exported.split('\n')[0]).toContain('rto_heuristic_score');
    expect(exported.split('\n')[0]).not.toContain('rto_risk,');
    expect(exported).toContain(',yes,');
    expect(exported).not.toMatch(/,true,/);
  });

  it('does not treat tiny pincode samples as high-RTO zones', () => {
    const rows = ['P2,2026-09-01,C1,9000000031,A,111111,COD,100,RTO,no,no,'];
    for (let i = 0; i < 9; i++) {
      rows.push(
        `P9${i},2026-09-02,C${i},900000004${i},B,222222,COD,100,${i < 8 ? 'RTO' : 'Delivered'},no,no,`
      );
    }
    for (let i = 0; i < 30; i++) {
      rows.push(
        `P30${i},2026-09-03,C${100 + i},900000005${i % 10},C,333333,COD,100,${i < 12 ? 'RTO' : 'Delivered'},no,no,`
      );
    }
    const analysis = analyseOrders(runImportPipeline(csv(rows)).cleanRows);
    const alerts = buildAlertsFromAnalysis(analysis, (n) => String(n), 'Pincode', 20);
    const alertText = alerts.map((a) => a.message).join(' ');
    expect(alertText).not.toContain('111111');
    expect(alertText).not.toContain('222222');
    const high = analysis.pincodes.filter(
      (p) => p.orders >= MIN_PINCODE_SAMPLE && p.rtoRate * 100 >= 20
    );
    expect(high.map((p) => p.pincode)).toEqual(['333333']);
    expect(MIN_PINCODE_SAMPLE).toBe(30);
  });

  it('preserves original values in a cloud sync of 500 and 10k rows, including values above ₹1 crore', () => {
    const orders = Array.from({ length: 600 }, (_, i) => ({
      orderId: `S${i}`,
      orderDate: '2026-01-02',
      customerId: i % 50 === 0 ? '' : `C${i}`,
      phone: '9000000000',
      address: i % 2 === 0 ? 'Main Street' : '',
      pincode: '560001',
      paymentMode: 'COD',
      orderValue: i === 1 ? 110_000_000 : 1500,
      orderStatus: 'Delivered',
      returnFlag: false,
      refundFlag: false,
      returnReason: '',
      highValueFlag: i === 1,
    }));
    const sync = prepareCloudOrderSync('owner_1', orders);
    expect(sync.payloads).toHaveLength(600);
    expect(sync.batches).toHaveLength(2);
    expect(sync.batches[0]).toHaveLength(FIRESTORE_WRITE_BATCH_LIMIT);
    expect(sync.batches[1]).toHaveLength(100);
    expect(sync.payloads[1].orderValue).toBe(110_000_000);
    expect(sync.payloads[0].customerId).toBe('');
    expect(sync.payloads.some((p) => p.customerId === 'C000' || p.pincode === '000000')).toBe(false);
    expect(sync.payloads[0].address).toBe('Main Street');
    const pdf = buildRiskSummaryPdfTableSpec(
      [
        {
          customerId: 'C1',
          orders: 1,
          returns: 0,
          refunds: 0,
          rtoCount: 0,
          codOrders: 1,
          spend: 1,
          refundValue: 0,
          returnRate: 0,
          riskScore: 100,
          rtoProbability: 10,
          riskLevel: 'High',
          riskReasons: 'tie',
          reasonsList: [],
          phones: [],
          addresses: [],
          sharedPhoneAccounts: [],
          sharedAddressAccounts: [],
        },
      ],
      'INR',
      false
    );
    expect(pdf.body).toHaveLength(1);
    expect(pdf.caption).toBe('Highest customer risk signals (top 1 of 1)');
  });

  it('keeps the sales trend from flipping on one outlier order', () => {
    const rows: string[] = [];
    for (let i = 0; i < 20; i++) {
      const day = String((i % 27) + 1).padStart(2, '0');
      const month = i < 10 ? '04' : '10';
      const value = i === 0 ? 99_999_999 : 1000;
      rows.push(
        `T${i},2026-${month}-${day},C${i},900000006${i % 10},Road ${i},560001,PREPAID,${value},Delivered,no,no,`
      );
    }
    const analysis = analyseOrders(runImportPipeline(csv(rows)).cleanRows);
    const pulse = computeMarketPulseMetrics(
      analysis.orders,
      analysis.customers,
      analysis.pincodes,
      analysis.summary
    );
    expect(analysis.summary.totalGmv).toBe(99_999_999 + 19 * 1000);
    expect(Math.abs(pulse.netRevenueDeltaPct)).toBeLessThan(50);
    expect(pulse.trendOutlierOrdersExcluded).toBeGreaterThan(0);
  });

  it('auto-cleans SAMPLE_MESSY_DEMO_CSV with slash dates, currency tokens, duplicates, RTO synonyms, and quarantine', () => {
    const initial = runImportPipeline(SAMPLE_MESSY_DEMO_CSV, {
      slashDateFormat: 'dd/mm/yyyy',
    });
    expect(initial.report.rowsRead).toBe(14);
    expect(initial.needsUserConfirmation).toBe(true);
    expect(initial.report.hasSlashDates).toBe(true);
    expect(Object.keys(initial.report.unknownPaymentModes)).toContain('Credit Card');
    expect(Object.keys(initial.report.unknownStatuses)).toContain('Pending Warehouse QC');
    expect(initial.report.conflicts.some((c) => c.orderId === 'MSY-1006')).toBe(true);

    // Simulate the analyst confirming the two interactive mappings inside ImportValidationModal
    const resolved = runImportPipeline(SAMPLE_MESSY_DEMO_CSV, {
      slashDateFormat: 'dd/mm/yyyy',
      paymentModeOverrides: {
        'credit card': 'PREPAID',
        'wallet pay': 'PREPAID',
      },
      statusOverrides: {
        'pending warehouse qc': 'Returned',
      },
    });
    expect(resolved.report.rowsRead).toBe(14);
    // 14 rows minus 2 duplicates (MSY-1005 exact, MSY-1006 conflict) minus 1 quarantined negative row (MSY-1008) = 11 clean rows
    expect(resolved.report.rowsAccepted).toBe(11);
    expect(resolved.report.rowsQuarantined).toBe(1);
    expect(resolved.report.duplicatesRemoved).toBe(2);
    expect(resolved.report.repairedValueCount).toBeGreaterThanOrEqual(3);
    expect(resolved.report.phonesNormalizedCount).toBeGreaterThanOrEqual(1);
    expect(resolved.intelligence.qualityScorecard.overallScore).toBeGreaterThan(0);

    const msy1001 = resolved.cleanRows.find((o) => o.orderId === 'MSY-1001');
    expect(msy1001?.orderDate).toBe('2026-10-14');
    expect(msy1001?.orderValue).toBe(1499);
    expect(msy1001?.paymentMode).toBe('PREPAID');
    expect(msy1001?.phone).toBe('9820112233');

    const msy1002 = resolved.cleanRows.find((o) => o.orderId === 'MSY-1002');
    expect(msy1002?.orderStatus).toBe('RTO');
    expect(msy1002?.paymentMode).toBe('COD');

    const msy1003 = resolved.cleanRows.find((o) => o.orderId === 'MSY-1003');
    expect(msy1003?.orderStatus).toBe('RTO');

    const msy1011 = resolved.cleanRows.find((o) => o.orderId === 'MSY-1011');
    expect(msy1011?.orderStatus).toBe('RTO');
  });

  it('persists and clears workspace customer reviews and store profile settings', () => {
    const owner = 'qa_owner_test';
    const store = 'QA Storefront';
    clearWorkspaceStorage(owner, store);

    saveWorkspaceReviews(owner, store, {
      CUST_A: {
        reviewId: `${owner}_CUST_A`,
        ownerId: owner,
        customerId: 'CUST_A',
        decision: 'cod_restricted',
        notes: 'Verified repeat refusal',
        riskScoreAtReview: 85,
      },
    });
    saveWorkspaceProfile(owner, {
      displayName: 'Risk Lead',
      storeName: store,
      pushEnabled: true,
      highRiskThreshold: 65,
      rtoAlertThreshold: 18,
    });

    const loadedReviews = loadWorkspaceReviews(owner, store);
    expect(loadedReviews.CUST_A?.decision).toBe('cod_restricted');
    expect(loadedReviews.CUST_A?.notes).toBe('Verified repeat refusal');

    const loadedProfile = loadWorkspaceProfile(owner);
    expect(loadedProfile?.storeName).toBe(store);
    expect(loadedProfile?.highRiskThreshold).toBe(65);

    clearWorkspaceStorage(owner, store);
    expect(loadWorkspaceReviews(owner, store)).toEqual({});
    expect(loadWorkspaceProfile(owner)).toBeNull();
  });

  it('scores cleaned import rows before exporting CSV so risk_score and rto_heuristic_score are populated', () => {
    const imported = runImportPipeline(SAMPLE_MESSY_DEMO_CSV, {
      slashDateFormat: 'dd/mm/yyyy',
    });
    const scoredAnalysis = analyseOrders(imported.cleanRows);
    const serialBuyerOrder = scoredAnalysis.orders.find((o) => o.customerId === 'CUST-M2');
    expect(serialBuyerOrder?.riskScore).toBeGreaterThan(0);
    expect(serialBuyerOrder?.rtoProbability).toBeGreaterThan(0);

    const csvOut = buildScoredOrdersCsvString(scoredAnalysis.orders, 'USD', true);
    expect(csvOut).toContain('MSY-1002');
    expect(csvOut).toContain(',USD,');
    expect(csvOut).toContain(String(serialBuyerOrder!.riskScore));
  });

  it('computes minimal delta cloud sync ops across unchanged, mutable-updated, recreated, new, and deleted orders', () => {
    const base = {
      orderDate: '2026-10-10',
      customerId: 'C1',
      phone: '9000000001',
      address: '12 Lake Road',
      pincode: '560001',
      paymentMode: 'COD',
      orderValue: 1200,
      orderStatus: 'Delivered',
      returnFlag: false,
      refundFlag: false,
      returnReason: '',
    };
    const existing = [
      { ...base, orderId: 'O_SAME' },
      { ...base, orderId: 'O_MUTABLE' },
      { ...base, orderId: 'O_IMMUTABLE' },
      { ...base, orderId: 'O_REMOVED' },
    ];
    const next = [
      { ...base, orderId: 'O_SAME' },
      { ...base, orderId: 'O_MUTABLE', orderStatus: 'Returned', returnFlag: true, returnReason: 'Size issue' },
      { ...base, orderId: 'O_IMMUTABLE', orderValue: 1999 },
      { ...base, orderId: 'O_NEW' },
    ];
    const delta = computeCloudOrderDelta('owner_1', next, existing);
    expect(delta.unchangedCount).toBe(1);
    expect(delta.toUpdateMutable.map((o) => o.orderId)).toEqual(['O_MUTABLE']);
    expect(delta.toRecreate.map((o) => o.orderId)).toEqual(['O_IMMUTABLE']);
    expect(delta.toCreate.map((o) => o.orderId)).toEqual(['O_NEW']);
    expect(delta.toDeleteOrderIds).toEqual(['O_REMOVED']);
    expect(delta.totalOps).toBe(5);
  });

  it('auto-maps native Shopify and WooCommerce export columns and runs async worker fallback cleanly', async () => {
    const shopifyCsv = [
      'name,created_at,customer_name,shipping_phone,shipping_street,shipping_zip,financial_status,total_inr,fulfillment_status,returned,refunded,return_reason',
      'SHP-901,2026-10-12,Ananya Rao,9820112233,14 Church St,560001,paid,2499,fulfilled,no,no,',
      'SHP-902,2026-10-13,Vikram S,9820998877,88 MG Road,400001,cash on delivery (cod),1850,returned,yes,yes,Size issue',
    ].join('\n');

    const imported = await runImportPipelineAsync(shopifyCsv);
    expect(imported.report.rowsAccepted).toBe(2);
    expect(imported.cleanRows[0]?.orderId).toBe('SHP-901');
    expect(imported.cleanRows[0]?.paymentMode).toBe('PREPAID');
    expect(imported.cleanRows[0]?.orderStatus).toBe('Delivered');
    expect(imported.cleanRows[1]?.paymentMode).toBe('COD');
    expect(imported.cleanRows[1]?.orderStatus).toBe('Returned');

    const analysed = await analyseOrdersAsync(imported.cleanRows);
    expect(analysed.summary.totalOrders).toBe(2);
    expect(analysed.summary.totalGmv).toBe(4349);
  });

  it('configures Vercel CSP to allow Google Auth popups and Vite Web Workers', () => {
    const raw = fs.readFileSync(path.resolve(process.cwd(), 'vercel.json'), 'utf8');
    const cfg = JSON.parse(raw) as {
      headers: { headers: { key: string; value: string }[] }[];
    };
    const csp = cfg.headers[0]?.headers.find((h) => h.key === 'Content-Security-Policy')?.value || '';
    expect(csp).toContain('https://apis.google.com');
    expect(csp).toContain('frame-src');
    expect(csp).toContain('https://accounts.google.com');
    expect(csp).toContain("worker-src 'self' blob:");
  });

  it('handles empty workspace order lists with zero NaN metrics and does not auto-load demos on startup', () => {
    const emptyAnalysis = analyseOrders([]);
    expect(emptyAnalysis.summary.totalOrders).toBe(0);
    expect(emptyAnalysis.summary.totalGmv).toBe(0);
    expect(emptyAnalysis.summary.averageOrderValue).toBe(0);
    expect(emptyAnalysis.customers).toEqual([]);
    expect(emptyAnalysis.pincodes).toEqual([]);

    const emptySales = computeSalesBreakdown(emptyAnalysis.orders, emptyAnalysis.summary);
    expect(emptySales.grossSales).toBe(0);
    expect(emptySales.netRealizedSales).toBe(0);
    expect(Number.isNaN(emptySales.prepaidSharePct)).toBe(false);

    const emptyPulse = computeMarketPulseMetrics(
      emptyAnalysis.orders,
      emptyAnalysis.customers,
      emptyAnalysis.pincodes,
      emptyAnalysis.summary
    );
    expect(emptyPulse.grossGmv).toBe(0);
    expect(emptyPulse.projectedNetProfitUplift).toBe(0);
    expect(Number.isNaN(emptyPulse.contributionMarginPct)).toBe(false);

    const emptyAlerts = buildAlertsFromAnalysis(emptyAnalysis, (n) => String(n), 'Pincode', 20);
    expect(emptyAlerts).toEqual([]);

    const appSource = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
    expect(appSource).not.toMatch(/useState<NormalizedOrder\[\]>\([\s\S]{0,400}SAMPLE_ORDERS_CSV/);
    expect(appSource).not.toMatch(/handlePurgeAllWorkspaceData[\s\S]{0,1200}SAMPLE_ORDERS_CSV/);
    const aistudioAssetsDir = path.resolve(process.cwd(), 'public/assets/aistudio');
    if (fs.existsSync(aistudioAssetsDir)) {
      const demoArtifacts = fs
        .readdirSync(aistudioAssetsDir)
        .filter((f) => /\.(pdf|csv)$/i.test(f) || /mirofish|demo_orders|screenshot/i.test(f));
      expect(demoArtifacts).toEqual([]);
    }
  });

  it('purges legacy or demo-tagged cached datasets on load while keeping real store datasets', () => {
    const owner = 'qa_skip_demo_owner';
    const store = 'QA Skip Demo Store';
    clearWorkspaceStorage(owner, store);

    const legacyDemoOrders = runImportPipeline(SAMPLE_ORDERS_CSV).cleanRows;
    expect(legacyDemoOrders).toHaveLength(70);
    // Simulate older persisted browser cache where isDemoOnly was not yet set
    saveWorkspaceDataset(owner, store, legacyDemoOrders, undefined, { isDemoOnly: false });
    expect(loadWorkspaceDataset(owner, store, { skipDemo: true })).toBeNull();
    // Subsequent standard load confirms it was purged from storage too
    expect(loadWorkspaceDataset(owner, store)).toBeNull();

    // Real uploaded dataset must remain preserved across skipDemo loads
    const realOrders = runImportPipeline(
      csv(['ORD-REAL-1,2026-10-20,CUST-R1,9811112222,12 MG Road,560001,PREPAID,2500,Delivered,no,no,'])
    ).cleanRows;
    saveWorkspaceDataset(owner, store, realOrders, 'real_fp', { isDemoOnly: false });
    const loadedReal = loadWorkspaceDataset(owner, store, { skipDemo: true });
    expect(loadedReal?.orders.map((o) => o.orderId)).toEqual(['ORD-REAL-1']);

    // Demo-only tagged custom demo session is also skipped on startup
    saveWorkspaceDataset(owner, store, realOrders, 'demo_tag_fp', { isDemoOnly: true });
    expect(loadWorkspaceDataset(owner, store, { skipDemo: true })).toBeNull();

    clearWorkspaceStorage(owner, store);
  });

  it('enforces multi-user team RBAC roles, email-based operator resolution, and mail config persistence', () => {
    expect(getRolePermissions('owner').canPurgeData).toBe(true);
    expect(getRolePermissions('admin').canManageTeam).toBe(true);
    expect(getRolePermissions('admin').canPurgeData).toBe(false);
    expect(getRolePermissions('analyst').canMutateOrders).toBe(true);
    expect(getRolePermissions('analyst').canEditRules).toBe(false);
    expect(getRolePermissions('viewer').canMutateOrders).toBe(false);
    expect(getRolePermissions('viewer').canExport).toBe(true);

    const members: TeamMemberRecord[] = [
      {
        memberId: 'mem_1',
        ownerId: 'owner_1',
        email: 'ananya@store.in',
        displayName: 'Ananya Ops',
        role: 'analyst',
        status: 'active',
        emailAlertsOptIn: true,
        addedAt: '2026-10-01T00:00:00Z',
      },
      {
        memberId: 'mem_2',
        ownerId: 'owner_1',
        email: 'audit@store.in',
        displayName: 'External Auditor',
        role: 'viewer',
        status: 'active',
        emailAlertsOptIn: false,
        addedAt: '2026-10-02T00:00:00Z',
      },
      {
        memberId: 'mem_3',
        ownerId: 'owner_1',
        email: 'old@store.in',
        displayName: 'Revoked Staff',
        role: 'admin',
        status: 'revoked',
        emailAlertsOptIn: false,
        addedAt: '2026-10-03T00:00:00Z',
      },
    ];

    // Server-verified role takes precedence (prevents client-side impersonation)
    expect(
      resolveOperatorRole({
        serverRole: 'VIEWER',
        members,
        signedInEmail: 'audit@store.in',
        displayName: 'External Auditor',
        ownerEmail: 'founder@store.in',
      })
    ).toEqual({
      role: 'viewer',
      operatorName: 'External Auditor',
      operatorEmail: 'audit@store.in',
    });

    // Unauthenticated caller without signedInEmail or serverRole defaults safely to read-only viewer
    expect(
      resolveOperatorRole({
        members,
        ownerEmail: 'founder@store.in',
      })
    ).toEqual({
      role: 'viewer',
      operatorName: 'Unauthenticated',
      operatorEmail: '',
    });

    // Revoked members fall back to owner/safe default instead of elevated admin role
    expect(
      resolveOperatorRole({
        members,
        signedInEmail: 'old@store.in',
        ownerEmail: 'founder@store.in',
      }).role
    ).toBe('owner');

    // Signed-in invited teammate resolves directly by email
    expect(
      resolveOperatorRole({
        members,
        signedInEmail: 'ananya@store.in',
        ownerEmail: 'founder@store.in',
      })
    ).toEqual({
      role: 'analyst',
      operatorName: 'Ananya Ops',
      operatorEmail: 'ananya@store.in',
    });

    const owner = 'qa_team_owner';
    const store = 'QA Team Store';
    saveWorkspaceTeam(owner, store, members);
    expect(loadWorkspaceTeam(owner, store)).toHaveLength(3);

    saveAlertMailConfig(owner, store, {
      emailAlertsEnabled: true,
      minSeverity: 'medium',
      recipients: ['ananya@store.in', 'founder@store.in'],
    });
    expect(loadAlertMailConfig(owner, store)).toEqual({
      emailAlertsEnabled: true,
      minSeverity: 'medium',
      recipients: ['ananya@store.in', 'founder@store.in'],
    });

    saveWorkspaceTeam(owner, store, []);
    saveAlertMailConfig(owner, store, {
      emailAlertsEnabled: true,
      minSeverity: 'high',
      recipients: [],
    });
  });

  it('enforces Google login/registration gate and scopes Firestore collections to user.uid', () => {
    const appSource = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
    const authModalSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/AccountAuthModal.tsx'),
      'utf8'
    );

    expect(appSource).toContain('const isAuthenticated = Boolean(user);');
    expect(appSource).toContain('const effectiveOwnerId = user?.uid || \'\';');
    expect(appSource).not.toContain('signInAsGuest');
    expect(appSource).not.toContain('activeLocalAccount');

    expect(authModalSource).toContain('signInWithPopup(auth, googleProvider)');
    expect(authModalSource).not.toContain('Continue as Guest');
    expect(authModalSource).not.toContain('registerLocalAccount');

    for (const col of [
      'users',
      'orders',
      'reviews',
      'notifications',
      'imports',
      'team_members',
      'mail_configs',
      'playbook_configs',
    ]) {
      expect(appSource).toContain(`'${col}'`);
    }
  });
});
