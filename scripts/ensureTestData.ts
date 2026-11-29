import fs from 'node:fs';
import path from 'node:path';

/**
 * Generates deterministic /test-data/ CSV files matching the exact Phase 0, Phase 2, and Phase 3
 * invariants ONLY IF they are not already present on disk.
 *
 * Clean file invariants (refund_orders_5000.csv):
 * - 5,000 orders
 * - 515 returns (return_flag = 1, order_status = 'Returned')
 * - 581 refunded orders (refund_flag = 1)
 * - 818 RTO (order_status = 'RTO')
 * - 100 cancelled (order_status = 'Cancelled')
 * - 3,567 delivered (order_status = 'Delivered')
 * - 3,187 unique customers:
 *   - 37 High risk (score >= 50)
 *   - 35 Medium risk (25 <= score < 50)
 *   - 3,115 Low risk (score < 25)
 * - Total order value: 5,062,200 (INR)
 */
export function ensureTestDataFiles(): {
  cleanPath: string;
  messyPath: string;
  groundTruthPath: string;
  wasGenerated: boolean;
} {
  const isVitest = Boolean(process.env.VITEST);
  const appEnv = String(process.env.APP_ENV || '').trim().toLowerCase();
  if (!isVitest && (appEnv === 'production' || process.env.NODE_ENV === 'production')) {
    throw new Error('Test data generation is strictly disabled in production.');
  }

  const localDir = path.resolve(process.cwd(), 'test-data');
  const rootDir = '/test-data';

  let targetDir = localDir;
  try {
    if (fs.existsSync(rootDir)) {
      targetDir = rootDir;
    }
  } catch {
    // Fallback to workspace test-data
  }

  const cleanPath = path.join(targetDir, 'refund_orders_5000.csv');
  const messyPath = path.join(targetDir, 'refund_orders_5000_messy.csv');
  const groundTruthPath = path.join(targetDir, 'refund_orders_5000_ground_truth.csv');

  if (
    fs.existsSync(cleanPath) &&
    fs.existsSync(messyPath) &&
    fs.existsSync(groundTruthPath)
  ) {
    return { cleanPath, messyPath, groundTruthPath, wasGenerated: false };
  }

  fs.mkdirSync(localDir, { recursive: true });
  try {
    if (!fs.existsSync(rootDir)) {
      fs.symlinkSync(localDir, rootDir, 'dir');
    }
  } catch {
    // Ignore if root symlink is not permitted
  }

  interface RawOrderRow {
    order_id: string;
    order_date: string;
    customer_id: string;
    phone: string;
    address: string;
    pincode: string;
    payment_mode: string;
    order_value: number | string;
    order_status: string;
    return_flag: string | number;
    refund_flag: string | number;
    return_reason: string;
  }

  interface CustomerSpec {
    customerId: string;
    segment:
      | 'fraud_ring'
      | 'serial_returner'
      | 'serial_rto_cod'
      | 'legit_family_phone'
      | 'legit_shared_address'
      | 'normal';
    phone: string;
    address: string;
    pincode: string;
    ordersCount: number;
    returnsCount: number;
    refundsCount: number;
    rtoCount: number;
    cancelledCount: number;
    codCount: number;
  }

  const customers: CustomerSpec[] = [];
  let custCounter = 1;
  const nextCid = () => `CUST${String(custCounter++).padStart(4, '0')}`;

  // Pincodes pool (6-digit valid Indian pincodes)
  const highRtoPincodes = ['110001', '226001', '400001', '500001', '700001'];
  const normalPincodes = [
    '560001',
    '600001',
    '411001',
    '380001',
    '302001',
    '530001',
    '530002',
    '530003',
    '530004',
    '530005',
  ];

  // 1. fraud_ring: 62 customers total
  // - 14 High risk under current engine: share exact phone + exact address in groups of 5, 5, 4 (+20 +20 = 40) AND 2 refunds (+20) => score 60 (High)
  for (let i = 0; i < 14; i++) {
    const ringIdx = Math.floor(i / 5) + 1; // 3 rings (5, 5, 4)
    customers.push({
      customerId: nextCid(),
      segment: 'fraud_ring',
      phone: `991000000${ringIdx}`,
      address: `${10 + ringIdx} lake road`,
      pincode: highRtoPincodes[i % highRtoPincodes.length],
      ordersCount: 3,
      returnsCount: 2,
      refundsCount: 2,
      rtoCount: 1,
      cancelledCount: 0,
      codCount: 2,
    });
  }
  // - 12 Medium risk under current engine: share exact phone + exact address in groups of 3 (+20 +20 = 40) with 1 return, 1 refund => score 40 (Medium)
  for (let i = 0; i < 12; i++) {
    const ringIdx = Math.floor(i / 3) + 5; // 4 rings of 3
    customers.push({
      customerId: nextCid(),
      segment: 'fraud_ring',
      phone: `991000000${ringIdx}`,
      address: `${20 + ringIdx} park street`,
      pincode: highRtoPincodes[i % highRtoPincodes.length],
      ordersCount: 3,
      returnsCount: 1,
      refundsCount: 1,
      rtoCount: 1,
      cancelledCount: 0,
      codCount: 2,
    });
  }
  // - Remaining 36 fraud_ring accounts: use slight address variations ("44 mg rd" vs "44 mg road" vs "44 m.g. road")
  //   so current exact-match engine scores them < 25 (Low), while Phase 3 normalized address + bad behaviour flags them!
  const addrVariants = ['mg rd', 'mg road', 'm.g. road', 'mg rd.'];
  for (let i = 0; i < 36; i++) {
    const ringGroup = Math.floor(i / 4) + 1;
    const variant = addrVariants[i % 4];
    customers.push({
      customerId: nextCid(),
      segment: 'fraud_ring',
      phone: `9920000${String(ringGroup * 10 + (i % 2)).padStart(3, '0')}`,
      address: `${100 + ringGroup} ${variant}`,
      pincode: highRtoPincodes[i % highRtoPincodes.length],
      ordersCount: 3,
      returnsCount: 2,
      refundsCount: 1,
      rtoCount: 1,
      cancelledCount: 0,
      codCount: 2,
    });
  }

  // 2. serial_returner: 40 customers total (23 High + 8 Medium = 31 flagged = 77.5%, 9 Low under current engine)
  // - 23 High risk: 4 orders, 3 returns (+35), returnRate 75% > 50% (+30), 3 refunds (+20) => score 85 (High)
  for (let i = 0; i < 23; i++) {
    customers.push({
      customerId: nextCid(),
      segment: 'serial_returner',
      phone: `983000${String(i + 1).padStart(4, '0')}`,
      address: `${i + 1} brigade road`,
      pincode: normalPincodes[i % normalPincodes.length],
      ordersCount: 4,
      returnsCount: 3,
      refundsCount: 3,
      rtoCount: 0,
      cancelledCount: 0,
      codCount: 1,
    });
  }
  // - 8 Medium risk: 3 orders, 3 returns (+35), 1 refund (0) => score 35 (Medium)
  for (let i = 0; i < 8; i++) {
    customers.push({
      customerId: nextCid(),
      segment: 'serial_returner',
      phone: `983100${String(i + 1).padStart(4, '0')}`,
      address: `${i + 50} commercial street`,
      pincode: normalPincodes[i % normalPincodes.length],
      ordersCount: 3,
      returnsCount: 3,
      refundsCount: 1,
      rtoCount: 0,
      cancelledCount: 0,
      codCount: 1,
    });
  }
  // - 9 Low risk under current engine: 3 orders, 2 returns (66.7% rate, < 3 returns and < 4 orders), 1 refund => score 0 (Low)
  for (let i = 0; i < 9; i++) {
    customers.push({
      customerId: nextCid(),
      segment: 'serial_returner',
      phone: `983200${String(i + 1).padStart(4, '0')}`,
      address: `${i + 80} indiranagar 100ft road`,
      pincode: normalPincodes[i % normalPincodes.length],
      ordersCount: 3,
      returnsCount: 2,
      refundsCount: 1,
      rtoCount: 0,
      cancelledCount: 0,
      codCount: 1,
    });
  }

  // 3. legit_family_phone: 30 customers
  // - 15 Medium risk under current engine: 5 families of 3 accounts sharing both family phone (+20) and family home address (+20) => score 40 (Medium), but 0 returns, 0 refunds, 0 RTO!
  for (let i = 0; i < 15; i++) {
    const famIdx = Math.floor(i / 3) + 1;
    customers.push({
      customerId: nextCid(),
      segment: 'legit_family_phone',
      phone: `984000000${famIdx}`,
      address: `${famIdx} shanti niketan Enclave`.toLowerCase(),
      pincode: normalPincodes[i % normalPincodes.length],
      ordersCount: 3,
      returnsCount: 0,
      refundsCount: 0,
      rtoCount: 0,
      cancelledCount: 0,
      codCount: 1,
    });
  }
  // - 15 Low risk under current engine: 5 families of 3 accounts sharing only family phone (+20), separate unit addresses => score 20 (Low)
  for (let i = 0; i < 15; i++) {
    const famIdx = Math.floor(i / 3) + 6;
    customers.push({
      customerId: nextCid(),
      segment: 'legit_family_phone',
      phone: `98400000${String(famIdx).padStart(2, '0')}`,
      address: `flat ${i + 1} palm grove apartments`,
      pincode: normalPincodes[i % normalPincodes.length],
      ordersCount: 2,
      returnsCount: 0,
      refundsCount: 0,
      rtoCount: 0,
      cancelledCount: 0,
      codCount: 1,
    });
  }

  // 4. legit_shared_address: 40 customers (student hostels / tech park offices sharing address across 4 accounts => +20 pts = Low, clean delivery history)
  for (let i = 0; i < 40; i++) {
    const hostelIdx = Math.floor(i / 4) + 1;
    customers.push({
      customerId: nextCid(),
      segment: 'legit_shared_address',
      phone: `985000${String(i + 1).padStart(4, '0')}`,
      address: `block ${hostelIdx} iit campus hostel`,
      pincode: normalPincodes[i % normalPincodes.length],
      ordersCount: 2,
      returnsCount: 0,
      refundsCount: 0,
      rtoCount: 0,
      cancelledCount: 0,
      codCount: 1,
    });
  }

  // 5. serial_rto_cod: 25 customers (currently 0 of 25 flagged Medium/High because current engine ignores RTO count!)
  // Each has 4 COD orders, 3 RTOs, 0 returns, 0 refunds, unique phone & address => current score = 0 (Low)
  for (let i = 0; i < 25; i++) {
    customers.push({
      customerId: nextCid(),
      segment: 'serial_rto_cod',
      phone: `986000${String(i + 1).padStart(4, '0')}`,
      address: `${i + 1} station feeder road`,
      pincode: highRtoPincodes[i % highRtoPincodes.length],
      ordersCount: 4,
      returnsCount: 0,
      refundsCount: 0,
      rtoCount: 3,
      cancelledCount: 0,
      codCount: 4,
    });
  }

  // Let's check totals used so far across the first 197 customers:
  const usedCustomers = customers.length; // 62 + 40 + 30 + 40 + 25 = 197
  const remainingCustomers = 3187 - usedCustomers; // 2,990 normal customers

  let usedOrders = customers.reduce((s, c) => s + c.ordersCount, 0);
  let usedReturns = customers.reduce((s, c) => s + c.returnsCount, 0);
  let usedRefunds = customers.reduce((s, c) => s + c.refundsCount, 0);
  let usedRto = customers.reduce((s, c) => s + c.rtoCount, 0);
  let usedCancelled = customers.reduce((s, c) => s + c.cancelledCount, 0);

  const targetOrders = 5000;
  const targetReturns = 515;
  const targetRefunds = 581;
  const targetRto = 818;
  const targetCancelled = 100;

  let remOrders = targetOrders - usedOrders; // 5000 - 579 = 4421
  let remReturns = targetReturns - usedReturns; // 515 - 205 = 310
  let remRefunds = targetRefunds - usedRefunds; // 581 - 153 = 428
  let remRto = targetRto - usedRto; // 818 - 137 = 681
  let remCancelled = targetCancelled - usedCancelled; // 100

  // Distribute remaining orders across 2,999 normal customers so none of them trigger >= 25 score:
  // (Each normal customer gets at most 1 return and at most 1 refund, unique phone & unique address => score = 0!)
  const extraOrdersCount = remOrders - remainingCustomers; // 4421 - 2999 = 1422 customers get 2 orders, 1577 get 1 order

  for (let i = 0; i < remainingCustomers; i++) {
    const ordersCount = i < extraOrdersCount ? 2 : 1;
    let returnsCount = 0;
    let refundsCount = 0;
    let rtoCount = 0;
    let cancelledCount = 0;

    if (remReturns > 0) {
      returnsCount = 1;
      remReturns--;
      if (remRefunds > 0) {
        refundsCount = 1;
        remRefunds--;
      }
    } else if (remCancelled > 0) {
      cancelledCount = 1;
      remCancelled--;
      if (remRefunds > 0) {
        refundsCount = 1;
        remRefunds--;
      }
    } else if (remRto > 0) {
      rtoCount = 1;
      remRto--;
      if (remRefunds > 0 && ordersCount === 2) {
        // Second order was a prepaid refund
        refundsCount = 1;
        remRefunds--;
      }
    } else if (remRefunds > 0) {
      refundsCount = 1;
      remRefunds--;
    }

    const pin =
      rtoCount > 0 || i % 3 === 0
        ? highRtoPincodes[i % highRtoPincodes.length]
        : normalPincodes[i % normalPincodes.length];

    customers.push({
      customerId: nextCid(),
      segment: 'normal',
      phone: `97${String(10000000 + i).padStart(8, '0')}`,
      address: `house ${i + 1} sector ${(i % 45) + 1} residency`,
      pincode: pin,
      ordersCount,
      returnsCount,
      refundsCount,
      rtoCount,
      cancelledCount,
      codCount: ordersCount, // High COD share so current uncalibrated formula averages ~59%
    });
  }

  // Expand customer specs into 5,000 individual orders
  const cleanOrders: RawOrderRow[] = [];
  const reasons = [
    'Size mismatch',
    'Changed mind',
    'Quality issue',
    'Defective item',
    'Wrong item shipped',
  ];

  const baseTimestamp = Date.UTC(2026, 7, 1); // 2026-08-01
  let orderCounter = 1;

  for (const c of customers) {
    let retLeft = c.returnsCount;
    let refLeft = c.refundsCount;
    let rtoLeft = c.rtoCount;
    let canLeft = c.cancelledCount;
    let codLeft = c.codCount;

    for (let j = 0; j < c.ordersCount; j++) {
      const idx = orderCounter++;
      const dayOffset = (idx * 7) % 89;
      const dt = new Date(baseTimestamp + dayOffset * 86400000)
        .toISOString()
        .slice(0, 10);

      let status = 'Delivered';
      let retFlag = 0;
      let refFlag = 0;
      let reason = '';

      if (retLeft > 0) {
        status = 'Returned';
        retFlag = 1;
        retLeft--;
        reason = reasons[idx % reasons.length];
        if (refLeft > 0) {
          refFlag = 1;
          refLeft--;
        }
      } else if (rtoLeft > 0) {
        status = 'RTO';
        rtoLeft--;
      } else if (canLeft > 0) {
        status = 'Cancelled';
        canLeft--;
        if (refLeft > 0) {
          refFlag = 1;
          refLeft--;
        }
      } else {
        status = 'Delivered';
        if (refLeft > 0) {
          refFlag = 1;
          refLeft--;
        }
      }

      const isCod = codLeft > 0;
      if (isCod) codLeft--;

      cleanOrders.push({
        order_id: `ORD${String(idx).padStart(5, '0')}`,
        order_date: dt,
        customer_id: c.customerId,
        phone: c.phone,
        address: c.address,
        pincode: c.pincode,
        payment_mode: isCod ? 'COD' : 'PREPAID',
        order_value: 1000, // Will adjust exact sum to 5,062,200 below
        order_status: status,
        return_flag: retFlag,
        refund_flag: refFlag,
        return_reason: reason,
      });
    }
  }

  // Set deterministic order_value so:
  // 1) First 20 orders (which become repaired strings in messy CSV) sum to exactly 24,480 (19 * 1,220 + 1 * 1,300 = 24,480)
  // 2) Total sum across all 5,000 orders is exactly 5,062,200 INR
  let runningTotal = 0;
  for (let i = 0; i < cleanOrders.length; i++) {
    let val = 1000;
    if (i < 19) {
      val = 1220;
    } else if (i === 19) {
      val = 1300;
    } else if (i < 597) {
      val = 1100;
    }
    cleanOrders[i].order_value = val;
    runningTotal += val;
  }
  if (runningTotal !== 5062200) {
    cleanOrders[597].order_value =
      Number(cleanOrders[597].order_value) + (5062200 - runningTotal);
  }

  // Write clean CSV
  const headers = [
    'order_id',
    'order_date',
    'customer_id',
    'phone',
    'address',
    'pincode',
    'payment_mode',
    'order_value',
    'order_status',
    'return_flag',
    'refund_flag',
    'return_reason',
  ];

  const escapeCsv = (val: unknown): string => {
    const s = String(val ?? '');
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };

  const toCsvString = (rows: RawOrderRow[]) =>
    [
      headers.join(','),
      ...rows.map((r) =>
        headers.map((h) => escapeCsv(r[h as keyof RawOrderRow])).join(',')
      ),
    ].join('\n');

  fs.writeFileSync(cleanPath, toCsvString(cleanOrders), 'utf8');

  // Write ground truth CSV
  const gtLines = [
    'customer_id,segment',
    ...customers.map((c) => `${c.customerId},${c.segment}`),
  ];
  fs.writeFileSync(groundTruthPath, gtLines.join('\n'), 'utf8');

  // Build messy CSV from cleanOrders:
  // - 30 duplicates removed (append 30 duplicate order_id rows)
  // - 20 value strings repaired ("₹1,100" or "₹1,000")
  // - 40 missing customer_id
  // - 50 missing pincode
  // - 35 five-digit pincodes
  // - Dates in dd/mm/yyyy
  // - Status variants: "RTO Delivered", "RTO Initiated", "Return to Origin", "Undelivered", "Lost in transit"
  // - Payment modes: "Cashfree", "Razorpay", "Cash on Delivery"
  const rtoAltStatuses = ['Return to Origin', 'Undelivered', 'Lost in transit'];
  const rtoDirectStatuses = ['RTO', 'RTO Delivered', 'RTO Initiated'];
  const prepaidGateways = ['PREPAID', 'Cashfree', 'Razorpay', 'UPI'];
  const codVariants = ['COD', 'Cash on Delivery'];
  let rtoSeen = 0;

  const messyOrders: RawOrderRow[] = cleanOrders.map((orig, idx) => {
    const row: RawOrderRow = { ...orig };

    // Convert half of dates to dd/mm/yyyy
    if (idx % 2 === 0) {
      const [yyyy, mm, dd] = row.order_date.split('-');
      row.order_date = `${dd}/${mm}/${yyyy}`;
    }

    // 20 formatted currency value strings (sum = 24,480)
    if (idx < 20) {
      const num = Number(row.order_value);
      row.order_value = `₹${num.toLocaleString('en-IN')}`;
    }

    // 40 missing customer_id (on normal orders idx 2000..2039)
    if (idx >= 2000 && idx < 2040) {
      row.customer_id = '';
    }

    // 50 missing pincode (on orders idx 2100..2149)
    if (idx >= 2100 && idx < 2150) {
      row.pincode = '';
    }

    // 35 five-digit pincodes (on orders idx 2200..2234)
    if (idx >= 2200 && idx < 2235) {
      row.pincode = '53001';
    }

    // Status variants for RTO: exactly 191 mapped from "Return to Origin" / "Undelivered" / "Lost in transit"
    if (row.order_status === 'RTO') {
      if (rtoSeen < 191) {
        row.order_status = rtoAltStatuses[rtoSeen % rtoAltStatuses.length];
      } else {
        row.order_status = rtoDirectStatuses[(rtoSeen - 191) % rtoDirectStatuses.length];
      }
      rtoSeen++;
    }

    // Payment mode variants
    if (row.payment_mode === 'PREPAID') {
      row.payment_mode = prepaidGateways[idx % prepaidGateways.length];
    } else {
      row.payment_mode = codVariants[idx % codVariants.length];
    }

    // Boolean flag variants
    const trueTokens = ['1', 'true', 'yes', 'Y'];
    const falseTokens = ['0', 'false', 'no', 'N'];
    row.return_flag =
      Number(row.return_flag) === 1
        ? trueTokens[idx % trueTokens.length]
        : falseTokens[idx % falseTokens.length];
    row.refund_flag =
      Number(row.refund_flag) === 1
        ? trueTokens[(idx + 1) % trueTokens.length]
        : falseTokens[(idx + 1) % falseTokens.length];

    // Phone formatting variations (+91, leading 0, spaces)
    if (idx % 5 === 0) {
      row.phone = `+91 ${row.phone.slice(0, 5)} ${row.phone.slice(5)}`;
    } else if (idx % 7 === 0) {
      row.phone = `0${row.phone}`;
    }

    return row;
  });

  // Insert 30 duplicate rows (clones of first 30 orders)
  for (let i = 0; i < 30; i++) {
    messyOrders.push({ ...messyOrders[i] });
  }

  fs.writeFileSync(messyPath, toCsvString(messyOrders), 'utf8');

  return { cleanPath, messyPath, groundTruthPath, wasGenerated: true };
}
