import PDFDocument from 'pdfkit';

export interface ReceiptData {
  market: { name: string; address?: string; phone?: string; logo?: string | null };
  currencySymbol: string;
  footer: string;
  showSignature: boolean;
  receiptNo: string;
  tenantName: string;
  tenantId?: string | null;
  sectionName?: string | null;
  unitCode: string | null;
  contractNo?: string | null;
  periods: string[];
  amount: string;
  rentAllocated?: string | null;
  advanceCreated?: string | null;
  advanceUsed?: string | null;
  advanceBalance?: string | null;
  method: string;
  paymentDate: string;
  receivedBy: string;
  referenceNo?: string | null;
  notes?: string | null;
  voided: boolean;
  voidReason?: string | null;
  balanceAfter?: string | null;
  format?: 'A4' | 'A5' | 'COMPACT';
}

const METHOD: Record<string, string> = {
  CASH: 'Cash',
  BANK_TRANSFER: 'Bank Transfer',
  CHEQUE: 'Cheque',
  OTHER: 'Other',
};

export const fmtMoney = (s: string | number | undefined | null, sym = 'Rs.') => {
  if (s === undefined || s === null || s === '') return `${sym} 0`;
  return `${sym} ${Number(s).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
};

const fmtD = (iso: string) => {
  try {
    return new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    });
  } catch {
    return iso;
  }
};

const fmtM = (iso: string) => {
  try {
    return new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    });
  } catch {
    return iso;
  }
};

export function buildReceipt(d: ReceiptData): Promise<Buffer> {
  const isCompact = d.format === 'COMPACT';
  const size = isCompact ? [226.77, 600] : (d.format ?? 'A4'); // 80mm ~ 226.77pt
  const margin = isCompact ? 14 : 36;

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: size as any,
      margin,
      info: { Title: `Receipt ${d.receiptNo}`, Author: d.market.name },
    });

    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const W = doc.page.width - margin * 2;
    let y = margin;

    if (isCompact) {
      // Compact 80mm Thermal Receipt
      doc.font('Helvetica-Bold').fontSize(12).fillColor('#111').text(d.market.name.toUpperCase(), margin, y, { width: W, align: 'center' });
      y = doc.y + 2;
      if (d.market.address || d.market.phone) {
        doc.font('Helvetica').fontSize(7.5).fillColor('#555').text([d.market.address, d.market.phone].filter(Boolean).join(' · '), margin, y, { width: W, align: 'center' });
        y = doc.y + 3;
      }
      doc.moveTo(margin, y).lineTo(margin + W, y).strokeColor('#000').lineWidth(0.8).stroke();
      y += 5;
      doc.font('Helvetica-Bold').fontSize(10).fillColor('#111').text('PAYMENT RECEIPT', margin, y, { width: W, align: 'center' });
      y = doc.y + 4;

      const cRow = (label: string, val: string, bold = false) => {
        doc.font('Helvetica').fontSize(8).fillColor('#444').text(label, margin, y, { width: 80 });
        doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 9 : 8).fillColor('#111').text(val, margin + 82, y, { width: W - 82, align: 'right' });
        y = Math.max(doc.y, y + 11) + 2;
      };

      cRow('Receipt No:', d.receiptNo, true);
      cRow('Date:', fmtD(d.paymentDate));
      cRow('Tenant:', d.tenantName);
      if (d.unitCode) cRow('Unit:', d.unitCode);
      if (d.sectionName) cRow('Section:', d.sectionName);
      if (d.contractNo) cRow('Contract:', d.contractNo);
      cRow('Method:', METHOD[d.method] ?? d.method);
      if (d.referenceNo) cRow('Ref:', d.referenceNo);

      y += 2;
      doc.moveTo(margin, y).lineTo(margin + W, y).dash(3, { space: 2 }).stroke();
      doc.undash();
      y += 5;

      cRow('Amount Received:', fmtMoney(d.amount, d.currencySymbol), true);
      if (d.rentAllocated && Number(d.rentAllocated) > 0) {
        cRow('Rent Cleared:', fmtMoney(d.rentAllocated, d.currencySymbol));
      }
      if (d.advanceCreated && Number(d.advanceCreated) > 0) {
        cRow('Advance Retained:', fmtMoney(d.advanceCreated, d.currencySymbol), true);
      }
      if (d.balanceAfter && Number(d.balanceAfter) > 0) {
        cRow('Rent Outstanding:', fmtMoney(d.balanceAfter, d.currencySymbol));
      }
      if (d.advanceBalance && Number(d.advanceBalance) > 0) {
        cRow('Avail. Advance:', fmtMoney(d.advanceBalance, d.currencySymbol));
      }

      y += 4;
      doc.font('Helvetica-Bold').fontSize(8).fillColor('#222').text(`Received by: ${d.receivedBy || 'Hammad'}`, margin, y, { width: W, align: 'center' });
      y = doc.y + 6;
      doc.font('Helvetica').fontSize(7).fillColor('#666').text(d.footer || 'Thank you for your payment.', margin, y, { width: W, align: 'center' });

      if (d.voided) {
        doc.font('Helvetica-Bold').fontSize(14).fillColor('#dc2626').text('*** VOIDED ***', margin, doc.y + 4, { width: W, align: 'center' });
      }
    } else {
      // A4 / A5 Standard PDF Layout
      if (d.market.logo) {
        try {
          doc.image(Buffer.from(d.market.logo.split(',')[1]!, 'base64'), margin, y, { fit: [54, 54] });
        } catch {
          // ignore logo decode errors
        }
      }
      const textX = d.market.logo ? margin + 64 : margin;
      const textW = W - (d.market.logo ? 64 : 0);

      doc.font('Helvetica-Bold').fontSize(16).fillColor('#111').text(d.market.name.toUpperCase(), textX, y + 2, { width: textW });
      doc.font('Helvetica').fontSize(8.5).fillColor('#555').text([d.market.address, d.market.phone].filter(Boolean).join(' · '), textX, doc.y + 2, { width: textW });
      y = Math.max(doc.y, y + 56) + 6;

      doc.moveTo(margin, y).lineTo(margin + W, y).strokeColor('#4f46e5').lineWidth(1.5).stroke();
      y += 8;

      doc.font('Helvetica-Bold').fontSize(13).fillColor('#111').text('OFFICIAL PAYMENT RECEIPT', margin, y, { width: W, align: 'center' });
      y = doc.y + 12;

      const row = (k: string, v: string, bold = false) => {
        doc.font('Helvetica').fontSize(9.5).fillColor('#555').text(k, margin, y, { width: 140 });
        doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 11 : 9.5).fillColor('#111').text(v, margin + 145, y - (bold ? 0.5 : 0), { width: W - 145 });
        y = Math.max(doc.y, y + 14) + 4;
      };

      row('Receipt Number', d.receiptNo, true);
      row('Payment Date', fmtD(d.paymentDate));
      row('Tenant Name', d.tenantName);
      if (d.tenantId) row('Tenant ID', d.tenantId);
      row('Unit / Stall', d.unitCode ?? '—');
      if (d.sectionName) row('Section', d.sectionName);
      if (d.contractNo) row('Contract Reference', d.contractNo);
      if (d.periods.length) row('Rent Month(s) Covered', d.periods.map(fmtM).join(', '));
      row('Payment Method', METHOD[d.method] ?? d.method);
      if (d.referenceNo) row('Reference / Transaction #', d.referenceNo);

      y += 4;
      doc.moveTo(margin, y).lineTo(margin + W, y).strokeColor('#e2e8f0').lineWidth(0.8).stroke();
      y += 8;

      row('Total Amount Received', fmtMoney(d.amount, d.currencySymbol), true);
      if (d.rentAllocated && Number(d.rentAllocated) > 0) {
        row('Allocated to Rent', fmtMoney(d.rentAllocated, d.currencySymbol));
      }
      if (d.advanceCreated && Number(d.advanceCreated) > 0) {
        row('Retained as Advance Credit', fmtMoney(d.advanceCreated, d.currencySymbol), true);
      }
      if (d.balanceAfter && Number(d.balanceAfter) > 0) {
        row('Remaining Rent Balance', fmtMoney(d.balanceAfter, d.currencySymbol));
      }
      if (d.advanceBalance && Number(d.advanceBalance) > 0) {
        row('Available Advance Credit', fmtMoney(d.advanceBalance, d.currencySymbol));
      }
      if (d.notes) row('Notes', d.notes);

      row('Received By', d.receivedBy || 'Hammad', true);

      if (d.showSignature) {
        const sy = Math.max(y + 36, doc.page.height - 120);
        doc.moveTo(margin, sy).lineTo(margin + 160, sy).strokeColor('#999').lineWidth(0.8).stroke().font('Helvetica').fontSize(8.5).fillColor('#666').text('Tenant Signature', margin, sy + 4);
        doc.moveTo(margin + W - 160, sy).lineTo(margin + W, sy).stroke().text('Received By: Hammad', margin + W - 160, sy + 4);
      }

      doc.font('Helvetica').fontSize(8.5).fillColor('#777').text(d.footer || 'Thank you for your payment.', margin, doc.page.height - 48, { width: W, align: 'center' });

      if (d.voided) {
        doc.save().rotate(-30, { origin: [doc.page.width / 2, doc.page.height / 2] }).font('Helvetica-Bold').fontSize(80).fillColor('#dc2626').fillOpacity(0.18)
          .text('VOID', 0, doc.page.height / 2 - 50, { width: doc.page.width, align: 'center' }).restore();
        doc.fillOpacity(1).font('Helvetica-Bold').fontSize(9).fillColor('#dc2626').text(`VOIDED${d.voidReason ? ': ' + d.voidReason : ''}`, margin, doc.page.height - 64, { width: W, align: 'center' });
      }
    }

    doc.end();
  });
}
