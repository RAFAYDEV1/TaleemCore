import { useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import { usePortal } from '../../src/portal';
import { Card, Empty, Hero, IconBubble, Loading, Page, styles, Text } from '../../src/ui';

export default function Result() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { query, student } = usePortal();
  const found = student?.academics.reportCards.find((r: any) => r.report.id === id);
  if (!found) return <Page query={query}>{query.isLoading ? <Loading /> : <Empty text="This result is no longer available." />}</Page>;
  const { report, exam } = found;
  return (
    <Page query={query}>
      <Hero
        pill={exam.name}
        title={`${report.percentage}% overall`}
        tags={[`Grade ${report.grade}`, report.isPassed ? 'Passed' : 'Not passed', student!.student.fullName]}
        icon="ribbon-outline"
      />
      <Card title="Subjects">
        {(report.subjectBreakdown ?? []).map((s: any) => (
          <View key={s.subjectId} style={styles.row}>
            <IconBubble icon="book-outline" size={36} />
            <Text style={[styles.heading, { flex: 1 }]}>{s.subjectName}</Text>
            <Text style={styles.text}>{s.isAbsent ? 'Absent' : `${s.obtainedMarks ?? '—'} / ${s.totalMarks}`}</Text>
          </View>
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
