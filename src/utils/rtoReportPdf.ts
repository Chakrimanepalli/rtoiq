// RTO report PDF: summary, cost, couriers, courier x pincode, delivery attempts, pincodes.
// jsPDF + autotable are loaded on demand. Helvetica has no ₹ glyph, so money prints as "Rs.".
import { MIN_PINCODE_SAMPLE, NormalizedOrder, PincodeRiskMetric, RiskAnalysisSummary } from './riskEngine';
import { analyseCouriers, analyseDeliveryAttempts, type RtoCostAssumptions } from './courierMetrics';

export interface ReportSection {
  title: string;
  note?: string;
  head: string[];
  body: string[][];
}

const rs = (v: number) => `Rs. ${Math.round(v).toLocaleString('en-IN')}`;
const recordedLine = (v: number, rows: number) => (rows ? `${rs(v)} (${rows} rows)` : 'Not in the file');
const pct = (v: number | null) => (v === null ? '-' : `${(v * 100).toFixed(1)}%`);

/** Builds every table of the report. Pure, so it can be tested without jsPDF. */
export function buildRtoReportSections(
  orders: NormalizedOrder[],
  summary: RiskAnalysisSummary,
  pincodes: PincodeRiskMetric[],
  assumptions: RtoCostAssumptions = {},
  postalLabel = 'Pincode'
): ReportSection[] {
  const couriers = analyseCouriers(orders, { assumptions });
  const ndr = analyseDeliveryAttempts(orders);
  const cost = couriers.cost;
  const sections: ReportSection[] = [];

  sections.push({
    title: 'Summary',
    head: ['Metric', 'Value'],
    body: [
      ['Orders analysed', summary.totalOrders.toLocaleString('en-IN')],
      ['Delivered', summary.deliveredOrders.toLocaleString('en-IN')],
      ['RTO', `${summary.rtoOrders.toLocaleString('en-IN')} (${pct(summary.rtoRate)})`],
      ['Cancelled', summary.cancelledOrders.toLocaleString('en-IN')],
      ['COD orders', summary.codOrders.toLocaleString('en-IN')],
    ],
  });

  const costRows: string[][] = [
    ['RTO shipments', cost.rtoShipments.toLocaleString('en-IN')],
    ['RTO order value (goods sent back)', rs(cost.rtoOrderValue)],
  ];
  if (cost.hasAnyRecordedCost) {
    costRows.push(
      ['Recorded forward shipping on RTOs', recordedLine(cost.recordedForward, cost.rowsWithForward)],
      ['Recorded return shipping on RTOs', recordedLine(cost.recordedReturn, cost.rowsWithReturn)],
      ['Recorded COD fees on RTOs', recordedLine(cost.recordedCod, cost.rowsWithCod)],
      ['Recorded total', rs(cost.recordedTotal)]
    );
  } else {
    costRows.push(['Recorded charges', 'Not in the file']);
  }
  if (cost.estimateApplied) costRows.push(['ESTIMATE for RTOs without a recorded charge', rs(cost.estimatedTotal)]);
  sections.push({
    title: 'RTO cost',
    note: 'Recorded figures come only from the file. Estimates use the merchant\'s own per-RTO rates and are labelled.',
    head: ['Item', 'Value'],
    body: costRows,
  });

  if (couriers.hasCourierData) {
    sections.push({
      title: 'RTO rate by courier',
      note: `RTO rate = RTO / shipments with a final outcome. Range = 95% interval. "low sample" = under ${couriers.minSample} outcomes.`,
      head: ['Courier', 'Shipments', 'RTO rate', 'Range', 'COD RTO', 'Prepaid RTO', 'Recorded RTO charges'],
      body: couriers.couriers.map((c) => [
        c.courier + (c.lowSample ? ' (low sample)' : ''),
        c.shipments.toLocaleString('en-IN'),
        c.resolved ? pct(c.rtoRate) : '-',
        c.resolved ? `${pct(c.interval.low)}-${pct(c.interval.high)}` : '-',
        pct(c.codRtoRate),
        pct(c.prepaidRtoRate),
        c.recordedRtoCost > 0 ? rs(c.recordedRtoCost) : '-',
      ]),
    });
    if (couriers.comparisons.length > 0) {
      sections.push({
        title: `Same ${postalLabel.toLowerCase()}, different courier`,
        note:
          'Only where two couriers each have enough outcomes. Extra RTOs = RTOs above the better courier\'s past rate: a look back, not a promised saving.',
        head: [postalLabel, 'Lower RTO', 'Higher RTO', 'Extra RTOs', 'Gap'],
        body: couriers.comparisons.slice(0, 40).map((c) => [
          c.pincode,
          `${c.best.courier} ${pct(c.best.rtoRate)} of ${c.best.resolved}`,
          `${c.worst.courier} ${pct(c.worst.rtoRate)} of ${c.worst.resolved}`,
          String(c.historicalExcessRto),
          c.clearGap ? 'Clear gap' : 'Within noise',
        ]),
      });
    }
  }

  if (ndr.hasAttemptData) {
    sections.push({
      title: 'Delivery attempts (NDR)',
      note: `${ndr.resolvedWithAttempts} of ${ndr.resolved} resolved shipments have an attempt count. 2+ attempts means at least one failed attempt.`,
      head: ['Attempts', 'Shipments', 'RTO', 'RTO rate'],
      body: ndr.buckets.map((b) => [b.label, String(b.resolved), String(b.rto), b.resolved ? pct(b.rtoRate) : '-']),
    });
    sections.push({
      title: 'Delivery attempts by courier',
      head: ['Courier', 'With attempt count', 'First-attempt delivery', 'Needed 2+ attempts', 'RTO after 2+ attempts'],
      body: ndr.couriers.map((c) => [
        c.courier,
        String(c.withAttempts),
        pct(c.firstAttemptRate),
        String(c.multiAttempt),
        pct(c.multiAttemptRtoRate),
      ]),
    });
  }

  const reliable = pincodes
    .filter((p) => p.orders >= MIN_PINCODE_SAMPLE)
    .sort((a, b) => b.rtoRate - a.rtoRate)
    .slice(0, 20);
  sections.push({
    title: `Highest-RTO ${postalLabel.toLowerCase()}s (${MIN_PINCODE_SAMPLE}+ orders)`,
    head: [postalLabel, 'Orders', 'RTO', 'RTO rate', 'COD orders'],
    body: reliable.length
      ? reliable.map((p) => [p.pincode, String(p.orders), String(p.rtoOrders), pct(p.rtoRate), String(p.codOrders)])
      : [[`No ${postalLabel.toLowerCase()} has ${MIN_PINCODE_SAMPLE}+ orders yet`, '', '', '', '']],
  });

  return sections;
}

export async function downloadRtoReportPdf(
  orders: NormalizedOrder[],
  summary: RiskAnalysisSummary,
  pincodes: PincodeRiskMetric[],
  options: { storeName?: string; assumptions?: RtoCostAssumptions; postalLabel?: string } = {}
): Promise<void> {
  const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const sections = buildRtoReportSections(orders, summary, pincodes, options.assumptions, options.postalLabel);
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const today = new Date().toISOString().slice(0, 10);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(20, 35, 63);
  doc.text('RTO report', 40, 48);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(80, 90, 105);
  doc.text(`Store: ${options.storeName || 'Your store'}  |  Generated: ${today}  |  Source: uploaded order data`, 40, 66);

  let y = 86;
  const pageHeight = doc.internal.pageSize.getHeight();
  for (const s of sections) {
    if (y > pageHeight - 120) {
      doc.addPage();
      y = 48;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(20, 35, 63);
    doc.text(s.title, 40, y + 12);
    y += 18;
    if (s.note) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(90, 100, 115);
      const lines = doc.splitTextToSize(s.note, 515) as string[];
      doc.text(lines, 40, y + 8);
      y += lines.length * 11;
    }
    autoTable(doc, {
      startY: y + 6,
      head: [s.head],
      body: s.body,
      headStyles: { fillColor: [20, 35, 63], textColor: [255, 255, 255] },
      styles: { fontSize: 8.5, cellPadding: 4, overflow: 'linebreak' },
      margin: { left: 40, right: 40 },
    });
    y = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y) + 22;
  }
  doc.save(`rto_report_${today}.pdf`);
}
