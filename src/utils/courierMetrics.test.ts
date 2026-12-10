import { describe, expect, it } from 'vitest';
import { analyseCouriers, summariseRtoCost, wilsonInterval } from './courierMetrics';
import { runImportPipeline } from './importPipeline';
import type { NormalizedOrder } from './riskEngine';

function order(i: number, over: Partial<NormalizedOrder>): NormalizedOrder {
  return {
    orderId: `O${i}`,
    orderDate: '2026-10-01',
    customerId: '',
    phone: '',
    address: '',
    pincode: '560001',
    paymentMode: 'COD',
    orderValue: 1000,
    orderStatus: 'Delivered',
    returnFlag: false,
    refundFlag: false,
    returnReason: '',
    ...over,
  };
}

/** n shipments for one courier/pincode with `rto` of them RTO. */
function batch(start: number, n: number, rto: number, over: Partial<NormalizedOrder>): NormalizedOrder[] {
  return Array.from({ length: n }, (_, k) => order(start + k, { ...over, orderStatus: k < rto ? 'RTO' : 'Delivered' }));
}

describe('courier analysis', () => {
  it('imports a shipment CSV without phone, address or customer columns', () => {
    const csv =
      'Order ID,Order Date,Pincode,Payment Mode,Order Value,Status,Courier Name,AWB Number,Shipping Charge,RTO Charge,COD Fee,Attempts\n' +
      'A1,2026-10-01,560001,COD,"₹1,299",RTO,Delhivery ,AWB1,62,55,30,3\n' +
      'A2,2026-10-02,560001,Prepaid,999,Delivered,delhivery,AWB2,58,,,1\n' +
      'A3,2026-10-03,110001,COD,799,Delivered,Blue Dart,AWB3,n/a,,,x\n';
    const res = runImportPipeline(csv);
    expect(res.cleanRows).toHaveLength(3);
    const a1 = res.cleanRows.find((r) => r.orderId === 'A1')!;
    expect(a1.courier).toBe('Delhivery');
    expect(a1.awb).toBe('AWB1');
    expect(a1.forwardFreight).toBe(62);
    expect(a1.returnFreight).toBe(55);
    expect(a1.codCharge).toBe(30);
    expect(a1.deliveryAttempts).toBe(3);
    const a3 = res.cleanRows.find((r) => r.orderId === 'A3')!;
    // Unparseable charges and attempts are left out, never turned into 0.
    expect(a3.forwardFreight).toBeUndefined();
    expect(a3.deliveryAttempts).toBeUndefined();

    const analysis = analyseCouriers(res.cleanRows);
    expect(analysis.hasCourierData).toBe(true);
    const delhivery = analysis.couriers.find((c) => c.courier.toLowerCase() === 'delhivery')!;
    // "Delhivery " and "delhivery" are one courier.
    expect(delhivery.shipments).toBe(2);
    expect(delhivery.rto).toBe(1);
    expect(delhivery.rtoRate).toBe(0.5);
    expect(delhivery.avgAttempts).toBe(2);
    expect(delhivery.recordedRtoCost).toBe(147);
  });

  it('uses resolved shipments as the denominator and skips cancelled orders', () => {
    const orders = [
      order(1, { courier: 'X', orderStatus: 'RTO' }),
      order(2, { courier: 'X', orderStatus: 'Delivered' }),
      order(3, { courier: 'X', orderStatus: 'Returned' }),
      order(4, { courier: 'X', orderStatus: 'In Transit' }),
      order(5, { courier: 'X', orderStatus: 'Cancelled' }),
    ];
    const [x] = analyseCouriers(orders).couriers;
    expect(x.shipments).toBe(4);
    expect(x.resolved).toBe(3);
    expect(x.rtoRate).toBeCloseTo(1 / 3);
  });

  it('compares couriers within a pincode only above the minimum sample', () => {
    const orders = [
      ...batch(0, 100, 10, { courier: 'Good', pincode: '400001' }),
      ...batch(100, 100, 40, { courier: 'Bad', pincode: '400001' }),
      // Too few shipments for a fair comparison.
      ...batch(200, 10, 0, { courier: 'Good', pincode: '500001' }),
      ...batch(210, 10, 9, { courier: 'Bad', pincode: '500001' }),
    ];
    const res = analyseCouriers(orders, { minSample: 30 });
    expect(res.comparisons).toHaveLength(1);
    const [cmp] = res.comparisons;
    expect(cmp.pincode).toBe('400001');
    expect(cmp.best.courier).toBe('Good');
    expect(cmp.worst.courier).toBe('Bad');
    expect(cmp.clearGap).toBe(true);
    // 40 RTOs at Bad vs 10% at Good on 100 shipments -> 30 historical excess.
    expect(cmp.historicalExcessRto).toBe(30);
  });

  it('does not call a gap clear when the intervals overlap', () => {
    const orders = [
      ...batch(0, 30, 6, { courier: 'A', pincode: '600001' }),
      ...batch(30, 30, 8, { courier: 'B', pincode: '600001' }),
    ];
    expect(analyseCouriers(orders, { minSample: 30 }).comparisons[0].clearGap).toBe(false);
  });

  it('keeps recorded costs and labelled estimates apart', () => {
    const orders = [
      order(1, { orderStatus: 'RTO', forwardFreight: 60, returnFreight: 50, codCharge: 25 }),
      order(2, { orderStatus: 'RTO' }),
      order(3, { orderStatus: 'RTO', paymentMode: 'PREPAID' }),
      order(4, { orderStatus: 'Delivered', forwardFreight: 999 }),
    ];
    const none = summariseRtoCost(orders);
    expect(none.recordedTotal).toBe(135);
    expect(none.estimatedTotal).toBe(0);
    expect(none.estimateApplied).toBe(false);

    const est = summariseRtoCost(orders, { forwardFreightPerRto: 70, returnFreightPerRto: 60, codChargePerRto: 30 });
    expect(est.recordedTotal).toBe(135);
    // Orders 2 and 3 lack recorded values: 2x70 + 2x60 + 1x30 (COD fee only on the COD order).
    expect(est.estimatedTotal).toBe(290);
    expect(est.estimateApplied).toBe(true);
    expect(est.rtoShipments).toBe(3);
  });

  it('wilson interval is sane', () => {
    const i = wilsonInterval(10, 100);
    expect(i.low).toBeGreaterThan(0.05);
    expect(i.high).toBeLessThan(0.18);
    expect(wilsonInterval(0, 0)).toEqual({ low: 0, high: 0 });
  });
});

describe('delivery attempt (NDR) analysis', () => {
  it('buckets attempts, computes first-attempt and multi-attempt RTO rates', async () => {
    const { analyseDeliveryAttempts } = await import('./courierMetrics');
    const orders = [
      order(1, { courier: 'A', deliveryAttempts: 1, orderStatus: 'Delivered' }),
      order(2, { courier: 'A', deliveryAttempts: 1, orderStatus: 'Delivered' }),
      order(3, { courier: 'A', deliveryAttempts: 2, orderStatus: 'Delivered' }),
      order(4, { courier: 'A', deliveryAttempts: 3, orderStatus: 'RTO' }),
      order(5, { courier: 'A', deliveryAttempts: 5, orderStatus: 'RTO' }),
      order(6, { courier: 'A', orderStatus: 'RTO' }), // no attempt count: left out
      order(7, { courier: 'A', deliveryAttempts: 1, orderStatus: 'In Transit' }), // unresolved: left out
    ];
    const ndr = analyseDeliveryAttempts(orders);
    expect(ndr.hasAttemptData).toBe(true);
    expect(ndr.resolved).toBe(6);
    expect(ndr.resolvedWithAttempts).toBe(5);
    expect(ndr.buckets.map((b) => b.resolved)).toEqual([2, 1, 1, 1]);
    expect(ndr.buckets[3].rtoRate).toBe(1);
    expect(ndr.multiAttempt).toBe(3);
    expect(ndr.multiAttemptRto).toBe(2);
    const [a] = ndr.couriers;
    expect(a.firstAttemptRate).toBeCloseTo(2 / 5);
    expect(a.multiAttemptRtoRate).toBeCloseTo(2 / 3);
  });

  it('reports no attempt data when the column is absent', async () => {
    const { analyseDeliveryAttempts } = await import('./courierMetrics');
    expect(analyseDeliveryAttempts([order(1, { orderStatus: 'RTO' })]).hasAttemptData).toBe(false);
  });
});
