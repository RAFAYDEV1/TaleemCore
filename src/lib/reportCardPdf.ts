import { jsPDF } from 'jspdf';

export interface ReportCardAttendanceSummary {
  totalDays: number;
  presentDays: number;
  absentDays: number;
  lateDays: number;
  leaveDays: number;
  halfDays: number;
  attendanceRate: number;
}

export function computeAttendanceSummaryFromLogs(
  records: Array<{ status?: string }> = [],
): ReportCardAttendanceSummary {
  let presentDays = 0;
  let absentDays = 0;
  let lateDays = 0;
  let leaveDays = 0;
  let halfDays = 0;
  for (const r of records) {
    const st = String(r.status || '').toLowerCase();
    if (st === 'present') presentDays++;
    else if (st === 'late') lateDays++;
    else if (st === 'absent') absentDays++;
    else if (st === 'leave') leaveDays++;
    else if (st === 'half_day') halfDays++;
  }
  const totalDays = records.length;
  const attendanceRate =
    totalDays > 0
      ? Number((((presentDays + lateDays + halfDays * 0.5) / totalDays) * 100).toFixed(1))
      : 100;
  return { totalDays, presentDays, absentDays, lateDays, leaveDays, halfDays, attendanceRate };
}

export interface ReportCardGradingRule {
  grade: string;
  minPercentage: number;
  maxPercentage: number;
  gpaPoint: number;
  remarks: string;
}

export interface ReportCardPdfPayload {
  schoolName: string;
  registrationNo?: string | null;
  campusName: string;
  academicYearLabel: string;
  examName: string;
  examPeriod?: string;
  studentName: string;
  admissionNumber: string;
  fatherOrGuardianName?: string | null;
  className: string;
  sectionName: string;
  rollNumber: string;
  totalMarks: number;
  obtainedMarks: number;
  percentage: number;
  grade: string;
  isPassed: boolean;
  classPosition?: number | null;
  sectionPosition?: number | null;
  teacherRemarks?: string | null;
  principalRemarks?: string | null;
  publishedAt?: string | null;
  subjectBreakdown: Array<{
    subjectId: string;
    subjectName: string;
    subjectCode?: string;
    totalMarks: number;
    passingMarks: number;
    obtainedMarks: number | null;
    isAbsent: boolean;
    grade: string;
    passed: boolean;
  }>;
  attendanceSummary?: ReportCardAttendanceSummary;
  gradingScaleName?: string;
  gradingRules?: ReportCardGradingRule[];
}

function resolveGpaForPercentage(pct: number, rules?: ReportCardGradingRule[]): string {
  if (!rules || rules.length === 0) return '—';
  const ordered = [...rules].sort((a, b) => b.minPercentage - a.minPercentage);
  const hit =
    ordered.find((r) => pct >= r.minPercentage && pct <= r.maxPercentage) ||
    ordered.find((r) => pct >= r.minPercentage) ||
    ordered[ordered.length - 1];
  return hit ? Number(hit.gpaPoint ?? 0).toFixed(2) : '—';
}

function drawReportCardPage(doc: jsPDF, card: ReportCardPdfPayload): void {
  const pageW = 210;
  const pageH = 297;
  const margin = 14;
  const contentW = pageW - margin * 2;

  // Outer institutional frame
  doc.setDrawColor(49, 46, 129);
  doc.setLineWidth(0.5);
  doc.rect(8, 8, pageW - 16, pageH - 16);

  // Header band
  doc.setFillColor(30, 27, 75);
  doc.rect(8, 8, pageW - 16, 28, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(card.schoolName.toUpperCase().slice(0, 48), margin, 18.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  const subtitleParts = [card.campusName, card.registrationNo ? `Reg # ${card.registrationNo}` : null, card.academicYearLabel]
    .filter(Boolean)
    .join('  |  ');
  doc.text(subtitleParts, margin, 24.5);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text(`${card.examName} — OFFICIAL TERM REPORT CARD`, margin, 31.2);

  if (card.examPeriod) {
    doc.setFont('courier', 'normal');
    doc.setFontSize(7.5);
    doc.text(card.examPeriod, pageW - margin, 31.2, { align: 'right' });
  }

  // Student Metadata Grid
  let y = 42;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.3);
  doc.roundedRect(margin, y, contentW, 24, 1.5, 1.5, 'FD');

  const col1 = margin + 4;
  const col2 = margin + 70;
  const col3 = margin + 132;

  const metaField = (x: number, fy: number, label: string, val: string, mono = false) => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(100, 116, 139);
    doc.text(label.toUpperCase(), x, fy);
    doc.setFont(mono ? 'courier' : 'helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(15, 23, 42);
    doc.text(String(val || '—').slice(0, 30), x, fy + 4.4);
  };

  metaField(col1, y + 6, 'Student Name', card.studentName);
  metaField(col2, y + 6, 'Admission Number', card.admissionNumber, true);
  metaField(col3, y + 6, 'Class & Section', `${card.className}${card.sectionName ? ` (${card.sectionName})` : ''}`);

  metaField(col1, y + 16, 'Roll Number', `#${card.rollNumber || '—'}`, true);
  metaField(
    col2,
    y + 16,
    'Class / Section Position',
    `Class #${card.classPosition ?? '—'}  |  Sec #${card.sectionPosition ?? '—'}`,
    true,
  );
  metaField(
    col3,
    y + 16,
    'Result Status',
    card.isPassed ? 'PASSED / PROMOTED' : 'NEEDS IMPROVEMENT',
  );

  y += 30;

  // Subject Marks Breakdown Table
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text('Academic Performance Breakdown', margin, y);
  y += 3;

  doc.setFillColor(241, 245, 249);
  doc.setDrawColor(203, 213, 225);
  doc.rect(margin, y, contentW, 8, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.2);
  doc.setTextColor(51, 65, 85);
  doc.text('Subject', margin + 3, y + 5.3);
  doc.text('Max Marks', margin + 88, y + 5.3, { align: 'right' });
  doc.text('Passing', margin + 109, y + 5.3, { align: 'right' });
  doc.text('Obtained', margin + 132, y + 5.3, { align: 'right' });
  doc.text('%', margin + 149, y + 5.3, { align: 'right' });
  doc.text('Grade', margin + 165, y + 5.3, { align: 'center' });
  doc.text('Status', margin + contentW - 3, y + 5.3, { align: 'right' });
  y += 8;

  const subjectsList = card.subjectBreakdown || [];
  for (let i = 0; i < subjectsList.length; i++) {
    const sb = subjectsList[i];
    if (i % 2 === 1) {
      doc.setFillColor(250, 250, 252);
      doc.rect(margin, y, contentW, 7.6, 'F');
    }
    doc.setDrawColor(226, 232, 240);
    doc.line(margin, y + 7.6, margin + contentW, y + 7.6);

    const pct =
      !sb.isAbsent && sb.obtainedMarks !== null && sb.totalMarks > 0
        ? ((Number(sb.obtainedMarks) / Number(sb.totalMarks)) * 100).toFixed(1)
        : '—';

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(15, 23, 42);
    doc.text(`${sb.subjectName}${sb.subjectCode ? ` (${sb.subjectCode})` : ''}`.slice(0, 38), margin + 3, y + 5.1);

    doc.setFont('courier', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(71, 85, 105);
    doc.text(Number(sb.totalMarks).toFixed(0), margin + 88, y + 5.1, { align: 'right' });
    doc.text(Number(sb.passingMarks).toFixed(0), margin + 109, y + 5.1, { align: 'right' });

    doc.setFont('courier', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text(sb.isAbsent ? 'AB' : Number(sb.obtainedMarks ?? 0).toFixed(1), margin + 132, y + 5.1, { align: 'right' });
    doc.text(pct === '—' ? '—' : `${pct}%`, margin + 149, y + 5.1, { align: 'right' });

    doc.setTextColor(49, 46, 129);
    doc.text(sb.grade || '—', margin + 165, y + 5.1, { align: 'center' });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.8);
    if (sb.isAbsent) {
      doc.setTextColor(180, 83, 9);
      doc.text('ABSENT', margin + contentW - 3, y + 5.1, { align: 'right' });
    } else if (sb.passed) {
      doc.setTextColor(5, 150, 105);
      doc.text('PASS', margin + contentW - 3, y + 5.1, { align: 'right' });
    } else {
      doc.setTextColor(190, 18, 60);
      doc.text('FAIL', margin + contentW - 3, y + 5.1, { align: 'right' });
    }

    y += 7.6;
  }

  // Grand Total Summary Row
  doc.setFillColor(238, 242, 255);
  doc.setDrawColor(165, 180, 252);
  doc.rect(margin, y, contentW, 9, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.setTextColor(30, 27, 75);
  doc.text('GRAND TOTAL / AGGREGATE', margin + 3, y + 5.8);

  doc.setFont('courier', 'bold');
  doc.setFontSize(8.5);
  doc.text(Number(card.totalMarks).toFixed(0), margin + 88, y + 5.8, { align: 'right' });
  doc.text(Number(card.obtainedMarks).toFixed(1), margin + 132, y + 5.8, { align: 'right' });
  doc.text(`${Number(card.percentage).toFixed(1)}%`, margin + 149, y + 5.8, { align: 'right' });
  doc.text(card.grade, margin + 165, y + 5.8, { align: 'center' });

  const gpa = resolveGpaForPercentage(Number(card.percentage), card.gradingRules);
  doc.setFontSize(7.5);
  doc.text(gpa !== '—' ? `GPA ${gpa}` : card.isPassed ? 'PASS' : 'FAIL', margin + contentW - 3, y + 5.8, { align: 'right' });

  y += 15;

  // Attendance Summary Block
  const att = card.attendanceSummary || {
    totalDays: 0,
    presentDays: 0,
    absentDays: 0,
    lateDays: 0,
    leaveDays: 0,
    halfDays: 0,
    attendanceRate: 100,
  };

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text('Term Attendance Summary', margin, y);
  y += 3;

  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(margin, y, contentW, 20, 1.5, 1.5, 'FD');

  const attMetrics = [
    { label: 'Working Days', val: String(att.totalDays) },
    { label: 'Present', val: String(att.presentDays) },
    { label: 'Absent', val: String(att.absentDays) },
    { label: 'Late', val: String(att.lateDays) },
    { label: 'Leave / Half', val: String(att.leaveDays + att.halfDays) },
    { label: 'Attendance %', val: `${Number(att.attendanceRate).toFixed(1)}%` },
  ];
  const cellW = contentW / attMetrics.length;
  attMetrics.forEach((m, idx) => {
    const cx = margin + idx * cellW + 4;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(100, 116, 139);
    doc.text(m.label.toUpperCase(), cx, y + 5.5);

    doc.setFont('courier', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(idx === attMetrics.length - 1 ? 49 : 15, idx === attMetrics.length - 1 ? 46 : 23, idx === attMetrics.length - 1 ? 129 : 42);
    doc.text(m.val, cx, y + 11.2);
  });

  // Attendance Progress Bar inside attendance block
  const barX = margin + 4;
  const barY = y + 14.5;
  const barW = contentW - 8;
  doc.setFillColor(226, 232, 240);
  doc.roundedRect(barX, barY, barW, 2.5, 1, 1, 'F');
  const fillW = Math.max(2, Math.min(barW, (barW * Number(att.attendanceRate || 0)) / 100));
  if (att.attendanceRate >= 85) doc.setFillColor(5, 150, 105);
  else if (att.attendanceRate >= 75) doc.setFillColor(217, 119, 6);
  else doc.setFillColor(190, 18, 60);
  doc.roundedRect(barX, barY, fillW, 2.5, 1, 1, 'F');

  y += 26;

  // Teacher & Principal Remarks
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text('Faculty & Administration Remarks', margin, y);
  y += 3;

  const remarkBoxW = (contentW - 4) / 2;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(margin, y, remarkBoxW, 24, 1.5, 1.5, 'FD');
  doc.roundedRect(margin + remarkBoxW + 4, y, remarkBoxW, 24, 1.5, 1.5, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.2);
  doc.setTextColor(79, 70, 229);
  doc.text('CLASS TEACHER REMARKS', margin + 3, y + 5);
  doc.text('PRINCIPAL / HEAD REMARKS', margin + remarkBoxW + 7, y + 5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(30, 41, 59);
  const teacherLines = doc.splitTextToSize(
    card.teacherRemarks?.trim() || 'Satisfactory academic progress.',
    remarkBoxW - 6,
  );
  doc.text(teacherLines.slice(0, 3), margin + 3, y + 10.5);

  const principalLines = doc.splitTextToSize(
    card.principalRemarks?.trim() || 'Promising term performance.',
    remarkBoxW - 6,
  );
  doc.text(principalLines.slice(0, 3), margin + remarkBoxW + 7, y + 10.5);

  y += 30;

  // Grading Scale Legend
  if (card.gradingRules && card.gradingRules.length > 0) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(71, 85, 105);
    doc.text(`Grading Scale: ${card.gradingScaleName || 'Institutional Standard Scale'}`, margin, y);
    y += 2.5;

    const sortedRules = [...card.gradingRules].sort((a, b) => b.minPercentage - a.minPercentage);
    const legendText = sortedRules
      .map((r) => `${r.grade}: ${r.minPercentage}–${r.maxPercentage}% (${r.remarks})`)
      .join('   |   ');
    const wrappedLegend = doc.splitTextToSize(legendText, contentW);
    doc.setFont('courier', 'normal');
    doc.setFontSize(6.6);
    doc.setTextColor(100, 116, 139);
    doc.text(wrappedLegend.slice(0, 3), margin, y + 3.5);
  }

  // Signature Footer
  const sigY = 266;
  doc.setDrawColor(148, 163, 184);
  doc.line(margin, sigY, margin + 48, sigY);
  doc.line(margin + 66, sigY, margin + 116, sigY);
  doc.line(pageW - margin - 48, sigY, pageW - margin, sigY);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.2);
  doc.setTextColor(51, 65, 85);
  doc.text('Class Teacher Signature', margin, sigY + 4.5);
  doc.text('Controller of Examinations', margin + 66, sigY + 4.5);
  doc.text('Principal Signature & Stamp', pageW - margin - 48, sigY + 4.5);

  doc.setFont('courier', 'normal');
  doc.setFontSize(6.4);
  doc.setTextColor(148, 163, 184);
  const issueDate = card.publishedAt ? String(card.publishedAt).slice(0, 10) : new Date().toISOString().slice(0, 10);
  doc.text(`Issued: ${issueDate}  |  Student Ref: ${card.admissionNumber}`, margin, 281);
  doc.text('Official Computer-Generated Academic Transcript', pageW - margin, 281, { align: 'right' });
}

export function exportReportCardPdf(card: ReportCardPdfPayload, filename?: string): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  drawReportCardPage(doc, card);
  const safeAdm = card.admissionNumber.replace(/[^a-z0-9-_]+/gi, '-');
  const safeExam = card.examName.replace(/[^a-z0-9-_]+/gi, '-').slice(0, 32);
  doc.save(filename || `Report-Card-${safeAdm}-${safeExam}.pdf`);
}

export function exportBulkReportCardsPdf(cards: ReportCardPdfPayload[], filename?: string): void {
  if (!cards.length) return;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  cards.forEach((card, idx) => {
    if (idx > 0) doc.addPage();
    drawReportCardPage(doc, card);
  });
  const safeExam = cards[0].examName.replace(/[^a-z0-9-_]+/gi, '-').slice(0, 32);
  doc.save(filename || `Term-Report-Cards-${safeExam}-${cards.length}students.pdf`);
}
