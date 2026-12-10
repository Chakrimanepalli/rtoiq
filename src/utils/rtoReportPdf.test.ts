import { describe, expect, it } from 'vitest';
import { buildRtoReportSections } from './rtoReportPdf';
import { analyseOrders, type NormalizedOrder } from './riskEngine';

function o(i: number, over: Partial<NormalizedOrder>): NormalizedOrder {
  return {
    orderId: `R${i}`, orderDate: '2026-10-01', customerId: '', phone: '', address: '', pincode: '560001',
    paymentMode: 'COD', orderValue: 500, orderStatus: 'Delivered', returnFlag: false, refundFlag: false,
    returnReason: '', ...over,
  };
}

describe('RTO report sections', () => {
  it('includes courier, NDR and cost sections only when the data has them', () => {
    const plain = [o(1, {}), o(2, { orderStatus: 'RTO' })];
    const plainTitles = buildRtoReportSections(plain, analyseOrders(plain).summary, []).map((s) => s.title);
    expect(plainTitles).toContain('Summary');
    expect(plainTitles).toContain('RTO cost');
    expect(plainTitles).not.toContain('RTO rate by courier');
    expect(plainTitles).not.toContain('Delivery attempts (NDR)');

    const rich = [
      o(1, { courier: 'A', deliveryAttempts: 1 }),
      o(2, { courier: 'A', deliveryAttempts: 3, orderStatus: 'RTO', returnFreight: 55 }),
    ];
    const sections = buildRtoReportSections(rich, analyseOrders(rich).summary, [], { forwardFreightPerRto: 60 });
    const titles = sections.map((s) => s.title);
    expect(titles).toContain('RTO rate by courier');
    expect(titles).toContain('Delivery attempts (NDR)');
    const cost = sections.find((s) => s.title === 'RTO cost')!;
    expect(cost.body.some((r) => r[0].startsWith('ESTIMATE'))).toBe(true);
    expect(cost.body.find((r) => r[0] === 'Recorded total')![1]).toBe('Rs. 55');
    // No ₹ glyph: Helvetica cannot draw it.
    expect(JSON.stringify(sections)).not.toContain('₹');
  });
});
