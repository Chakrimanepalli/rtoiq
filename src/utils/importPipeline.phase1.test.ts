import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { runImportPipeline } from './importPipeline';
import { analyseOrders, isCodPayment } from './riskEngine';
import { ensureTestDataFiles } from '../../scripts/ensureTestData';

describe('Phase 1 — Import Trust & Validation Pipeline (D-01..D-06, D-08, D-20..D-22)', () => {
  const { cleanPath, messyPath } = ensureTestDataFiles();

  it('messy file with dd/mm/yyyy reproduces clean-file order totals and reports exact validation counts', () => {
    const messyCsv = fs.readFileSync(messyPath, 'utf8');
    const pipeline = runImportPipeline(messyCsv, { slashDateFormat: 'dd/mm/yyyy' });
    const result = analyseOrders(pipeline.cleanRows);

    console.log('--- PHASE 1 MESSY CSV REPORT ---', {
      rowsRead: pipeline.report.rowsRead,
      rowsAccepted: pipeline.report.rowsAccepted,
      rowsQuarantined: pipeline.report.rowsQuarantined,
      duplicatesRemoved: pipeline.report.duplicatesRemoved,
      repairedValueCount: pipeline.report.repairedValueCount,
      repairedValueSum: pipeline.report.repairedValueSum,
      rtoAltMappedCount: pipeline.report.rtoAltMappedCount,
      missingCustomerIdCount: pipeline.report.missingCustomerIdCount,
      missingPincodeCount: pipeline.report.missingPincodeCount,
      fiveDigitPincodeCount: pipeline.report.fiveDigitPincodeCount,
      summary: {
        totalOrders: result.summary.totalOrders,
        returnOrders: result.summary.returnOrders,
        refundOrders: result.summary.refundOrders,
        rtoOrders: result.summary.rtoOrders,
        cancelledOrders: result.summary.cancelledOrders,
        deliveredOrders: result.summary.deliveredOrders,
        totalGmv: result.summary.totalGmv,
      },
    });

    expect(pipeline.report.rowsRead).toBe(5030);
    expect(pipeline.report.duplicatesRemoved).toBe(30);
    expect(pipeline.report.rowsAccepted).toBe(5000);
    expect(pipeline.report.rowsQuarantined).toBe(0);
    expect(pipeline.report.repairedValueCount).toBe(20);
    expect(pipeline.report.repairedValueSum).toBe(24480);
    expect(pipeline.report.rtoAltMappedCount).toBe(191);
    expect(pipeline.report.missingCustomerIdCount).toBe(40);
    expect(pipeline.report.missingPincodeCount).toBe(50);
    expect(pipeline.report.fiveDigitPincodeCount).toBe(35);

    expect(result.summary.totalOrders).toBe(5000);
    expect(result.summary.returnOrders).toBe(515);
    expect(result.summary.refundOrders).toBe(581);
    expect(result.summary.rtoOrders).toBe(818);
    expect(result.summary.cancelledOrders).toBe(100);
    expect(result.summary.deliveredOrders).toBe(3567);
    expect(
      result.summary.deliveredOrders +
        result.summary.returnOrders +
        result.summary.rtoOrders +
        result.summary.cancelledOrders
    ).toBe(result.summary.totalOrders);
    expect(result.summary.totalGmv).toBe(5062200);

    // Ensure missing customer_id and invalid pincodes are never grouped under fake 'UNKNOWN' or '000000'
    expect(result.customers.some((c) => c.customerId === 'UNKNOWN' || c.customerId === '')).toBe(
      false
    );
    expect(
      result.pincodes.some(
        (p) => p.pincode === '000000' || p.pincode === 'Unknown' || p.pincode.length !== 6
      )
    ).toBe(false);
  });

  it('clean file results remain unchanged from Phase 0', () => {
    const cleanCsv = fs.readFileSync(path.resolve(cleanPath), 'utf8');
    const pipeline = runImportPipeline(cleanCsv);
    const result = analyseOrders(pipeline.cleanRows);

    expect(result.summary.totalOrders).toBe(5000);
    expect(result.summary.returnOrders).toBe(515);
    expect(result.summary.refundOrders).toBe(581);
    expect(result.summary.rtoOrders).toBe(818);
    expect(result.summary.cancelledOrders).toBe(100);
    expect(result.summary.deliveredOrders).toBe(3567);
    expect(result.summary.totalGmv).toBe(5062200);
    expect(result.customers.length).toBe(3187);
  });

  it('handles edge cases: empty file, non-CSV (.xlsx/.pdf), header-only, missing column, UTF-8 BOM, semicolon delimiter', () => {
    expect(() => runImportPipeline('')).toThrow('This file is empty.');
    expect(() => runImportPipeline('   \n  ')).toThrow('This file is empty.');
    expect(() => runImportPipeline('PK\x03\x04binaryxlsxcontent', {}, 'orders.xlsx')).toThrow(
      'This does not look like a CSV file.'
    );
    expect(() => runImportPipeline('%PDF-1.7 fake pdf content', {}, 'report.csv')).toThrow(
      'This does not look like a CSV file.'
    );

    const headerOnly =
      'order_id,order_date,customer_id,phone,address,pincode,payment_mode,order_value,order_status,return_flag,refund_flag,return_reason\n';
    expect(() => runImportPipeline(headerOnly)).toThrow(
      'CSV contains headers only (0 data rows).'
    );

    const missingCol = 'order_id,order_date,customer_id\nORD1,2026-10-01,C1';
    expect(() => runImportPipeline(missingCol)).toThrow(/Missing required columns/);

    // UTF-8 BOM + semicolon delimiter
    const bomSemiCsv =
      '\uFEFForder_id;order_date;customer_id;phone;address;pincode;payment_mode;order_value;order_status;return_flag;refund_flag;return_reason\n' +
      'ORD_SEMI_1;15/08/2026;C100;+91 98765-43210;12 MG Road;560001;Cashfree;₹1,299;Delivered;no;no;';
    const res = runImportPipeline(bomSemiCsv, { slashDateFormat: 'dd/mm/yyyy' });
    expect(res.report.hadUtf8Bom).toBe(true);
    expect(res.report.delimiterUsed).toBe(';');
    expect(res.cleanRows.length).toBe(1);
    expect(res.cleanRows[0].orderDate).toBe('2026-08-15');
    expect(res.cleanRows[0].orderValue).toBe(1299);
    expect(res.cleanRows[0].paymentMode).toBe('PREPAID');
    expect(isCodPayment(res.cleanRows[0].paymentMode)).toBe(false);
    expect(res.cleanRows[0].phone).toBe('9876543210');
  });

  it('E16: duplicate order_id with conflicting values yields 4 orders and records a conflict warning', () => {
    const e16Csv = [
      'order_id,order_date,customer_id,phone,address,pincode,payment_mode,order_value,order_status,return_flag,refund_flag,return_reason',
      'ORD_E1,2026-09-01,C001,9000000001,10 Main St,560001,COD,1000,Delivered,no,no,',
      'ORD_E2,2026-09-02,C002,9000000002,11 Main St,560001,PREPAID,1500,Delivered,no,no,',
      'ORD_E2,2026-09-02,C002,9000000002,11 Main St,560001,PREPAID,2500,Returned,yes,yes,Size issue',
      'ORD_E3,2026-09-03,C003,9000000003,12 Main St,560001,COD,1200,RTO,no,no,',
      'ORD_E4,2026-09-04,C004,9000000004,13 Main St,560001,UPI,1800,Delivered,no,no,',
    ].join('\n');

    const res = runImportPipeline(e16Csv);
    expect(res.cleanRows.length).toBe(4);
    expect(res.report.duplicatesRemoved).toBe(1);
    expect(res.report.conflictingDuplicates).toBe(1);
    expect(res.report.conflicts[0].orderId).toBe('ORD_E2');
    expect(res.report.conflicts[0].differingFields).toContain('order_value');
    // Earliest valid row stays in the book. The later conflicting copy is reported, not dropped from the id.
    expect(res.cleanRows.find((r) => r.orderId === 'ORD_E2')?.orderValue).toBe(1500);
  });

  it('quarantines 0, negative (-500), and blank order_value; flags >1e7 (99999999) and keeps it in GMV; flags dates in 1990 and 2030; handles mixed-case statuses/payment modes', () => {
    const edgeCsv = [
      'order_id,order_date,customer_id,phone,address,pincode,payment_mode,order_value,order_status,return_flag,refund_flag,return_reason',
      'ORD_ZERO,2026-09-01,C1,9000000001,Addr 1,560001,cod,0,Delivered,no,no,',
      'ORD_NEG,2026-09-01,C1,9000000001,Addr 1,560001,Cod,-500,Delivered,no,no,',
      'ORD_BLANK,2026-09-01,C1,9000000001,Addr 1,560001,COD,,Delivered,no,no,',
      'ORD_HUGE,2026-09-01,C1,9000000001,Addr 1,560001,Cashfree,99999999,rto,no,no,',
      'ORD_1990,1990-05-10,C2,9000000002,Addr 2,560001,cod,1200,Delivered,no,no,',
      'ORD_2030,2030-01-15,C3,9000000003,Addr 3,560001,Cod,800,Lost in transit,no,no,',
    ].join('\n');

    const res = runImportPipeline(edgeCsv);
    expect(res.report.rowsQuarantined).toBe(3); // 0, -500, blank
    expect(res.report.rowsAccepted).toBe(3); // ORD_HUGE, ORD_1990, ORD_2030
    expect(res.report.highValueExclusionCount).toBe(1);
    expect(res.report.highValueExclusionSum).toBe(99999999);
    expect(res.report.beforeYear2000Count).toBe(1);
    expect(res.report.futureDateCount).toBe(1);
    expect(res.report.outOfRangeDateCount).toBe(2);

    const analysis = analyseOrders(res.cleanRows);
    expect(analysis.summary.totalOrders).toBe(3);
    expect(analysis.summary.excludedHighValueOrders).toBe(1);
    // GMV includes 99,999,999 plus 1200 + 800. The crore-plus order is flagged, not deleted.
    expect(analysis.summary.totalGmv).toBe(100001999);
    expect(analysis.orders.find((o) => o.orderId === 'ORD_HUGE')?.orderValue).toBe(99999999);
    expect(analysis.orders.find((o) => o.orderId === 'ORD_HUGE')?.highValueFlag).toBe(true);
    // Cashfree mapped to PREPAID, cod/Cod mapped to COD
    expect(analysis.summary.codOrders).toBe(2);
    expect(analysis.summary.rtoOrders).toBe(2); // 'rto' + 'Lost in transit'
  });
});
