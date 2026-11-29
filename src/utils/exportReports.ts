// jsPDF + autotable (~130 KB gzipped) are loaded on demand inside
// downloadRiskSummaryPdf so they are not part of the initial page load.
import Papa from 'papaparse';
import {
  CustomerRiskProfile,
  isCodPayment,
  MIN_PINCODE_SAMPLE,
  NormalizedOrder,
  PincodeRiskMetric,
  RiskAnalysisSummary,
} from './riskEngine';
import { CurrencyCode, formatMoneyAscii, getCurrencyConfig } from './currency';
import { sanitizeCsvRows } from './exportSafe';
import { QuarantinedRow } from './importPipeline';
import { TransformationLogEntry } from './dataCleaningEngine';

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function formatLocalIsoDate(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function buildScoredOrdersCsvString(
  orders: NormalizedOrder[],
  currencyCode: CurrencyCode = 'INR',
  convertFromBase = true
): string {
  const cfg = getCurrencyConfig(currencyCode);
  const rows = orders.map((o) => {
    const val = convertFromBase ? o.orderValue * cfg.rateFromInr : o.orderValue;
    return {
      order_id: o.orderId,
      order_date: o.orderDate,
      customer_id: o.customerId,
      phone: o.phone,
      address: o.address,
      pincode: o.pincode,
      payment_mode: o.paymentMode,
      currency: cfg.code,
      order_value: Number(val.toFixed(cfg.decimals)),
      order_status: o.orderStatus,
      return_flag: o.returnFlag ? 'yes' : 'no',
      refund_flag: o.refundFlag ? 'yes' : 'no',
      return_reason: o.returnReason,
      risk_score: o.riskScore ?? 0,
      rto_heuristic_score: o.rtoProbability ?? 0,
      risk_level: o.riskLevel ?? 'Low',
      risk_reasons: o.riskReasons ?? '',
    };
  });
  return Papa.unparse(sanitizeCsvRows(rows));
}

export function downloadScoredOrdersCsv(
  orders: NormalizedOrder[],
  currencyCode: CurrencyCode = 'INR',
  convertFromBase = true
) {
  const cfg = getCurrencyConfig(currencyCode);
  const csv = buildScoredOrdersCsvString(orders, currencyCode, convertFromBase);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  triggerBlobDownload(blob, `scored_orders_${cfg.code.toLowerCase()}.csv`);
}

export function buildCustomerRiskCsvString(
  customers: CustomerRiskProfile[],
  currencyCode: CurrencyCode = 'INR',
  convertFromBase = true
): string {
  const cfg = getCurrencyConfig(currencyCode);
  const rows = customers.map((c) => {
    const spendVal = convertFromBase ? c.spend * cfg.rateFromInr : c.spend;
    const refundVal = convertFromBase ? c.refundValue * cfg.rateFromInr : c.refundValue;
    return {
      customer_id: c.customerId,
      orders: c.orders,
      returns: c.returns,
      refunds: c.refunds,
      currency: cfg.code,
      total_spend: Number(spendVal.toFixed(cfg.decimals)),
      refund_value: Number(refundVal.toFixed(cfg.decimals)),
      return_rate: Number((c.returnRate * 100).toFixed(1)) + '%',
      risk_score: c.riskScore,
      rto_heuristic_score: c.rtoProbability,
      risk_level: c.riskLevel,
      risk_reasons: c.riskReasons,
    };
  });
  return Papa.unparse(sanitizeCsvRows(rows));
}

export function downloadCustomerRiskCsv(
  customers: CustomerRiskProfile[],
  currencyCode: CurrencyCode = 'INR',
  convertFromBase = true
) {
  const cfg = getCurrencyConfig(currencyCode);
  const csv = buildCustomerRiskCsvString(customers, currencyCode, convertFromBase);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  triggerBlobDownload(blob, `customer_risk_report_${cfg.code.toLowerCase()}.csv`);
}

export function downloadSampleOrdersCsv(sampleCsvText: string) {
  const blob = new Blob([sampleCsvText.trim() + '\n'], {
    type: 'text/csv;charset=utf-8;',
  });
  triggerBlobDownload(blob, 'sample_orders_70.csv');
}

export function buildQuarantinedRowsCsvString(quarantinedRows: QuarantinedRow[]): string {
  const rows = quarantinedRows.map((q) => ({
    row_number: q.rowNumber,
    order_id: q.orderId,
    quarantine_reason: q.reason,
    raw_order_date: String(q.rawRow?.order_date ?? q.rawRow?.date ?? ''),
    raw_customer_id: String(q.rawRow?.customer_id ?? q.rawRow?.customer ?? ''),
    raw_order_value: String(q.rawRow?.order_value ?? q.rawRow?.amount ?? ''),
    raw_order_status: String(q.rawRow?.order_status ?? q.rawRow?.status ?? ''),
    raw_payment_mode: String(q.rawRow?.payment_mode ?? q.rawRow?.payment ?? ''),
  }));
  return Papa.unparse(sanitizeCsvRows(rows));
}

export function downloadQuarantinedRowsCsv(
  quarantinedRows: QuarantinedRow[],
  sourceFileName = 'orders.csv'
) {
  const csv = buildQuarantinedRowsCsvString(quarantinedRows);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const base = sourceFileName.replace(/\.[^.]+$/, '');
  triggerBlobDownload(blob, `${base}_quarantined_error_report.csv`);
}

export function buildTransformationAuditCsvString(
  transformations: TransformationLogEntry[]
): string {
  const rows = transformations.map((t) => ({
    import_id: t.importId,
    row_number: t.rowNumber,
    order_id: t.orderId,
    field: t.field,
    original_value: t.originalValue,
    corrected_value: t.correctedValue,
    classification: t.classification,
    reason: t.reason,
    rule_or_model: t.ruleOrModel,
    confidence: t.confidence,
    timestamp: t.timestamp,
  }));
  return Papa.unparse(sanitizeCsvRows(rows));
}

export function downloadTransformationAuditCsv(
  transformations: TransformationLogEntry[],
  sourceFileName = 'orders.csv'
) {
  const csv = buildTransformationAuditCsvString(transformations);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const base = sourceFileName.replace(/\.[^.]+$/, '');
  triggerBlobDownload(blob, `${base}_transformation_audit_lineage.csv`);
}

export function buildPincodeBlocklistCsvString(
  pincodes: PincodeRiskMetric[],
  rtoCutoffPct = 20,
  prepaidRailLabel = 'Prepaid'
): string {
  const flagged = pincodes.filter(
    (p) => p.orders >= MIN_PINCODE_SAMPLE && p.rtoRate * 100 >= rtoCutoffPct
  );
  const source = flagged.length > 0 ? flagged : pincodes.slice(0, 15);
  const rows = source.map((p) => ({
    pincode: p.pincode,
    total_orders: p.orders,
    cod_orders: p.codOrders,
    rto_orders: p.rtoOrders,
    rto_rate_pct: `${(p.rtoRate * 100).toFixed(1)}%`,
    sample_confidence: p.orders >= 30 ? 'High (30+ orders)' : 'Low (<30 orders)',
    recommended_checkout_action:
      p.rtoRate * 100 >= rtoCutoffPct
        ? `Require ${prepaidRailLabel} or WhatsApp confirmation`
        : 'Monitor COD refusals',
  }));
  return Papa.unparse(sanitizeCsvRows(rows));
}

export function downloadPincodeBlocklistCsv(
  pincodes: PincodeRiskMetric[],
  rtoCutoffPct = 20,
  prepaidRailLabel = 'Prepaid'
) {
  const csv = buildPincodeBlocklistCsvString(pincodes, rtoCutoffPct, prepaidRailLabel);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  triggerBlobDownload(blob, `prepaid_only_pincode_blocklist.csv`);
}

export function buildWhatsappConfirmationQueueCsvString(
  orders: NormalizedOrder[],
  customers: CustomerRiskProfile[],
  pincodes: PincodeRiskMetric[],
  codRiskCutoffScore = 50,
  rtoCutoffPct = 20,
  currencyCode: CurrencyCode = 'INR',
  convertFromBase = true
): string {
  const cfg = getCurrencyConfig(currencyCode);
  const custScoreMap = new Map<string, number>();
  for (const c of customers) {
    custScoreMap.set(c.customerId, c.riskScore);
  }
  const riskyPins = new Set(
    pincodes
      .filter((p) => {
        const codRtoPct =
          p.codOrders > 0 ? (p.codRtoOrders / p.codOrders) * 100 : p.rtoRate * 100;
        return p.orders >= MIN_PINCODE_SAMPLE && Math.max(codRtoPct, p.rtoRate * 100) >= rtoCutoffPct;
      })
      .map((p) => p.pincode)
  );

  const queue = orders.filter((o) => {
    if (!isCodPayment(o.paymentMode)) return false;
    const score = o.riskScore ?? custScoreMap.get(o.customerId) ?? 0;
    return score >= codRiskCutoffScore || (o.pincode && riskyPins.has(o.pincode));
  });

  const rows = (queue.length > 0 ? queue : orders.filter((o) => isCodPayment(o.paymentMode)).slice(0, 25)).map(
    (o) => {
      const val = convertFromBase ? o.orderValue * cfg.rateFromInr : o.orderValue;
      const score = o.riskScore ?? custScoreMap.get(o.customerId) ?? 0;
      return {
        order_id: o.orderId,
        order_date: o.orderDate,
        customer_id: o.customerId,
        phone: o.phone,
        pincode: o.pincode,
        payment_mode: o.paymentMode,
        currency: cfg.code,
        order_value: Number(val.toFixed(cfg.decimals)),
        buyer_risk_score: score,
        rto_heuristic_score: o.rtoProbability ?? 0,
        verification_step:
          score >= codRiskCutoffScore
            ? 'Send WhatsApp prepayment link + confirm address before dispatch'
            : 'Confirm delivery slot via WhatsApp / IVR',
      };
    }
  );
  return Papa.unparse(sanitizeCsvRows(rows));
}

export function downloadWhatsappConfirmationQueueCsv(
  orders: NormalizedOrder[],
  customers: CustomerRiskProfile[],
  pincodes: PincodeRiskMetric[],
  codRiskCutoffScore = 50,
  rtoCutoffPct = 20,
  currencyCode: CurrencyCode = 'INR',
  convertFromBase = true
) {
  const csv = buildWhatsappConfirmationQueueCsvString(
    orders,
    customers,
    pincodes,
    codRiskCutoffScore,
    rtoCutoffPct,
    currencyCode,
    convertFromBase
  );
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  triggerBlobDownload(blob, `whatsapp_cod_confirmation_queue.csv`);
}

export function buildAdSuppressionListCsvString(
  customers: CustomerRiskProfile[],
  highRiskThreshold = 50,
  currencyCode: CurrencyCode = 'INR',
  convertFromBase = true
): string {
  const cfg = getCurrencyConfig(currencyCode);
  const flagged = customers.filter((c) => c.riskScore >= highRiskThreshold || c.returns >= 2);
  const source = flagged.length > 0 ? flagged : customers.slice(0, 20);
  const rows = source.map((c) => {
    const refundVal = convertFromBase ? c.refundValue * cfg.rateFromInr : c.refundValue;
    return {
      customer_id: c.customerId,
      primary_phone: c.phones[0] || '',
      primary_address: c.addresses[0] || '',
      orders: c.orders,
      returns: c.returns,
      return_rate_pct: `${(c.returnRate * 100).toFixed(1)}%`,
      currency: cfg.code,
      refund_loss: Number(refundVal.toFixed(cfg.decimals)),
      risk_score: c.riskScore,
      ad_audience_rule: 'Exclude from Meta/Google Prospecting & COD Retargeting',
    };
  });
  return Papa.unparse(sanitizeCsvRows(rows));
}

export function downloadAdSuppressionListCsv(
  customers: CustomerRiskProfile[],
  highRiskThreshold = 50,
  currencyCode: CurrencyCode = 'INR',
  convertFromBase = true
) {
  const csv = buildAdSuppressionListCsvString(
    customers,
    highRiskThreshold,
    currencyCode,
    convertFromBase
  );
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  triggerBlobDownload(blob, `ad_exclusion_suppression_list.csv`);
}

export function buildRiskSummaryPdfTableSpec(
  customers: CustomerRiskProfile[],
  currencyCode: CurrencyCode = 'INR',
  convertFromBase = true,
  now: Date = new Date()
) {
  const cfg = getCurrencyConfig(currencyCode);
  const generatedDate = formatLocalIsoDate(now);
  const head = [
    [
      'Customer',
      'Orders',
      'Returns',
      `Refund value (${cfg.code})`,
      'Score',
      'Level',
      'Reasons',
    ],
  ];
  const body = customers.slice(0, 15).map((c) => [
    c.customerId.slice(0, 24),
    String(c.orders),
    String(c.returns),
    formatMoneyAscii(c.refundValue, currencyCode, convertFromBase),
    String(c.riskScore),
    c.riskLevel,
    c.riskReasons, // Full untruncated reasons text; wrapped by autoTable linebreak
  ]);

  return {
    generatedDate,
    head,
    body,
    caption: `Highest customer risk signals (top ${body.length} of ${customers.length})`,
  };
}

export async function downloadRiskSummaryPdf(
  summary: RiskAnalysisSummary,
  customers: CustomerRiskProfile[],
  storeName = 'D2C Storefront',
  currencyCode: CurrencyCode = 'INR',
  convertFromBase = true
): Promise<void> {
  const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);
  const cfg = getCurrencyConfig(currencyCode);
  const spec = buildRiskSummaryPdfTableSpec(customers, currencyCode, convertFromBase);
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(20, 35, 63);
  doc.text('Refund & Return Risk Analytics', 40, 48);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(80, 90, 105);
  doc.text(
    `Store: ${storeName}  |  Currency: ${cfg.code} (${cfg.countryRegion})  |  Generated: ${spec.generatedDate}`,
    40,
    66
  );
  doc.text(
    'Risk scores are rule-based indicators for human review, not proof of fraud.',
    40,
    82
  );

  autoTable(doc, {
    startY: 98,
    head: [['Metric', 'Value']],
    body: [
      ['Orders analysed', summary.totalOrders.toLocaleString()],
      ['Total Order Value (GMV)', formatMoneyAscii(summary.totalGmv, currencyCode, convertFromBase)],
      [
        'Delivered Sales',
        `${summary.deliveredOrders.toLocaleString()} (${formatMoneyAscii(summary.deliveredValue ?? 0, currencyCode, convertFromBase)})`,
      ],
      [
        'Customer Returns',
        `${summary.returnOrders.toLocaleString()} (${(summary.returnRate * 100).toFixed(1)}% | ${formatMoneyAscii(summary.returnValue ?? 0, currencyCode, convertFromBase)})`,
      ],
      ['Refunded orders', summary.refundOrders.toLocaleString()],
      [
        `Refund value (${cfg.code})`,
        formatMoneyAscii(summary.refundValue, currencyCode, convertFromBase),
      ],
      [
        'Doorstep Refusals (RTO)',
        `${summary.rtoOrders.toLocaleString()} (${(summary.rtoRate * 100).toFixed(1)}% | ${formatMoneyAscii(summary.rtoValue ?? 0, currencyCode, convertFromBase)})`,
      ],
      [
        'Cancelled orders',
        `${summary.cancelledOrders.toLocaleString()} (${formatMoneyAscii(summary.cancelledValue ?? 0, currencyCode, convertFromBase)})`,
      ],
      ['High-risk customer signals', summary.highRiskCustomers.toLocaleString()],
    ],
    headStyles: { fillColor: [20, 35, 63], textColor: [255, 255, 255] },
    styles: { fontSize: 10, cellPadding: 6 },
    margin: { left: 40, right: 40 },
  });

  const finalY =
    (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable
      ?.finalY ?? 260;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(20, 35, 63);
  doc.text(
    `Highest customer risk signals (top ${spec.body.length} of ${customers.length})`,
    40,
    finalY + 28
  );

  autoTable(doc, {
    startY: finalY + 38,
    head: spec.head,
    body: spec.body,
    headStyles: { fillColor: [20, 35, 63], textColor: [255, 255, 255] },
    styles: { fontSize: 8.5, cellPadding: 5, overflow: 'linebreak' },
    columnStyles: {
      6: { cellWidth: 165, overflow: 'linebreak' },
    },
    margin: { left: 40, right: 40 },
  });

  doc.save(`risk_summary_${cfg.code.toLowerCase()}.pdf`);
}

export function downloadWorkspaceArchiveJson(payload: {
  exportedAt: string;
  storeName: string;
  currencyCode: CurrencyCode;
  profile: Record<string, unknown>;
  orders: NormalizedOrder[];
  reviews: Record<string, unknown>;
  importHistory: unknown[];
}) {
  const json = JSON.stringify(payload, null, 2);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8;' });
  const slug = String(payload.storeName || 'workspace')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
  triggerBlobDownload(blob, `rtoiq_${slug || 'workspace'}_backup.json`);
}


