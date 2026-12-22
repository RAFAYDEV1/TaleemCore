import { Text } from 'react-native';
import { ChildSwitcher, usePortal } from '../../src/portal';
import { Card, Empty, Line, Screen, styles } from '../../src/ui';

export default function Attendance() {
  const { query, data, student } = usePortal();
  const summary = student?.attendanceSummary;
  return (
    <Screen query={query}>
      <ChildSwitcher items={data?.children} />
      {summary ? (
        <>
          <Card title={`${summary.attendanceRate}% this academic year`}>
            {summary.isLowAttendance ? <Text style={[styles.text, { color: '#b91c1c' }]}>Below the school minimum of {summary.threshold}%.</Text> : null}
            <Line left="Present" right={summary.presentDays} />
            <Line left="Late" right={summary.lateDays} />
            <Line left="Absent" right={summary.absentDays} />
          </Card>
          <Card title="Recent days">
            {summary.recentRecords.map((r: any) => (
              <Line key={r.id} left={r.attendanceDate} right={r.status} tone={r.status === 'absent' ? 'danger' : undefined} />
            ))}
          </Card>
        </>
      ) : (
        <Empty text="No attendance to show." />
      )}
    </Screen>
  );
}
