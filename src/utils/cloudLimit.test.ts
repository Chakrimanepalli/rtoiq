import { describe, expect, it } from 'vitest';
import { MAX_CLOUD_ORDERS_PER_ACCOUNT, prepareCloudOrderSync } from './persistence';

const makeOrders = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    orderId: `L${i}`,
    orderDate: '2026-01-02',
    customerId: `C${i}`,
    phone: '9000000000',
    address: 'Main Street',
    pincode: '560001',
    paymentMode: 'COD',
    orderValue: 1500,
    orderStatus: 'Delivered',
    returnFlag: false,
    refundFlag: false,
    returnReason: '',
  }));

describe('per-account cloud order limit', () => {
  it('stops at the limit and reports the overflow instead of writing it', () => {
    const sync = prepareCloudOrderSync('owner_1', makeOrders(MAX_CLOUD_ORDERS_PER_ACCOUNT + 5) as never);
    expect(sync.payloads).toHaveLength(MAX_CLOUD_ORDERS_PER_ACCOUNT);
    expect(sync.skipped).toHaveLength(5);
    expect(sync.skipped[0].reason).toContain('limit');
  });

  it('can be switched off when reading back existing cloud rows', () => {
    const sync = prepareCloudOrderSync('owner_1', makeOrders(MAX_CLOUD_ORDERS_PER_ACCOUNT + 5) as never, {
      enforceLimit: false,
    });
    expect(sync.payloads).toHaveLength(MAX_CLOUD_ORDERS_PER_ACCOUNT + 5);
  });
});
