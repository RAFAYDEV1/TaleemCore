import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { api, outbox } from '../../src/client';
import { formatDate, toIsoDate } from '../../src/format';
import { mergeRegister } from '../../src/outbox';
import { useHeader, usePortal } from '../../src/portal';
import { queryClient } from '../../src/query';
import { useSession } from '../../src/session';
import { useSubmit } from '../../src/submit';
import { Avatar, Badge, Button, Card, confirm, DateField, Empty, Field, Hero, InputRef, Loading, Notice, Screen, styles, Text, useToast } from '../../src/ui';

const STATUSES = ['present', 'absent', 'late', 'leave'];
const today = () => toIsoDate(new Date());

export default function Classes() {
  const header = useHeader();
  const { query, data } = usePortal();
  const [sectionId, setSectionId] = useState<string>();
  const sections = [...new Map<string, any>((data?.assignedClasses ?? []).map((c: any) => [c.sectionId, c])).values()];
  return (
    <Screen {...header} query={query} title="My classes" subtitle="Attendance, grading and leave">
      {query.isLoading ? <Loading /> : null}
      {data && sections.length === 0 ? <Empty title="No classes" text="No classes are assigned to you yet." /> : null}
      {sections.length ? (
        <Card title="Take attendance">
          <View style={styles.wrap}>
            {sections.map((c) => (
              <Button key={c.sectionId} kind="chip" title={`${c.className} ${c.sectionName}`} selected={sectionId === c.sectionId} onPress={() => setSectionId(c.sectionId)} />
            ))}
          </View>
        </Card>
      ) : null}
      {sections.filter((c) => c.sectionId === sectionId).map((c) => (
        <Hero key={c.sectionId} pill={formatDate(today())} title={`${c.className} ${c.sectionName}`} tags={[`${c.studentCount} students`, ...new Set<string>(data.assignedClasses.filter((a: any) => a.sectionId === c.sectionId).map((a: any) => a.subjectName))]} icon="easel-outline" />
      ))}
      {sectionId ? <Register key={`${sectionId}|${today()}`} sectionId={sectionId} date={today()} /> : null}

      {data ? <Text style={styles.section}>Grade homework</Text> : null}
      {(data?.submissions ?? []).filter((s: any) => s.marksAwarded === null).map((s: any) => (
        <Grade key={s.id} submission={s} assignment={data.assignments.find((a: any) => a.id === s.assignmentId)} />
      ))}
      {data && !data.ungradedSubmissionsCount ? <Empty icon="checkmark-done-outline" text="Nothing waiting to be graded." /> : null}

      {data ? <Leave /> : null}
    </Screen>
  );
}

function Register({ sectionId, date }: { sectionId: string; date: string }) {
  const { uid, bootstrap, ...session } = useSession();
  // Fixed at save time: a send after a campus switch on the web must still land on this campus.
  const campusId = session.campusId ?? bootstrap.user.activeCampusId;
  const key = `${sectionId}|${date}`;
  const roster = useQuery({
    queryKey: [uid, 'roster', sectionId, date, campusId],
    queryFn: () => api(`/attendance/students?sectionId=${sectionId}&date=${date}`, { campusId }),
  });
  const [marks, setMarks] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<{ tone: 'ok' | 'warn' | 'danger'; text: string }>();
  const toast = useToast();
  const students: any[] = roster.data?.roster ?? [];
  const statusOf = (s: any) => marks[s.studentId] ?? s.status;
  const changed = students.filter((s) => marks[s.studentId] !== undefined);

  // Show marks that are saved on the phone but not yet sent.
  useEffect(() => {
    outbox.queued(uid, key).then((body: any) => {
      if (body) setMarks((current) => ({ ...Object.fromEntries(body.entries.map((e: any) => [e.studentId, e.status])), ...current }));
    });
  }, [uid, key]);

  async function save() {
    // Only what the teacher set, so a later send does not undo corrections made elsewhere.
    const entries = changed.map((s) => ({
      studentId: s.studentId, enrollmentId: s.enrollmentId, classId: s.classId, sectionId: s.sectionId, status: statusOf(s), remarks: s.remarks,
    }));
    await outbox.add({ key, uid, campusId, body: { date, entries } }, mergeRegister);
    const { pending, rejected } = await outbox.flush(uid);
    if (rejected.length) setNotice({ tone: 'danger', text: `The school rejected it: ${rejected[0]}` });
    else if (pending) setNotice({ tone: 'warn', text: 'Saved on this phone. It will be sent when you are back online.' });
    else {
      setNotice(undefined);
      toast('Attendance saved');
    }
    queryClient.invalidateQueries({ queryKey: [uid, 'roster'] });
  }

  const confirmSave = () => {
    const summary = STATUSES.map((status) => [status, students.filter((s) => statusOf(s) === status).length] as const)
      .filter(([, n]) => n)
      .map(([status, n]) => `${n} ${status}`)
      .join(', ');
    confirm('Save attendance?', summary, 'Save', () => void save());
  };

  if (roster.isLoading) return <Loading />;
  if (!roster.data) return <Empty icon="cloud-offline-outline" text={roster.error?.message ?? 'Connect to the internet to load this class.'} action={{ title: 'Try again', onPress: () => void roster.refetch() }} />;
  return (
    <Card title={formatDate(date)}>
      {/* Approved leave stays: the office already decided it. */}
      <Button title="Mark all present" kind="soft" icon="checkmark-done-outline" onPress={() => setMarks(Object.fromEntries(students.filter((s) => s.status !== 'leave').map((s) => [s.studentId, 'present'])))} />
      {students.map((s) => (
        <View key={s.studentId} style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Avatar name={s.fullName} size={34} />
            <Text style={[styles.text, { flex: 1 }]}>{s.rollNumber ? `${s.rollNumber}. ` : ''}{s.fullName}</Text>
            {statusOf(s) ? <Badge status={statusOf(s)} /> : null}
          </View>
          <View style={styles.wrap}>
            {STATUSES.map((status) => (
              <Button key={status} kind="chip" title={status} selected={statusOf(s) === status} onPress={() => setMarks((m) => ({ ...m, [s.studentId]: status }))} />
            ))}
          </View>
        </View>
      ))}
      <Button title="Save attendance" icon="save-outline" disabled={!changed.length} onPress={confirmSave} />
      {notice ? <Notice tone={notice.tone} text={notice.text} /> : null}
    </Card>
  );
}

function Grade({ submission, assignment }: { submission: any; assignment: any }) {
  const [marks, setMarks] = useState('');
  const [feedback, setFeedback] = useState('');
  const { busy, error, submit } = useSubmit();
  const toast = useToast();
  const feedbackRef = useRef<InputRef>(null);
  const max = Number(assignment?.maxMarks ?? 0);
  const value = Number(marks);
  const valid = marks.trim() !== '' && value >= 0 && value <= max;

  async function save() {
    if (await submit(`/lms/submissions/${submission.id}/grade`, { marksAwarded: value, teacherFeedback: feedback }, 'PATCH')) toast('Grade saved');
  }

  return (
    <Card title={submission.studentName}>
      <Text style={styles.muted}>{assignment?.title}</Text>
      <Text style={styles.text}>{submission.submissionText}</Text>
      <Field label={`Marks out of ${max}`} value={marks} onChangeText={setMarks} keyboardType="decimal-pad" error={marks.trim() && !valid ? `Enter a number from 0 to ${max}.` : undefined} onSubmitEditing={() => feedbackRef.current?.focus()} />
      <Field label="Feedback (optional)" value={feedback} onChangeText={setFeedback} inputRef={feedbackRef} />
      <Button title={busy ? 'Saving…' : 'Save grade'} disabled={!valid || busy} onPress={save} />
      {error ? <Notice tone="danger" text={error} /> : null}
    </Card>
  );
}

function Leave() {
  const { bootstrap, campusId } = useSession();
  const { data } = usePortal();
  const [startDate, setStart] = useState(today());
  const [endDate, setEnd] = useState(today());
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const employeeId = data?.teacher?.id ?? bootstrap.user.linkedEmployeeId;
  const badRange = endDate < startDate;

  async function apply() {
    setError('');
    setBusy(true);
    try {
      await api('/attendance/leaves', { method: 'POST', campusId, body: { applicantType: 'employee', employeeId, startDate, endDate, reason } });
      setReason('');
      toast('Leave request sent');
      queryClient.invalidateQueries();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Apply for leave">
      <DateField label="From" value={startDate} onChange={setStart} />
      <DateField label="To" value={endDate} onChange={setEnd} error={badRange ? 'The end date is before the start date.' : undefined} />
      <Field label="Reason" value={reason} onChangeText={setReason} placeholder="Why do you need leave?" />
      <Button title={busy ? 'Sending…' : 'Send request'} disabled={busy || !employeeId || !reason.trim() || badRange} onPress={apply} />
      {error ? <Notice tone="danger" text={error} /> : null}
      {(data?.leaveApplications ?? []).slice(0, 5).map((l: any) => (
        <View key={l.id} style={styles.row}>
          <Text style={[styles.text, { flex: 1 }]}>{formatDate(l.startDate)} – {formatDate(l.endDate)}</Text>
          <Badge status={l.status} />
        </View>
      ))}
    </Card>
  );
}
