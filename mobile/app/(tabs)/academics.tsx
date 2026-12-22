import { useState } from 'react';
import { Text, View } from 'react-native';
import { api } from '../../src/client';
import { ChildSwitcher, usePortal } from '../../src/portal';
import { queryClient } from '../../src/query';
import { useSession } from '../../src/session';
import { Button, Card, day, Empty, Field, Line, Screen, styles } from '../../src/ui';

const DAYS = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export default function Academics() {
  const { role } = useSession();
  const { query, data, student } = usePortal();
  const a = student?.academics;
  const canSubmit = role === 'student';
  return (
    <Screen query={query}>
      <ChildSwitcher items={data?.children} />
      {!a ? <Empty text="Nothing to show yet." /> : null}
      {a ? (
        <>
          <Text style={styles.title}>Homework</Text>
          {a.assignments.length === 0 ? <Empty text="No homework." /> : null}
          {a.assignments.map((h: any) => (
            <Homework key={h.id} item={h} submission={a.submissions.find((s: any) => s.assignmentId === h.id)} canSubmit={canSubmit} />
          ))}

          {a.quizzes.length ? <Text style={styles.title}>Quizzes</Text> : null}
          {a.quizzes.map((q: any) => (
            <Quiz key={q.id} quiz={q} attempt={a.quizAttempts.find((t: any) => t.quizId === q.id)} canTake={canSubmit} />
          ))}

          <Text style={styles.title}>Results</Text>
          {a.reportCards.length === 0 ? <Empty text="No published results." /> : null}
          {a.reportCards.map(({ report, exam }: any) => (
            <Card key={report.id} title={exam.name}>
              <Line left="Overall" right={`${report.percentage}% · ${report.grade}`} tone={report.isPassed ? 'ok' : 'danger'} />
              {(report.subjectBreakdown ?? []).map((s: any) => (
                <Line key={s.subjectId} left={s.subjectName} right={s.isAbsent ? 'Absent' : `${s.obtainedMarks ?? '—'} / ${s.totalMarks}`} />
              ))}
              {report.teacherRemarks ? <Text style={styles.muted}>{report.teacherRemarks}</Text> : null}
            </Card>
          ))}

          <Text style={styles.title}>Timetable</Text>
          {[...new Set<number>(a.timetable.map((t: any) => t.dayOfWeek))].sort().map((d) => (
            <Card key={d} title={DAYS[d] ?? `Day ${d}`}>
              {a.timetable
                .filter((t: any) => t.dayOfWeek === d)
                .sort((x: any, y: any) => String(x.periodCode).localeCompare(String(y.periodCode), undefined, { numeric: true }))
                .map((t: any) => <Line key={t.id} left={`${t.periodCode} · ${t.subjectName}`} right={t.classroomCode ?? ''} />)}
            </Card>
          ))}

          {a.libraryIssues.length ? (
            <Card title="Library">
              {a.libraryIssues.map(({ issue, book }: any) => (
                <Line key={issue.id} left={book.title} right={issue.status ?? day(issue.dueDate)} />
              ))}
            </Card>
          ) : null}
        </>
      ) : null}
    </Screen>
  );
}

function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(path: string, body: object) {
    setBusy(true);
    setError('');
    try {
      await api(path, { method: 'POST', body });
      await queryClient.invalidateQueries();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, submit };
}

function Homework({ item, submission, canSubmit }: { item: any; submission: any; canSubmit: boolean }) {
  const [text, setText] = useState('');
  const { busy, error, submit } = useSubmit();
  return (
    <Card title={item.title}>
      <Text style={styles.muted}>{item.subjectName} · due {day(item.dueAt)}</Text>
      {item.instructions ? <Text style={styles.text}>{item.instructions}</Text> : null}
      {submission ? (
        <Line left="Submitted" right={submission.marksAwarded === null ? 'Not graded yet' : `${submission.marksAwarded} / ${item.maxMarks}`} />
      ) : canSubmit ? (
        <>
          <Field label="Your answer" value={text} onChangeText={setText} multiline />
          <Button title="Submit" disabled={busy || !text.trim()} onPress={() => submit(`/lms/assignments/${item.id}/submit`, { submissionText: text })} />
        </>
      ) : (
        <Text style={styles.muted}>Not submitted.</Text>
      )}
      {submission?.teacherFeedback ? <Text style={styles.muted}>{submission.teacherFeedback}</Text> : null}
      {error ? <Text style={styles.muted}>{error}</Text> : null}
    </Card>
  );
}

function Quiz({ quiz, attempt, canTake }: { quiz: any; attempt: any; canTake: boolean }) {
  const [open, setOpen] = useState(false);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const { busy, error, submit } = useSubmit();
  return (
    <Card title={quiz.title}>
      <Text style={styles.muted}>{quiz.subjectName}</Text>
      {attempt ? <Line left="Score" right={attempt.score ?? 'Submitted'} /> : null}
      {!attempt && canTake && !open ? <Button title="Start" onPress={() => setOpen(true)} /> : null}
      {!attempt && open ? (
        <>
          {quiz.questions.map((q: any) => (
            <View key={q.id} style={{ gap: 6 }}>
              <Text style={styles.text}>{q.questionText}</Text>
              {q.options.map((option: string, i: number) => (
                <Button key={i} kind="chip" title={option} selected={answers[q.id] === i} onPress={() => setAnswers({ ...answers, [q.id]: i })} />
              ))}
            </View>
          ))}
          <Button title="Submit quiz" disabled={busy || Object.keys(answers).length < quiz.questions.length} onPress={() => submit(`/lms/quizzes/${quiz.id}/attempt`, { answers })} />
        </>
      ) : null}
      {error ? <Text style={styles.muted}>{error}</Text> : null}
    </Card>
  );
}
