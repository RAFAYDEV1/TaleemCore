import { tr } from '../../src/i18n';
import { View } from 'react-native';
import { AttendanceHistory, CheckInCard, useMyAttendance } from '../../src/attendance';
import { formatDate } from '../../src/format';
import { useHeader, ChildSwitcher, usePortal } from '../../src/portal';
import { useSession } from '../../src/session';
import { Badge, Card, Empty, Loading, Notice, Ring, Screen, Stat, styles, Text } from '../../src/ui';

export default function Attendance() {
  const { role } = useSession();
  return role === 'student' || role === 'parent' ? <StudentAttendance /> : <StaffAttendance />;
}

function StaffAttendance() {
  const header = useHeader();
  const query = useMyAttendance();
  return (
    <Screen {...header} query={query} title={tr('Attendance')} subtitle={tr('Your check-ins')}>
      {query.isLoading ? <Loading /> : null}
      <CheckInCard />
      {query.data?.linked ? <AttendanceHistory days={query.data.days} /> : null}
    </Screen>
  );
}

function StudentAttendance() {
  const header = useHeader();
  const { query, data, student } = usePortal();
  const summary = student?.attendanceSummary;
  return (
    <Screen {...header} query={query} title={tr('Attendance')} subtitle={tr('This school year')}>
      <ChildSwitcher />
      {query.isLoading ? <Loading /> : null}
      {summary ? (
        <>
          <Card>
            <View style={{ alignItems: 'center', gap: 10, paddingVertical: 8 }}>
              <Ring size={150} percent={summary.attendanceRate} tone={summary.isLowAttendance ? 'danger' : 'ok'} />
              <Text style={styles.muted}>{student!.student.fullName}</Text>
            </View>
            {summary.isLowAttendance ? <Notice tone="danger" text={tr('Below the school minimum of {n}%.', { n: summary.threshold })} /> : null}
          </Card>
          <View style={styles.wrap}>
            <Stat icon="checkmark-circle-outline" tone="ok" label={tr('Present')} value={summary.presentDays - summary.lateDays} />
            <Stat icon="time-outline" tone="warn" label={tr('Late')} value={summary.lateDays} />
            <Stat icon="close-circle-outline" tone="danger" label={tr('Absent')} value={summary.absentDays} />
          </View>
          <Card title={tr('Recent days')}>
            {summary.recentRecords.map((r: any) => (
              <View key={r.id} style={styles.row}>
                <Text style={styles.text}>{formatDate(r.attendanceDate)}</Text>
                <Badge status={r.status} />
              </View>
            ))}
          </Card>
        </>
      ) : !query.isLoading ? (
        <Empty icon="calendar-outline" text={tr('No attendance to show.')} />
      ) : null}
    </Screen>
  );
}
