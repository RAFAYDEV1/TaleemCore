import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { formatDate, todayPeriods } from '../../src/format';
import { useHeader, ChildSwitcher, usePortal } from '../../src/portal';
import { Badge, Button, Card, Empty, Line, Loading, Row, Screen, styles, Text } from '../../src/ui';

const DAYS = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export default function Academics() {
  const header = useHeader();
  const { query, data, student } = usePortal();
  const a = student?.academics;
  return (
    <Screen {...header} query={query} title="Academics" subtitle={student?.student.fullName}>
      <ChildSwitcher />
      {query.isLoading ? <Loading /> : null}
      {data && !a ? <Empty icon="book-outline" title="Nothing yet" text="Homework, results and timetable will appear here." /> : null}
      {a ? (
        <>
          <Card title="Homework">
            {a.assignments.length === 0 ? <Text style={styles.muted}>No homework.</Text> : null}
            {a.assignments.map((h: any) => {
              const done = a.submissions.some((s: any) => s.assignmentId === h.id);
              return (
                <Row
                  key={h.id}
                  icon="document-text-outline"
                  tone={done ? 'ok' : 'warn'}
                  title={h.title}
                  detail={`${h.subjectName} · due ${formatDate(h.dueAt)}`}
                  right={<Badge status={done ? 'Done' : 'To do'} tone={done ? 'ok' : 'warn'} />}
                  onPress={() => router.push(`/homework/${h.id}`)}
                />
              );
            })}
          </Card>

          <Card title="Results">
            {a.reportCards.length === 0 ? <Text style={styles.muted}>No published results.</Text> : null}
            {a.reportCards.map(({ report, exam }: any) => (
              <Row
                key={report.id}
                icon="ribbon-outline"
                tone={report.isPassed ? 'ok' : 'danger'}
                title={exam.name}
                detail={`${report.percentage}% · Grade ${report.grade}`}
                onPress={() => router.push(`/result/${report.id}`)}
              />
            ))}
          </Card>

          <Card title="Quiz marks">
            {a.quizAttempts.length === 0 ? <Text style={styles.muted}>No quiz marks yet.</Text> : null}
            {a.quizAttempts.map((t: any) => {
              const quiz = a.quizzes.find((q: any) => q.id === t.quizId);
              const total = quiz?.questions?.reduce((n: number, q: any) => n + Number(q.marks || 0), 0);
              return <Line key={t.quizId} left={quiz ? `${quiz.title} · ${quiz.subjectName}` : 'Quiz'} right={total ? `${t.score ?? '—'} / ${total}` : String(t.score ?? '—')} />;
            })}
          </Card>

          <Timetable entries={a.timetable} />

          {a.libraryIssues.length ? (
            <Card title="Library">
              {a.libraryIssues.map(({ issue, book }: any) => (
                <Line key={issue.id} left={book.title} right={issue.status ?? formatDate(issue.dueDate)} />
              ))}
            </Card>
          ) : null}
        </>
      ) : null}
    </Screen>
  );
}

/** One day at a time, starting on today. */
function Timetable({ entries }: { entries: any[] }) {
  const days = [...new Set<number>(entries.map((t) => t.dayOfWeek))].sort();
  const [picked, setPicked] = useState<number>();
  const today = new Date().getDay();
  const day = picked ?? (days.includes(today) ? today : days[0]);
  if (!days.length) return null;
  const periods = todayPeriods<any>(entries.map((t) => ({ ...t, dayOfWeek: t.dayOfWeek === day ? today : -1 })));
  return (
    <Card title="Timetable">
      <View style={styles.wrap}>
        {days.map((d) => (
          <Button key={d} kind="chip" title={(DAYS[d] ?? `Day ${d}`).slice(0, 3)} selected={d === day} onPress={() => setPicked(d)} />
        ))}
      </View>
      {periods.map((t) => (
        <View key={t.id} style={styles.row}>
          <Badge status={String(t.periodCode)} tone="primary" />
          <Text style={[styles.text, { flex: 1 }]}>{t.subjectName}</Text>
          <Text style={styles.muted}>{t.classroomCode}</Text>
        </View>
      ))}
    </Card>
  );
}
