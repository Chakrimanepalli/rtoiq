import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  buildSampleWebhookPayload,
  normalizeDelhiveryWebhook,
  normalizeShiprocketWebhook,
  normalizeShopifyOrder,
  normalizeWooCommerceOrder,
  verifyHmacSha256Base64,
  verifySharedToken,
} from './connectors';

describe('Server Store & Courier NDR Connectors', () => {
  it('normalizes Shopify Admin & webhook order payloads cleanly', () => {
    const shopifyRaw = buildSampleWebhookPayload('shopify');
    const normalized = normalizeShopifyOrder(shopifyRaw);
    expect(normalized.orderId).toBe('SHP-9401');
    expect(normalized.paymentMode).toBe('COD');
    expect(normalized.orderValue).toBe(2499);
    expect(normalized.phone).toBe('9820112233');
    expect(normalized.pincode).toBe('560001');
    expect(normalized.orderStatus).toBe('Delivered');
  });

  it('normalizes WooCommerce REST v3 & failed COD webhook payloads cleanly', () => {
    const wcRaw = buildSampleWebhookPayload('woocommerce');
    const normalized = normalizeWooCommerceOrder(wcRaw);
    expect(normalized.orderId).toBe('WC-7128');
    expect(normalized.paymentMode).toBe('COD');
    expect(normalized.orderValue).toBe(1890);
    expect(normalized.orderStatus).toBe('RTO');
    expect(normalized.pincode).toBe('400001');
  });

  it('normalizes Shiprocket & Delhivery NDR/RTO webhooks with reason preservation', () => {
    const sr = normalizeShiprocketWebhook(buildSampleWebhookPayload('shiprocket'));
    expect(sr.orderId).toBe('SR-NDR-501');
    expect(sr.orderStatus).toBe('RTO');
    expect(sr.paymentMode).toBe('COD');
    expect(sr.orderValue).toBe(2150);
    expect(sr.returnReason).toContain('refused doorstep COD');
    expect(sr.trackingNumber).toBe('SR1900283741');

    const dlv = normalizeDelhiveryWebhook(buildSampleWebhookPayload('delhivery'));
    expect(dlv.orderId).toBe('DLV-NDR-802');
    expect(dlv.orderStatus).toBe('RTO');
    expect(dlv.paymentMode).toBe('COD');
    expect(dlv.orderValue).toBe(2799);
    expect(dlv.returnReason).toContain('3rd delivery attempt failed');
    expect(dlv.pincode).toBe('122001');
  });

  it('validates Shopify/WooCommerce HMAC-SHA256 signatures and courier bearer tokens', () => {
    const rawBuf = Buffer.from(JSON.stringify({ id: 123, status: 'completed' }), 'utf8');
    const secret = 'whsec_test_secret_123';
    const validHmac = crypto.createHmac('sha256', secret).update(rawBuf).digest('base64');

    expect(verifyHmacSha256Base64(rawBuf, validHmac, secret)).toBe(true);
    expect(verifyHmacSha256Base64(rawBuf, 'invalid_sig', secret)).toBe(false);
    expect(verifyHmacSha256Base64(rawBuf, validHmac, 'wrong_secret')).toBe(false);

    expect(verifySharedToken('Bearer sr_live_token_99', 'sr_live_token_99')).toBe(true);
    expect(verifySharedToken('sr_live_token_99', 'sr_live_token_99')).toBe(true);
    expect(verifySharedToken('wrong_token', 'sr_live_token_99')).toBe(false);
  });
});
