import { jsPDF } from 'jspdf';
import { todayPK } from './today';

/** YYYY-MM-DD of a moment on the Pakistan calendar. */
export const datePK = (value: string | Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(new Date(value));

export interface DailyLedgerPdfEntry {
  txnDate: string;
  referenceNo: string;
  category: string;
  description: string;
  accountName: string;
  credit: number;
  debit: number;
  runningBalance: number;
}

export interface ExportDailyLedgerPdfOptions {
  schoolName: string;
  campusName: string;
  preparedBy: string;
  startDate: string;
  endDate: string;
  accountLabel: string;
  summary: {
    openingBalance: number;
    totalCredits: number;
    totalDebits: number;
    closingBalance: number;
  };
  entries: DailyLedgerPdfEntry[];
  categoryBreakdown: Array<{ category: string; amount: number }>;
  filename?: string;
}

function fmtAmt(n: number): string {
  return Number(n || 0).toLocaleString('en-PK', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function exportDailyLedgerPdf(opts: ExportDailyLedgerPdfOptions): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = 210;
  const margin = 14;
  const contentW = pageW - margin * 2;

  const drawHeader = (pageNum: number) => {
    doc.setFillColor(30, 27, 75); // indigo-950
    doc.rect(0, 0, pageW, 24, 'F');

    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.text(opts.schoolName, margin, 9.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.text(`Campus Daily Cash & Expense Ledger  |  ${opts.campusName}`, margin, 15.2);
    doc.text(
      `Period: ${opts.startDate === opts.endDate ? opts.startDate : `${opts.startDate} to ${opts.endDate}`}  |  Account: ${opts.accountLabel}`,
      margin,
      20,
    );

    doc.setFont('courier', 'normal');
    doc.setFontSize(7.5);
    doc.text(`Page ${pageNum}`, pageW - margin, 10, { align: 'right' });
    doc.text(`Generated ${todayPK()}`, pageW - margin, 15.2, { align: 'right' });
  };

  drawHeader(1);

  // Financial Summary Band
  let y = 30;
  const boxW = (contentW - 9) / 4;
  const summaryBoxes = [
    { label: 'OPENING BALANCE', value: `PKR ${fmtAmt(opts.summary.openingBalance)}`, color: [15, 23, 42] as const },
    { label: 'INFLOWS / REPLENISH', value: `+${fmtAmt(opts.summary.totalCredits)}`, color: [5, 150, 105] as const },
    { label: 'EXPENSES / OUTFLOW', value: `-${fmtAmt(opts.summary.totalDebits)}`, color: [190, 18, 60] as const },
    { label: 'CLOSING BALANCE', value: `PKR ${fmtAmt(opts.summary.closingBalance)}`, color: [49, 46, 129] as const },
  ];

  summaryBoxes.forEach((box, idx) => {
    const bx = margin + idx * (boxW + 3);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(bx, y, boxW, 14, 1.5, 1.5, 'FD');

    doc.setTextColor(100, 116, 139);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.3);
    doc.text(box.label, bx + 2.5, y + 4.8);

    doc.setTextColor(box.color[0], box.color[1], box.color[2]);
    doc.setFont('courier', 'bold');
    doc.setFontSize(8.2);
    doc.text(box.value, bx + 2.5, y + 10.8);
  });

  y += 20;

  const drawTableHead = (topY: number) => {
    doc.setFillColor(241, 245, 249);
    doc.setDrawColor(203, 213, 225);
    doc.rect(margin, topY, contentW, 7.5, 'FD');

    doc.setTextColor(51, 65, 85);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.text('Date', margin + 2, topY + 5);
    doc.text('Ref / Voucher', margin + 21, topY + 5);
    doc.text('Description & Category', margin + 50, topY + 5);
    doc.text('Inflow', margin + 128, topY + 5, { align: 'right' });
    doc.text('Outflow', margin + 154, topY + 5, { align: 'right' });
    doc.text('Balance', margin + contentW - 2, topY + 5, { align: 'right' });
    return topY + 7.5;
  };

  y = drawTableHead(y);
  let pageNum = 1;

  if (opts.entries.length === 0) {
    doc.setTextColor(100, 116, 139);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.text('No posted cash or expense ledger movements occurred in this date range.', margin + 2, y + 8);
    y += 14;
  } else {
    for (const row of opts.entries) {
      if (y > 264) {
        doc.addPage();
        pageNum += 1;
        drawHeader(pageNum);
        y = drawTableHead(30);
      }

      doc.setDrawColor(241, 245, 249);
      doc.line(margin, y + 9.5, margin + contentW, y + 9.5);

      doc.setTextColor(71, 85, 105);
      doc.setFont('courier', 'normal');
      doc.setFontSize(6.8);
      doc.text(datePK(row.txnDate), margin + 2, y + 4.3);
      doc.text(String(row.referenceNo || '').slice(0, 16), margin + 21, y + 4.3);

      doc.setTextColor(15, 23, 42);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.3);
      doc.text(String(row.description || '').slice(0, 40), margin + 50, y + 4.1);

      doc.setTextColor(100, 116, 139);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.3);
      doc.text(`${row.category}  ·  ${row.accountName}`.slice(0, 48), margin + 50, y + 7.9);

      doc.setFont('courier', 'bold');
      doc.setFontSize(7.2);
      if (row.credit > 0) {
        doc.setTextColor(5, 150, 105);
        doc.text(fmtAmt(row.credit), margin + 128, y + 5.2, { align: 'right' });
      } else {
        doc.setTextColor(148, 163, 184);
        doc.text('—', margin + 128, y + 5.2, { align: 'right' });
      }

      if (row.debit > 0) {
        doc.setTextColor(190, 18, 60);
        doc.text(fmtAmt(row.debit), margin + 154, y + 5.2, { align: 'right' });
      } else {
        doc.setTextColor(148, 163, 184);
        doc.text('—', margin + 154, y + 5.2, { align: 'right' });
      }

      doc.setTextColor(15, 23, 42);
      doc.text(fmtAmt(row.runningBalance), margin + contentW - 2, y + 5.2, { align: 'right' });

      y += 9.8;
    }
  }

  // Category Breakdown & Sign-Off Block
  if (y > 235) {
    doc.addPage();
    pageNum += 1;
    drawHeader(pageNum);
    y = 32;
  } else {
    y += 8;
  }

  if (opts.categoryBreakdown.length > 0) {
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.text('Outflow Summary by Category', margin, y);
    y += 4;

    for (const cat of opts.categoryBreakdown.slice(0, 8)) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(71, 85, 105);
      doc.text(cat.category, margin + 2, y + 3.5);
      doc.setFont('courier', 'bold');
      doc.setTextColor(15, 23, 42);
      doc.text(`PKR ${fmtAmt(cat.amount)}`, margin + 92, y + 3.5, { align: 'right' });
      y += 5;
    }
    y += 6;
  }

  // Signature Footer
  doc.setDrawColor(203, 213, 225);
  doc.line(margin, y + 10, margin + 62, y + 10);
  doc.line(pageW - margin - 62, y + 10, pageW - margin, y + 10);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.setTextColor(71, 85, 105);
  doc.text(`Prepared By: ${opts.preparedBy}`, margin, y + 14.5);
  doc.text('Approved By: Principal / Campus Bursar', pageW - margin - 62, y + 14.5);

  doc.save(
    opts.filename ||
      `Daily-Ledger-${opts.campusName.replace(/[^a-z0-9]+/gi, '-')}-${opts.startDate}.pdf`,
  );
}

export interface VoucherPdfOptions {
  schoolName: string;
  campusName: string;
  voucherNumber: string;
  voucherType: 'petty_cash' | 'operational';
  status: string;
  expenseDate: string;
  category: string;
  title: string;
  payeeName?: string | null;
  receiptRef?: string | null;
  description?: string | null;
  accountName?: string | null;
  amount: number;
  createdByName: string;
  approvedByName?: string | null;
  reviewNotes?: string | null;
}

export function exportExpenseVoucherPdf(v: VoucherPdfOptions): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: [210, 148] }); // A5 Landscape voucher slip
  const margin = 12;
  const pageW = 210;

  doc.setDrawColor(49, 46, 129);
  doc.setLineWidth(0.5);
  doc.rect(6, 6, pageW - 12, 136);

  doc.setFillColor(49, 46, 129);
  doc.rect(6, 6, pageW - 12, 20, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.text(v.schoolName, margin, 14);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(
    `${v.campusName}  |  ${v.voucherType === 'petty_cash' ? 'PETTY CASH PAYMENT VOUCHER' : 'OPERATIONAL EXPENSE VOUCHER'}`,
    margin,
    20.5,
  );

  doc.setFont('courier', 'bold');
  doc.setFontSize(10);
  doc.text(v.voucherNumber, pageW - margin, 14, { align: 'right' });
  doc.setFontSize(8);
  doc.text(`STATUS: ${v.status.toUpperCase()}`, pageW - margin, 20.5, { align: 'right' });

  let y = 36;
  const rows: Array<[string, string]> = [
    ['Voucher Date:', v.expenseDate],
    ['Expense Category:', v.category],
    ['Payee / Vendor:', v.payeeName || 'Campus Petty Cash / Counter'],
    ['Bill / Receipt Ref:', v.receiptRef || '—'],
    ['Payment Account:', v.accountName || 'Pending Account Assignment'],
    ['Particulars:', v.title],
    ['Notes / Narration:', v.description || '—'],
  ];

  for (const [label, val] of rows) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    doc.text(label, margin, y);

    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    doc.text(String(val).slice(0, 85), margin + 40, y);

    doc.setDrawColor(241, 245, 249);
    doc.line(margin, y + 2.5, pageW - margin, y + 2.5);
    y += 8.2;
  }

  y += 2;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(margin, y, pageW - margin * 2, 13, 1.5, 1.5, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(51, 65, 85);
  doc.text('VOUCHER AMOUNT (PKR)', margin + 4, y + 8);

  doc.setFont('courier', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(49, 46, 129);
  doc.text(`PKR ${fmtAmt(v.amount)}`, pageW - margin - 4, y + 8.3, { align: 'right' });

  if (v.reviewNotes) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(7.5);
    doc.setTextColor(71, 85, 105);
    doc.text(`Approval Note: ${v.reviewNotes.slice(0, 105)}`, margin, y + 18.5);
  }

  const sigY = 128;
  doc.setDrawColor(148, 163, 184);
  doc.line(margin, sigY, margin + 48, sigY);
  doc.line(margin + 68, sigY, margin + 116, sigY);
  doc.line(pageW - margin - 48, sigY, pageW - margin, sigY);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.setTextColor(71, 85, 105);
  doc.text(`Submitted: ${v.createdByName}`, margin, sigY + 4.5);
  doc.text(`Approved: ${v.approvedByName || 'Pending'}`, margin + 68, sigY + 4.5);
  doc.text('Receiver Signature', pageW - margin - 48, sigY + 4.5);

  doc.save(`${v.voucherNumber}.pdf`);
}
