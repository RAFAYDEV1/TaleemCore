import { useState } from 'react';
import { Text, View } from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { api, signOut } from '../../src/client';
import { ChildSwitcher, usePortal } from '../../src/portal';
import { queryClient } from '../../src/query';
import { useSession } from '../../src/session';
import { Button, Card, Empty, Line, Loading, pkr, Screen, styles } from '../../src/ui';

export default function Home() {
  const { role, bootstrap, campusId, setCampusId } = useSession();
  const { query, data, student } = usePortal();
  const [error, setError] = useState('');

  async function switchCampus(id: string) {
    setError('');
    try {
      await api('/session/switch-campus', { method: 'POST', body: { campusId: id } });
      setCampusId(id);
      queryClient.invalidateQueries();
    } catch (err: any) {
      setError(err.message);
    }
  }

  return (
    <Screen query={query}>
      <Text style={styles.title}>{bootstrap.user.fullName}</Text>
      <Text style={styles.muted}>{bootstrap.organization?.name}</Text>
      {query.isLoading ? <Loading /> : null}

      {role === 'parent' ? <ChildSwitcher items={data?.children} /> : null}
      {student ? (
        <>
          <Card title={student.student.fullName}>
            <Text style={styles.muted}>
              {[student.student.className, student.student.sectionName].filter(Boolean).join(' · ')} · {student.student.admissionNumber}
            </Text>
            <View style={{ alignItems: 'center', padding: 8 }} accessible accessibilityLabel="Student ID QR code">
              <QRCode value={student.student.qrPayload} size={140} />
            </View>
          </Card>
          <Card title="At a glance">
            <Line left="Attendance" right={`${student.attendanceSummary.attendanceRate}%`} tone={student.attendanceSummary.isLowAttendance ? 'danger' : 'ok'} />
            <Line left="Fees due" right={pkr(student.fees.pendingBalance)} tone={student.fees.overdueCount ? 'danger' : undefined} />
          </Card>
        </>
      ) : data && (role === 'student' || role === 'parent') ? (
        <Empty text="No student is linked to this account yet." />
      ) : null}

      {role === 'teacher' && data ? (
        <>
          <Card title="Today">
            {data.timetable.filter((t: any) => t.dayOfWeek === new Date().getDay()).map((t: any) => (
              <Line key={t.id} left={`${t.periodCode} · ${t.subjectName}`} right={`${t.className} ${t.sectionName}`} />
            ))}
            {data.timetable.every((t: any) => t.dayOfWeek !== new Date().getDay()) ? <Text style={styles.muted}>No classes today.</Text> : null}
          </Card>
          <Card>
            <Line left="Homework waiting to be graded" right={data.ungradedSubmissionsCount ?? 0} />
          </Card>
        </>
      ) : null}

      {role === 'admin' && data?.kpis ? (
        <>
          {bootstrap.campuses.length > 1 ? (
            <View style={styles.wrap}>
              {bootstrap.campuses.map((c: any) => (
                <Button key={c.id} kind="chip" title={c.name} selected={(campusId ?? bootstrap.user.activeCampusId) === c.id} onPress={() => switchCampus(c.id)} />
              ))}
            </View>
          ) : null}
          <Card title={data.campus?.name}>
            <Line left="Active students" right={data.kpis.activeStudents} />
            <Line left="Active teachers" right={data.kpis.activeTeachers} />
            <Line left="Attendance rate" right={`${data.kpis.attendanceRate}%`} />
            <Line left="Collected" right={pkr(data.kpis.totalCollected)} tone="ok" />
            <Line left="Outstanding" right={pkr(data.kpis.outstandingFees)} />
            <Line left="Overdue challans" right={data.kpis.overdueChallansCount} tone={data.kpis.overdueChallansCount ? 'danger' : undefined} />
            <Line left="Pending approvals" right={data.kpis.pendingApprovalsCount} />
          </Card>
        </>
      ) : null}

      {error ? <Text style={styles.muted}>{error}</Text> : null}
      <Button title="Sign out" kind="plain" onPress={signOut} />
    </Screen>
  );
}
