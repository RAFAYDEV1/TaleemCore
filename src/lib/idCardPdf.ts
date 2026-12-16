import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';

export interface StudentIdCardRecord {
  admissionNumber: string;
  fullName: string;
  className: string;
  sectionName: string;
  rollNumber: string;
  bloodGroup?: string | null;
  emergencyContact: string;
}

interface ExportIdCardsOptions {
  schoolName: string;
  campusName?: string;
  academicYearLabel?: string;
  cards: StudentIdCardRecord[];
  filename?: string;
  singleCardLayout?: boolean;
}

async function drawCardAt(
  doc: jsPDF,
  x: number,
  y: number,
  cardW: number,
  cardH: number,
  card: StudentIdCardRecord,
  schoolName: string,
  campusName: string,
  academicYearLabel: string,
) {
  const qrDataUrl = await QRCode.toDataURL(`TALEEMCORE:STU:${card.admissionNumber}`, {
    errorCorrectionLevel: 'M',
    margin: 1,
    width: 240,
    color: { dark: '#0f172a', light: '#ffffff' },
  });

  // Outer card background & crisp border
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(49, 46, 129); // indigo-900
  doc.setLineWidth(0.5);
  doc.roundedRect(x, y, cardW, cardH, 2.2, 2.2, 'FD');

  // Header band
  const headerH = 12;
  doc.setFillColor(49, 46, 129);
  doc.roundedRect(x, y, cardW, headerH, 2.2, 2.2, 'F');
  doc.rect(x, y + headerH - 3, cardW, 3, 'F'); // square off bottom corners of header

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.text(schoolName.slice(0, 32), x + 3.5, y + 5.2);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.2);
  doc.text(`STUDENT IDENTITY CARD  |  ${academicYearLabel}`, x + 3.5, y + 9.4);

  // Student details (left column)
  const bodyTop = y + headerH + 4.5;
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text(card.fullName.slice(0, 26), x + 3.5, bodyTop);

  doc.setTextColor(55, 48, 163);
  doc.setFont('courier', 'bold');
  doc.setFontSize(7.8);
  doc.text(card.admissionNumber, x + 3.5, bodyTop + 4.5);

  doc.setTextColor(71, 85, 105);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.text(`Class: ${card.className} (${card.sectionName})`, x + 3.5, bodyTop + 9.5);
  doc.text(`Roll #: ${card.rollNumber || '—'}   |   Blood: ${card.bloodGroup || '—'}`, x + 3.5, bodyTop + 13.8);
  doc.text(`Emergency: ${card.emergencyContact || '—'}`, x + 3.5, bodyTop + 18.1);

  // Scannable QR code (right column)
  const qrSize = 21;
  const qrX = x + cardW - qrSize - 3.5;
  const qrY = y + headerH + 3.5;
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.25);
  doc.rect(qrX - 0.8, qrY - 0.8, qrSize + 1.6, qrSize + 1.6);
  doc.addImage(qrDataUrl, 'PNG', qrX, qrY, qrSize, qrSize);

  doc.setTextColor(100, 116, 139);
  doc.setFont('courier', 'bold');
  doc.setFontSize(5.4);
  doc.text('GATE QR PASS', qrX + qrSize / 2, qrY + qrSize + 3.2, { align: 'center' });

  // Footer hairline
  const footerY = y + cardH - 5.2;
  doc.setDrawColor(226, 232, 240);
  doc.line(x + 3, footerY, x + cardW - 3, footerY);

  doc.setTextColor(100, 116, 139);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(5.8);
  doc.text(`Campus: ${campusName.slice(0, 28)}`, x + 3.5, y + cardH - 2);
  doc.setFont('courier', 'normal');
  doc.text(`TALEEMCORE:STU:${card.admissionNumber}`.slice(0, 26), x + cardW - 3.5, y + cardH - 2, { align: 'right' });
}

export async function exportStudentIdCardsPdf({
  schoolName,
  campusName = 'Main Campus',
  academicYearLabel = 'AY 2026-27',
  cards,
  filename,
  singleCardLayout = false,
}: ExportIdCardsOptions): Promise<void> {
  if (!cards.length) return;

  if (singleCardLayout && cards.length === 1) {
    // Exact CR80 standard ID card dimensions (85.6mm x 54mm)
    const doc = new jsPDF({
      orientation: 'landscape',
      unit: 'mm',
      format: [85.6, 54],
    });
    await drawCardAt(doc, 0.5, 0.5, 84.6, 53, cards[0], schoolName, campusName, academicYearLabel);
    doc.save(filename || `ID-Card-${cards[0].admissionNumber}.pdf`);
    return;
  }

  // A4 2-column x 4-row printable ID card sheet (8 cards per page)
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const cardW = 85.6;
  const cardH = 54;
  const marginLeft = 14;
  const colGap = 10.8;
  const marginTop = 22;
  const rowGap = 9;

  for (let i = 0; i < cards.length; i++) {
    const posInPage = i % 8;
    if (i > 0 && posInPage === 0) {
      doc.addPage();
    }
    if (posInPage === 0) {
      doc.setTextColor(15, 23, 42);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11);
      doc.text(`${schoolName} — Student QR Identity Cards`, marginLeft, 12);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(100, 116, 139);
      doc.text(
        `${campusName}  |  ${academicYearLabel}  |  Page ${Math.floor(i / 8) + 1} of ${Math.ceil(cards.length / 8)}`,
        marginLeft,
        16.8,
      );
    }

    const col = posInPage % 2;
    const row = Math.floor(posInPage / 2);
    const x = marginLeft + col * (cardW + colGap);
    const y = marginTop + row * (cardH + rowGap);

    await drawCardAt(doc, x, y, cardW, cardH, cards[i], schoolName, campusName, academicYearLabel);
  }

  doc.save(filename || `Student-QR-ID-Cards-${new Date().toISOString().slice(0, 10)}.pdf`);
}
