import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { decryptSecret, encryptSecret, sha256Hex } from './crypto.ts';
import type { InvoiceRecord } from './types.ts';

function formatMinorAmount(amountMinor: number, currency: string): string {
  const major = (Number(amountMinor || 0) / 100).toFixed(2);
  const sym = currency.toUpperCase() === 'USD' ? '$' : 'INR ';
  return `${sym}${major}`;
}

export function renderGstInvoicePdfBuffer(invoice: InvoiceRecord): Buffer {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const isCreditNote = invoice.documentType === 'CREDIT_NOTE';
  const currency = invoice.currency || 'INR';

  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, 595, 76, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(18);
  doc.setFont('helvetica', 'bold');
  doc.text(isCreditNote ? 'GST CREDIT NOTE' : 'TAX INVOICE', 40, 38);
  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  doc.text(`Document No: ${invoice.invoiceNumber}`, 40, 56);
  doc.text(`FY: ${invoice.financialYear || 'N/A'}`, 450, 38);
  doc.text(`Issued: ${String(invoice.issuedAt || '').slice(0, 10)}`, 450, 54);

  doc.setTextColor(15, 23, 42);
  let y = 104;

  // Seller & Buyer Columns
  doc.setFontSize(9);
  doc.setFont('helvetica', 'bold');
  doc.text('SUPPLIER (SELLER)', 40, y);
  doc.text('BILLED TO (CUSTOMER)', 310, y);
  y += 14;

  doc.setFont('helvetica', 'normal');
  const sellerLines = [
    invoice.sellerSnapshot.legalName || 'RTOIQ SaaS',
    invoice.sellerSnapshot.address || 'Seller address configured in environment',
    `GSTIN: ${invoice.sellerSnapshot.gstin || 'Not configured'}`,
    `State Code: ${invoice.sellerSnapshot.stateCode || 'N/A'} | SAC: ${invoice.sacCode || '998314'}`,
  ];
  const buyerLines = [
    invoice.buyerSnapshot.legalName || 'Customer Organization',
    invoice.buyerSnapshot.billingAddress || 'Address not provided',
    `State: ${
      invoice.buyerSnapshot.stateName
        ? `${invoice.buyerSnapshot.stateName} (${invoice.buyerSnapshot.stateCode})`
        : invoice.buyerSnapshot.stateCode || 'Unspecified'
    }`,
    `GSTIN: ${invoice.buyerSnapshot.gstin || 'Unregistered / B2C'}${
      invoice.buyerSnapshot.pan ? ` | PAN: ${invoice.buyerSnapshot.pan}` : ''
    }`,
    `Billing Email: ${invoice.buyerSnapshot.billingEmail || 'N/A'}`,
  ];

  const sellerWrapped = doc.splitTextToSize(sellerLines.join('\n'), 245) as string[];
  const buyerWrapped = doc.splitTextToSize(buyerLines.join('\n'), 245) as string[];
  doc.text(sellerWrapped, 40, y);
  doc.text(buyerWrapped, 310, y);

  y += Math.max(sellerWrapped.length, buyerWrapped.length) * 12 + 16;

  // Line items table
  const rows = (
    invoice.lineItems.length > 0
      ? invoice.lineItems
      : [
          {
            description: `RTOIQ ${invoice.planId} Subscription (${invoice.billingCycle})`,
            sacCode: invoice.sacCode || '998314',
            quantity: 1,
            unitPriceMinor: invoice.subtotalMinor || invoice.amountMinor,
            taxableMinor: invoice.subtotalMinor || invoice.amountMinor,
          },
        ]
  ).map((item, index) => [
    String(index + 1),
    item.description,
    item.sacCode || invoice.sacCode || '998314',
    String(item.quantity || 1),
    formatMinorAmount(item.unitPriceMinor, currency),
    formatMinorAmount(item.taxableMinor, currency),
  ]);

  autoTable(doc, {
    startY: y,
    head: [['#', 'Description of SaaS Service', 'SAC', 'Qty', 'Unit Price', 'Taxable Value']],
    body: rows,
    theme: 'grid',
    headStyles: { fillColor: [15, 23, 42], textColor: 255, fontSize: 9 },
    bodyStyles: { fontSize: 9, textColor: [30, 41, 59] },
    columnStyles: {
      0: { cellWidth: 26, halign: 'center' },
      2: { cellWidth: 56, halign: 'center' },
      3: { cellWidth: 36, halign: 'center' },
      4: { cellWidth: 85, halign: 'right' },
      5: { cellWidth: 95, halign: 'right' },
    },
    margin: { left: 40, right: 40 },
  });

  const afterTableY =
    ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || y + 90) +
    20;

  // Tax Summary Table
  const halfRate = (invoice.taxRatePercent / 2).toFixed(2).replace(/\.00$/, '');
  const fullRate = invoice.taxRatePercent.toFixed(2).replace(/\.00$/, '');

  const taxRows: string[][] = [
    ['Taxable Subtotal (Excl. GST)', formatMinorAmount(invoice.subtotalMinor, currency)],
  ];

  if (invoice.taxType === 'CGST_SGST') {
    taxRows.push([`CGST @ ${halfRate}%`, formatMinorAmount(invoice.cgstMinor, currency)]);
    taxRows.push([`SGST @ ${halfRate}%`, formatMinorAmount(invoice.sgstMinor, currency)]);
  } else if (invoice.taxType === 'IGST') {
    taxRows.push([`IGST @ ${fullRate}%`, formatMinorAmount(invoice.igstMinor, currency)]);
  } else {
    taxRows.push(['GST (0%)', formatMinorAmount(0, currency)]);
  }

  taxRows.push([
    isCreditNote ? 'Total Credit Value' : 'Total Invoice Value (Incl. GST)',
    formatMinorAmount(invoice.amountMinor, currency),
  ]);

  autoTable(doc, {
    startY: afterTableY,
    body: taxRows,
    theme: 'plain',
    styles: { fontSize: 9.5, cellPadding: 5 },
    columnStyles: {
      0: { halign: 'left', fontStyle: 'bold' },
      1: { halign: 'right', fontStyle: 'bold' },
    },
    margin: { left: 295, right: 40 },
  });

  const footerY =
    ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ||
      afterTableY + 90) + 28;

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(100, 116, 139);
  doc.text(
    `Status: ${invoice.status} | Payment Ref: ${invoice.providerPaymentId || 'N/A'} | Subscription Ref: ${
      invoice.razorpaySubscriptionId || invoice.subscriptionId || 'N/A'
    }`,
    40,
    footerY
  );
  doc.text(
    'Note: System-generated GST document. Tax configuration should be verified with your Chartered Accountant.',
    40,
    footerY + 14
  );

  const arrayBuffer = doc.output('arraybuffer');
  return Buffer.from(arrayBuffer);
}

export function encryptInvoicePdf(
  invoice: InvoiceRecord,
  storageDriver: 'postgres_encrypted' | 's3_presigned'
): {
  pdfEncrypted: string;
  pdfChecksumSha256: string;
  pdfStorageBackend: string;
  pdfStorageKey: string;
} {
  const pdfBuffer = renderGstInvoicePdfBuffer(invoice);
  const base64 = pdfBuffer.toString('base64');
  const pdfChecksumSha256 = sha256Hex(base64);
  const pdfEncrypted = encryptSecret(base64);
  const safeDocNo = invoice.invoiceNumber.replace(/[^A-Za-z0-9_-]/g, '_');
  const pdfStorageKey = `invoices/${invoice.financialYear || 'misc'}/${safeDocNo}.pdf.enc`;

  return {
    pdfEncrypted,
    pdfChecksumSha256,
    pdfStorageBackend: storageDriver,
    pdfStorageKey,
  };
}

export function decryptInvoicePdfBuffer(
  pdfEncrypted: string,
  expectedSha256: string
): Buffer {
  const base64 = decryptSecret(pdfEncrypted);
  if (expectedSha256 && sha256Hex(base64) !== expectedSha256) {
    throw new Error('Invoice PDF checksum verification failed.');
  }
  return Buffer.from(base64, 'base64');
}
