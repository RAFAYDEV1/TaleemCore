import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { api, outbox } from '../../src/client';
import { usePortal } from '../../src/portal';
import { queryClient } from '../../src/query';
import { useSession } from '../../src/session';
import { mergeRegister } from '../../src/outbox';
import { Button, Card, Empty, Field, Line, Loading, Screen, styles } from '../../src/ui';

const STATUSES = ['present', 'absent', 'late', 'leave'];
const today = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
};

export default function Classes() {
  const { query, data } = usePortal();
  const [sectionId, setSectionId] = useState<string>();
  const sections = [...new Map<string, any>((data?.assignedClasses ?? []).map((c: any) => [c.sectionId, c])).values()];
  return (
    <Screen query={query}>
      <Text style={styles.title}>Attendance</Text>
      {sections.length === 0 ? <Empty text="No classes assigned." /> : null}
      <View style={styles.wrap}>
        {sections.map((c) => (
          <Button key={c.sectionId} kind="chip" title={`${c.className} ${c.sectionName}`} selected={sectionId === c.sectionId} onPress={() => setSectionId(c.sectionId)} />
        ))}
      </View>
      {sectionId ? <Register key={`${sectionId}|${today()}`} sectionId={sectionId} date={today()} /> : null}

      <Text style={styles.title}>Grade homework</Text>
      {(data?.submissions ?? []).filter((s: any) => s.marksAwarded === null).map((s: any) => (
        <Grade key={s.id} submission={s} assignment={data.assignments.find((a: any) => a.id === s.assignmentId)} />
      ))}
      {data && !data.ungradedSubmissionsCount ? <Empty text="Nothing waiting to be graded." /> : null}

      <Leave />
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
  const [notice, setNotice] = useState('');
  const students: any[] = roster.data?.roster ?? [];
  const statusOf = (s: any) => marks[s.studentId] ?? s.status;

  // Show marks that are saved on the phone but not yet sent.
  useEffect(() => {
    outbox.queued(uid, key).then((body: any) => {
      if (body) setMarks((current) => ({ ...Object.fromEntries(body.entries.map((e: any) => [e.studentId, e.status])), ...current }));
    });
  }, [uid, key]);

  async function save() {
    // Only what the teacher set, so a later send does not undo corrections made elsewhere.
    const entries = students.filter((s) => marks[s.studentId] !== undefined).map((s) => ({
      studentId: s.studentId, enrollmentId: s.enrollmentId, classId: s.classId, sectionId: s.sectionId, status: statusOf(s), remarks: s.remarks,
    }));
    await outbox.add({ key, uid, campusId, body: { date, entries } }, mergeRegister);
    setNotice('Saved on this phone. Sending…');
    const { pending, rejected } = await outbox.flush(uid);
    setNotice(rejected.length ? `The school rejected it: ${rejected[0]}` : pending ? 'Saved on this phone. It will be sent when you are back online.' : 'Attendance saved.');
    queryClient.invalidateQueries({ queryKey: [uid, 'roster'] });
  }

  if (roster.isLoading) return <Loading />;
  if (!roster.data) return <Empty text={roster.error?.message ?? 'Connect to the internet to load this class.'} />;
  return (
    <Card title={date}>
      <Button title="Mark all present" kind="plain" onPress={() => setMarks(Object.fromEntries(students.map((s) => [s.studentId, 'present'])))} />
      {students.map((s) => (
        <View key={s.studentId} style={{ gap: 4 }}>
          <Text style={styles.text}>{s.rollNumber ? `${s.rollNumber}. ` : ''}{s.fullName}</Text>
          <View style={styles.wrap}>
            {STATUSES.map((status) => (
              <Button key={status} kind="chip" title={status} selected={statusOf(s) === status} onPress={() => setMarks((m) => ({ ...m, [s.studentId]: status }))} />
            ))}
          </View>
        </View>
      ))}
      <Button title="Save attendance" disabled={!students.some((s) => marks[s.studentId] !== undefined)} onPress={save} />
      {notice ? <Text style={styles.muted} accessibilityLiveRegion="polite">{notice}</Text> : null}
    </Card>
  );
}

function Grade({ submission, assignment }: { submission: any; assignment: any }) {
  const [marks, setMarks] = useState('');
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const max = Number(assignment?.maxMarks ?? 0);
  const value = Number(marks);
  const valid = marks.trim() !== '' && value >= 0 && value <= max;

  async function save() {
    setError('');
    try {
      await api(`/lms/submissions/${submission.id}/grade`, { method: 'PATCH', body: { marksAwarded: value, teacherFeedback: feedback } });
      await queryClient.invalidateQueries();
    } catch (err: any) {
      setError(err.message);
    }
  }

  return (
    <Card title={submission.studentName}>
      <Text style={styles.muted}>{assignment?.title}</Text>
      <Text style={styles.text}>{submission.submissionText}</Text>
      <Field label={`Marks out of ${max}`} value={marks} onChangeText={setMarks} keyboardType="decimal-pad" />
      <Field label="Feedback" value={feedback} onChangeText={setFeedback} />
      <Button title="Save grade" disabled={!valid} onPress={save} />
      {error ? <Text style={styles.muted}>{error}</Text> : null}
    </Card>
  );
}

function Leave() {
  const { bootstrap, campusId } = useSession();
  const { data } = usePortal();
  const [startDate, setStart] = useState(today());
  const [endDate, setEnd] = useState(today());
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState('');
  const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
  const employeeId = data?.teacher?.id ?? bootstrap.user.linkedEmployeeId;

  async function apply() {
    setNotice('');
    try {
      await api('/attendance/leaves', { method: 'POST', campusId, body: { applicantType: 'employee', employeeId, startDate, endDate, reason } });
      setReason('');
      setNotice('Leave request sent.');
      queryClient.invalidateQueries();
    } catch (err: any) {
      setNotice(err.message);
    }
  }

  return (
    <Card title="Apply for leave">
      <Field label="From (YYYY-MM-DD)" value={startDate} onChangeText={setStart} />
      <Field label="To (YYYY-MM-DD)" value={endDate} onChangeText={setEnd} />
      <Field label="Reason" value={reason} onChangeText={setReason} />
      <Button title="Send request" disabled={!employeeId || !reason.trim() || !isDate(startDate) || !isDate(endDate) || endDate < startDate} onPress={apply} />
      {notice ? <Text style={styles.muted}>{notice}</Text> : null}
      {(data?.leaveApplications ?? []).slice(0, 5).map((l: any) => (
        <Line key={l.id} left={`${l.startDate} to ${l.endDate}`} right={l.status} />
      ))}
    </Card>
  );
}
