import crypto from 'node:crypto';

export type ConnectorSource = 'shopify' | 'woocommerce' | 'shiprocket' | 'delhivery';

export interface CanonicalOrderPayload {
  orderId: string;
  orderDate: string;
  customerId: string;
  phone: string;
  address: string;
  pincode: string;
  paymentMode: 'COD' | 'PREPAID';
  orderValue: number;
  orderStatus: 'Delivered' | 'Returned' | 'RTO' | 'Cancelled';
  returnFlag: boolean;
  refundFlag: boolean;
  returnReason: string;
  source?: ConnectorSource;
  trackingNumber?: string;
}

export interface WebhookEventRecord {
  eventId: string;
  source: ConnectorSource;
  topic: string;
  receivedAt: string;
  verified: boolean;
  signatureNote: string;
  ordersProcessed: number;
  summary: string;
  orders: CanonicalOrderPayload[];
}

function clampText(value: unknown, maxLen: number, fallback = ''): string {
  const s = String(value ?? '').trim();
  if (!s) return fallback;
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function cleanOrderId(value: unknown, fallbackPrefix: string): string {
  const cleaned = String(value ?? '')
    .trim()
    .replace(/^#/, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (cleaned) return cleaned.slice(0, 64);
  return `${fallbackPrefix}-${Date.now().toString(36).toUpperCase()}`;
}

function normalizePhoneDigits(value: unknown): string {
  const digits = String(value ?? '').replace(/\D/g, '');
  if (digits.length > 10 && (digits.startsWith('91') || digits.startsWith('0'))) {
    return digits.slice(-10);
  }
  return digits.slice(0, 20);
}

function normalizeIsoDate(value: unknown): string {
  const raw = String(value ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) {
    return raw.slice(0, 10);
  }
  const parsed = new Date(raw);
  if (raw && !Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return new Date().toISOString().slice(0, 10);
}

function parseNumericAmount(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.max(0, Number(value.toFixed(2)));
  }
  const cleaned = String(value ?? '').replace(/[^0-9.-]/g, '');
  const num = Number(cleaned);
  return Number.isFinite(num) && num >= 0 ? Number(num.toFixed(2)) : 0;
}

function joinAddress(parts: unknown[]): string {
  return parts
    .map((p) => String(p ?? '').trim())
    .filter(Boolean)
    .join(', ')
    .toLowerCase()
    .slice(0, 200);
}

export function verifyHmacSha256Base64(
  rawBody: Buffer,
  headerSignature: string | undefined,
  secret: string
): boolean {
  if (!secret || !headerSignature) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('base64');
  const actualBuf = Buffer.from(headerSignature.trim(), 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export function verifySharedToken(
  providedToken: string | undefined,
  expectedToken: string
): boolean {
  if (!expectedToken || !providedToken) return false;
  const cleanProvided = providedToken.replace(/^Bearer\s+/i, '').trim();
  const h1 = crypto.createHash('sha256').update(cleanProvided).digest();
  const h2 = crypto.createHash('sha256').update(expectedToken.trim()).digest();
  return crypto.timingSafeEqual(h1, h2);
}

export function normalizeShopifyOrder(raw: Record<string, unknown>): CanonicalOrderPayload {
  const customerObj = (raw.customer as Record<string, unknown> | undefined) || {};
  const shipObj =
    (raw.shipping_address as Record<string, unknown> | undefined) ||
    (raw.billing_address as Record<string, unknown> | undefined) ||
    {};

  const gatewayList = Array.isArray(raw.payment_gateway_names)
    ? raw.payment_gateway_names.map((g) => String(g).toLowerCase())
    : [String(raw.gateway ?? '').toLowerCase()];

  const finStatus = String(raw.financial_status ?? '').toLowerCase();
  const isCod =
    gatewayList.some((g) => g.includes('cod') || g.includes('cash on delivery')) ||
    finStatus === 'pending';

  const refunds = Array.isArray(raw.refunds) ? raw.refunds : [];
  const tags = String(raw.tags ?? '').toLowerCase();
  const cancelReason = String(raw.cancel_reason ?? '').trim();
  const hasRtoTag = tags.includes('rto') || tags.includes('undelivered');

  let orderStatus: CanonicalOrderPayload['orderStatus'] = 'Delivered';
  let returnFlag = false;
  let refundFlag = finStatus === 'refunded' || finStatus === 'partially_refunded' || refunds.length > 0;
  let returnReason = '';

  if (hasRtoTag) {
    orderStatus = 'RTO';
    returnReason = 'Courier RTO tag';
  } else if (refunds.length > 0 || finStatus === 'refunded') {
    orderStatus = 'Returned';
    returnFlag = true;
    refundFlag = true;
    returnReason = clampText(cancelReason || 'Shopify refund recorded', 120);
  } else if (raw.cancelled_at) {
    orderStatus = 'Cancelled';
    returnReason = clampText(cancelReason || 'Cancelled in Shopify', 120);
  }

  const rawCustomerName = [customerObj.first_name, customerObj.last_name]
    .filter(Boolean)
    .join(' ')
    .trim();
  const customerId = clampText(
    customerObj.id
      ? `SHP-${customerObj.id}`
      : rawCustomerName || customerObj.email || 'GUEST-SHP',
    64,
    'GUEST-SHP'
  );

  return {
    orderId: cleanOrderId(raw.name ?? raw.order_number ?? raw.id, 'SHP'),
    orderDate: normalizeIsoDate(raw.created_at ?? raw.processed_at),
    customerId,
    phone: normalizePhoneDigits(shipObj.phone ?? customerObj.phone ?? raw.phone),
    address: joinAddress([shipObj.address1, shipObj.address2, shipObj.city, shipObj.province]),
    pincode: clampText(shipObj.zip, 20),
    paymentMode: isCod ? 'COD' : 'PREPAID',
    orderValue: parseNumericAmount(raw.total_price ?? raw.current_total_price),
    orderStatus,
    returnFlag,
    refundFlag,
    returnReason,
    source: 'shopify',
  };
}

export function normalizeWooCommerceOrder(raw: Record<string, unknown>): CanonicalOrderPayload {
  const billing = (raw.billing as Record<string, unknown> | undefined) || {};
  const shipping = (raw.shipping as Record<string, unknown> | undefined) || {};

  const payMethod = String(raw.payment_method ?? '').toLowerCase();
  const payTitle = String(raw.payment_method_title ?? '').toLowerCase();
  const isCod =
    payMethod === 'cod' ||
    payMethod.includes('cash') ||
    payTitle.includes('cash on delivery') ||
    payTitle.includes('cod');

  const wcStatus = String(raw.status ?? '').toLowerCase();
  const refunds = Array.isArray(raw.refunds) ? raw.refunds : [];

  let orderStatus: CanonicalOrderPayload['orderStatus'] = 'Delivered';
  let returnFlag = false;
  let refundFlag = refunds.length > 0 || wcStatus === 'refunded';
  let returnReason = '';

  if (wcStatus === 'refunded' || refunds.length > 0) {
    orderStatus = 'Returned';
    returnFlag = true;
    refundFlag = true;
    returnReason = 'WooCommerce refund';
  } else if (wcStatus === 'cancelled') {
    orderStatus = 'Cancelled';
    returnReason = 'Cancelled in WooCommerce';
  } else if (wcStatus === 'failed' && isCod) {
    orderStatus = 'RTO';
    returnReason = 'Failed COD delivery';
  }

  const fullName = [
    shipping.first_name || billing.first_name,
    shipping.last_name || billing.last_name,
  ]
    .filter(Boolean)
    .join(' ')
    .trim();

  const customerId = clampText(
    raw.customer_id && Number(raw.customer_id) > 0
      ? `WC-${raw.customer_id}`
      : fullName || billing.email || 'GUEST-WC',
    64,
    'GUEST-WC'
  );

  return {
    orderId: cleanOrderId(raw.number ?? raw.id, 'WC'),
    orderDate: normalizeIsoDate(raw.date_created ?? raw.date_created_gmt),
    customerId,
    phone: normalizePhoneDigits(shipping.phone ?? billing.phone),
    address: joinAddress([
      shipping.address_1 || billing.address_1,
      shipping.address_2 || billing.address_2,
      shipping.city || billing.city,
    ]),
    pincode: clampText(shipping.postcode || billing.postcode, 20),
    paymentMode: isCod ? 'COD' : 'PREPAID',
    orderValue: parseNumericAmount(raw.total),
    orderStatus,
    returnFlag,
    refundFlag,
    returnReason,
    source: 'woocommerce',
  };
}

export function normalizeShiprocketWebhook(raw: Record<string, unknown>): CanonicalOrderPayload {
  const statusText = String(
    raw.current_status ?? raw.shipment_status ?? raw.status ?? ''
  ).toUpperCase();
  const ndrReason = clampText(
    raw.ndr_reason ?? raw.courier_remarks ?? raw.reason ?? raw.comment,
    120
  );

  let orderStatus: CanonicalOrderPayload['orderStatus'] = 'Delivered';
  let returnFlag = false;
  let refundFlag = false;

  if (
    statusText.includes('RTO') ||
    statusText.includes('NDR') ||
    statusText.includes('UNDELIVERED') ||
    statusText.includes('FAILED DELIVERY') ||
    statusText.includes('LOST')
  ) {
    orderStatus = 'RTO';
  } else if (statusText.includes('RETURN')) {
    orderStatus = 'Returned';
    returnFlag = true;
  } else if (statusText.includes('CANCEL')) {
    orderStatus = 'Cancelled';
  }

  const payRaw = String(raw.payment_method ?? raw.order_type ?? '').toUpperCase();
  const codAmt = parseNumericAmount(raw.cod_amount ?? raw.collectable_amount);
  const totalAmt = parseNumericAmount(
    raw.total_amount ?? raw.order_amount ?? raw.cod_amount ?? raw.invoice_value
  );
  const isCod = payRaw.includes('COD') || payRaw.includes('CASH') || codAmt > 0;

  return {
    orderId: cleanOrderId(raw.order_id ?? raw.channel_order_id ?? raw.awb, 'SR'),
    orderDate: normalizeIsoDate(
      raw.current_timestamp ?? raw.event_time ?? raw.order_date
    ),
    customerId: clampText(
      raw.customer_id ?? raw.customer_name ?? raw.customer_email ?? raw.customer_phone,
      64,
      'SR-BUYER'
    ),
    phone: normalizePhoneDigits(raw.customer_phone ?? raw.phone),
    address: joinAddress([raw.customer_address, raw.customer_city, raw.customer_state]),
    pincode: clampText(raw.pincode ?? raw.delivery_pincode, 20),
    paymentMode: isCod ? 'COD' : 'PREPAID',
    orderValue: totalAmt,
    orderStatus,
    returnFlag,
    refundFlag,
    returnReason: ndrReason || (orderStatus === 'RTO' ? statusText : ''),
    source: 'shiprocket',
    trackingNumber: clampText(raw.awb ?? raw.awb_code, 64),
  };
}

export function normalizeDelhiveryWebhook(raw: Record<string, unknown>): CanonicalOrderPayload {
  const shipment = (raw.Shipment as Record<string, unknown> | undefined) || raw;
  const statusObj = (shipment.Status as Record<string, unknown> | undefined) || {};
  const consignee = (shipment.Consignee as Record<string, unknown> | undefined) || {};

  const statusType = String(statusObj.StatusType ?? shipment.StatusType ?? '').toUpperCase();
  const statusStr = String(statusObj.Status ?? shipment.Status ?? '').toUpperCase();
  const instructions = clampText(
    statusObj.Instructions ?? shipment.Instructions ?? statusObj.NSLCode ?? shipment.NSLCode,
    120
  );

  let orderStatus: CanonicalOrderPayload['orderStatus'] = 'Delivered';
  let returnFlag = false;
  if (
    statusType === 'RT' ||
    statusType === 'RTO' ||
    statusStr.includes('RTO') ||
    statusStr.includes('UNDELIVERED') ||
    statusStr.includes('NDR') ||
    statusStr.includes('NOT ATTEMPTED') ||
    statusStr.includes('REFUSED')
  ) {
    orderStatus = 'RTO';
  } else if (statusStr.includes('CANCEL')) {
    orderStatus = 'Cancelled';
  } else if (statusStr.includes('RETURN')) {
    orderStatus = 'Returned';
    returnFlag = true;
  }

  const orderType = String(shipment.OrderType ?? shipment.PaymentType ?? '').toUpperCase();
  const codAmt = parseNumericAmount(shipment.CODAmount ?? shipment.CollectableAmount);
  const totalAmt = parseNumericAmount(
    shipment.InvoiceAmount ?? shipment.TotalAmount ?? shipment.CODAmount
  );
  const isCod = orderType === 'COD' || codAmt > 0;

  return {
    orderId: cleanOrderId(
      shipment.ReferenceNo ?? shipment.OrderID ?? shipment.Waybill ?? shipment.AWB,
      'DLV'
    ),
    orderDate: normalizeIsoDate(
      statusObj.StatusDateTime ?? shipment.StatusDateTime ?? shipment.PickUpDate
    ),
    customerId: clampText(
      consignee.Name ?? shipment.CustomerID ?? consignee.Telephone1,
      64,
      'DLV-BUYER'
    ),
    phone: normalizePhoneDigits(consignee.Telephone1 ?? consignee.Phone ?? shipment.Phone),
    address: joinAddress([
      consignee.Address1,
      consignee.Address2,
      consignee.City,
      consignee.State,
    ]),
    pincode: clampText(consignee.PinCode ?? shipment.PinCode, 20),
    paymentMode: isCod ? 'COD' : 'PREPAID',
    orderValue: totalAmt,
    orderStatus,
    returnFlag,
    refundFlag: false,
    returnReason: instructions || (orderStatus === 'RTO' ? statusStr : ''),
    source: 'delhivery',
    trackingNumber: clampText(shipment.Waybill ?? shipment.AWB, 64),
  };
}

export function normalizeWebhookBySource(
  source: ConnectorSource,
  body: unknown
): CanonicalOrderPayload[] {
  const items = Array.isArray(body) ? body : [body];
  const validItems = items.filter(
    (item): item is Record<string, unknown> => Boolean(item && typeof item === 'object')
  );
  return validItems.map((item) => {
    switch (source) {
      case 'shopify':
        return normalizeShopifyOrder(item);
      case 'woocommerce':
        return normalizeWooCommerceOrder(item);
      case 'shiprocket':
        return normalizeShiprocketWebhook(item);
      case 'delhivery':
        return normalizeDelhiveryWebhook(item);
    }
  });
}

export function buildSampleWebhookPayload(source: ConnectorSource): Record<string, unknown> {
  const today = new Date().toISOString().slice(0, 10);
  switch (source) {
    case 'shopify':
      return {
        id: 89412031,
        name: 'SHP-9401',
        created_at: `${today}T09:15:00+05:30`,
        financial_status: 'pending',
        gateway: 'cash_on_delivery',
        payment_gateway_names: ['Cash on Delivery (COD)'],
        total_price: '2499.00',
        fulfillment_status: 'fulfilled',
        tags: 'cod-high-value',
        customer: {
          id: 44102,
          first_name: 'Rohan',
          last_name: 'Mehta',
          email: 'rohan.m@example.in',
        },
        shipping_address: {
          phone: '+91 9820112233',
          address1: '12 Lake Road, Indiranagar',
          city: 'Bengaluru',
          zip: '560001',
        },
        refunds: [],
      };
    case 'woocommerce':
      return {
        id: 7128,
        number: 'WC-7128',
        date_created: `${today}T10:20:00`,
        payment_method: 'cod',
        payment_method_title: 'Cash on delivery',
        total: '1890.00',
        status: 'failed',
        customer_id: 908,
        billing: {
          first_name: 'Sneha',
          last_name: 'Kapoor',
          phone: '9820445566',
          address_1: '44 Park Street',
          city: 'Mumbai',
          postcode: '400001',
        },
        refunds: [],
      };
    case 'shiprocket':
      return {
        order_id: 'SR-NDR-501',
        awb: 'SR1900283741',
        current_status: 'NDR - RTO INITIATED',
        shipment_status: 'RTO Initiated',
        ndr_reason: 'Customer refused doorstep COD verification',
        current_timestamp: `${today} 11:45:00`,
        customer_id: 'CUST-SR-501',
        customer_phone: '9811002299',
        customer_address: '19 Link Road, Andheri West',
        pincode: '400053',
        payment_method: 'COD',
        cod_amount: 2150,
        total_amount: 2150,
      };
    case 'delhivery':
      return {
        Shipment: {
          Waybill: 'DLV771290441',
          ReferenceNo: 'DLV-NDR-802',
          OrderType: 'COD',
          CODAmount: 2799,
          InvoiceAmount: 2799,
          Status: {
            Status: 'Undelivered',
            StatusType: 'RT',
            Instructions: 'Consignee unavailable - 3rd delivery attempt failed',
            NSLCode: 'EOD-74',
            StatusDateTime: `${today}T12:10:00`,
          },
          Consignee: {
            Name: 'CUST-DLV-802',
            Telephone1: '9833110044',
            Address1: '88 MG Road, Sector 14',
            City: 'Gurugram',
            PinCode: '122001',
          },
        },
      };
  }
}
