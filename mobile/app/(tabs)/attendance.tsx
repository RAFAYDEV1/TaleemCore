import { View } from 'react-native';
import { formatDate } from '../../src/format';
import { useHeader, ChildSwitcher, usePortal } from '../../src/portal';
import { Badge, Card, Empty, Loading, Notice, Ring, Screen, Stat, styles, Text } from '../../src/ui';

export default function Attendance() {
  const header = useHeader();
  const { query, data, student } = usePortal();
  const summary = student?.attendanceSummary;
  return (
    <Screen {...header} query={query} title="Attendance" subtitle="This academic year">
      <ChildSwitcher />
      {query.isLoading ? <Loading /> : null}
      {summary ? (
        <>
          <Card>
            <View style={{ alignItems: 'center', gap: 10, paddingVertical: 8 }}>
              <Ring size={150} percent={summary.attendanceRate} tone={summary.isLowAttendance ? 'danger' : 'ok'} />
              <Text style={styles.muted}>{student!.student.fullName}</Text>
            </View>
            {summary.isLowAttendance ? <Notice tone="danger" text={`Below the school minimum of ${summary.threshold}%.`} /> : null}
          </Card>
          <View style={styles.wrap}>
            <Stat icon="checkmark-circle-outline" tone="ok" label="Present" value={summary.presentDays - summary.lateDays} />
            <Stat icon="time-outline" tone="warn" label="Late" value={summary.lateDays} />
            <Stat icon="close-circle-outline" tone="danger" label="Absent" value={summary.absentDays} />
          </View>
          <Card title="Recent days">
            {summary.recentRecords.map((r: any) => (
              <View key={r.id} style={styles.row}>
                <Text style={styles.text}>{formatDate(r.attendanceDate)}</Text>
                <Badge status={r.status} />
              </View>
            ))}
          </Card>
        </>
      ) : !query.isLoading ? (
        <Empty icon="calendar-outline" text="No attendance to show." />
      ) : null}
    </Screen>
  );
}
