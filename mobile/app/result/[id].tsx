import { useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import { usePortal } from '../../src/portal';
import { Badge, Card, Empty, Line, Loading, Page, Ring, styles, Text } from '../../src/ui';

export default function Result() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { query, student } = usePortal();
  const found = student?.academics.reportCards.find((r: any) => r.report.id === id);
  if (!found) return <Page query={query}>{query.isLoading ? <Loading /> : <Empty text="This result is no longer available." />}</Page>;
  const { report, exam } = found;
  return (
    <Page query={query}>
      <Card title={exam.name} right={<Badge status={report.isPassed ? 'Passed' : 'Not passed'} tone={report.isPassed ? 'ok' : 'danger'} />}>
        <View style={{ alignItems: 'center', gap: 8 }}>
          <Ring size={140} percent={report.percentage} tone={report.isPassed ? 'ok' : 'danger'} />
          <Text style={styles.heading}>Grade {report.grade}</Text>
          <Text style={styles.muted}>{student!.student.fullName}</Text>
        </View>
      </Card>
      <Card title="Subjects">
        {(report.subjectBreakdown ?? []).map((s: any) => (
          <Line key={s.subjectId} left={s.subjectName} right={s.isAbsent ? 'Absent' : `${s.obtainedMarks ?? '—'} / ${s.totalMarks}`} />
        ))}
      </Card>
      {report.teacherRemarks ? (
        <Card title="Teacher's remarks">
          <Text style={styles.text}>{report.teacherRemarks}</Text>
        </Card>
      ) : null}
    </Page>
  );
}
