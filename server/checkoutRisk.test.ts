import { describe, expect, it } from 'vitest';
import { evaluateCheckoutRisk } from './checkoutRisk.ts';
import type { CanonicalOrderPayload } from './connectors.ts';

function makeOrder(overrides: Partial<CanonicalOrderPayload>): CanonicalOrderPayload {
  return {
    orderId: 'ORD-100',
    orderDate: '2026-01-10',
    customerId: 'CUST-1',
    phone: '9820112233',
    address: '12 lake road, indiranagar, bengaluru',
    pincode: '560001',
    paymentMode: 'COD',
    orderValue: 1500,
    orderStatus: 'Delivered',
    returnFlag: false,
    refundFlag: false,
    returnReason: '',
    ...overrides,
  };
}

describe('Pre-Dispatch Checkout Risk Decision Engine', () => {
  it('allows prepaid orders cleanly even for new buyers', () => {
    const res = evaluateCheckoutRisk(
      {
        customerId: 'NEW-PREPAID',
        phone: '9999988888',
        pincode: '560001',
        paymentMode: 'PREPAID',
        orderValue: 4500,
      },
      []
    );
    expect(res.decision).toBe('ALLOW_COD');
    expect(res.score).toBe(0);
    expect(res.riskBand).toBe('Low');
  });

  it('requires prepaid when customer shares phone/address with a prior return/RTO ring', () => {
    const ledger: CanonicalOrderPayload[] = [
      makeOrder({
        orderId: 'ORD-1',
        customerId: 'CUST-ABUSER',
        phone: '9811122233',
        orderStatus: 'RTO',
      }),
    ];
    const res = evaluateCheckoutRisk(
      {
        customerId: 'CUST-ALT-ACCOUNT',
        phone: '+91 9811122233',
        pincode: '560001',
        paymentMode: 'COD',
        orderValue: 1200,
      },
      ledger
    );
    expect(res.decision).toBe('REQUIRE_PREPAID');
    expect(res.score).toBeGreaterThanOrEqual(40);
    expect(res.matchedRingAccounts).toContain('CUST-ABUSER');
  });

  it('requires WhatsApp verification for high-value COD orders on clean new accounts', () => {
    const res = evaluateCheckoutRisk(
      {
        customerId: 'CUST-FIRST',
        phone: '9876543210',
        pincode: '400001',
        paymentMode: 'COD',
        orderValue: 3500,
        highCodVerifyAmount: 2500,
      },
      []
    );
    expect(res.decision).toBe('VERIFY_WHATSAPP');
    expect(res.reasons.some((r) => r.includes('High-ticket COD'))).toBe(true);
  });

  it('flags reliable high-RTO zones (>= 30 orders) and ignores tiny <30 order zones', () => {
    const smallZoneLedger: CanonicalOrderPayload[] = [
      makeOrder({ orderId: 'S1', customerId: 'C1', pincode: '999001', orderStatus: 'RTO' }),
      makeOrder({ orderId: 'S2', customerId: 'C2', pincode: '999001', orderStatus: 'RTO' }),
    ];
    const smallRes = evaluateCheckoutRisk(
      { customerId: 'C-NEW', pincode: '999001', paymentMode: 'COD', orderValue: 900 },
      smallZoneLedger
    );
    expect(smallRes.zoneStats.sampleReliable).toBe(false);
    expect(smallRes.decision).toBe('ALLOW_COD');

    const reliableZoneLedger: CanonicalOrderPayload[] = Array.from({ length: 32 }, (_, idx) =>
      makeOrder({
        orderId: `Z-${idx}`,
        customerId: `CZ-${idx}`,
        phone: `90000000${String(idx).padStart(2, '0')}`,
        pincode: '530003',
        orderStatus: idx < 10 ? 'RTO' : 'Delivered',
      })
    );
    const largeRes = evaluateCheckoutRisk(
      {
        customerId: 'CZ-NEW',
        phone: '9111111111',
        pincode: '530003',
        paymentMode: 'COD',
        orderValue: 2600,
        rtoAlertThreshold: 20,
      },
      reliableZoneLedger
    );
    expect(largeRes.zoneStats.sampleReliable).toBe(true);
    expect(largeRes.zoneStats.rtoRatePct).toBeGreaterThanOrEqual(20);
    expect(largeRes.decision).toBe('REQUIRE_PREPAID');
  });
});
