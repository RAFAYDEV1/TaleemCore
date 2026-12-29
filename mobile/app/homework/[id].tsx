import { tr } from '../../src/i18n';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { formatDate } from '../../src/format';
import { usePortal } from '../../src/portal';
import { useSession } from '../../src/session';
import { useSubmit } from '../../src/submit';
import { Badge, Button, Card, confirm, Empty, Field, Line, Loading, Notice, Page, styles, Text, useToast } from '../../src/ui';

export default function Homework() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { role } = useSession();
  const { query, student } = usePortal();
  const toast = useToast();
  const [text, setText] = useState('');
  const { busy, error, submit } = useSubmit();
  const item = student?.academics.assignments.find((h: any) => h.id === id);
  if (!item) return <Page query={query}>{query.isLoading ? <Loading /> : <Empty text={tr('This homework is not available now.')} />}</Page>;
  const submission = student.academics.submissions.find((s: any) => s.assignmentId === id);

  const send = () =>
    confirm(tr('Submit homework?'), tr('You cannot change your answer after you submit.'), tr('Submit'), async () => {
      if (await submit(`/lms/assignments/${id}/submit`, { submissionText: text })) toast(tr('Homework submitted'));
    });

  return (
    <Page query={query}>
      <Card title={item.title} right={<Badge status={submission ? 'submitted' : 'to do'} tone={submission ? 'ok' : 'warn'} />}>
        <Line left={tr('Subject')} right={item.subjectName} />
        <Line left={tr('Last date')} right={formatDate(item.dueAt)} />
        <Line left={tr('Marks')} right={item.maxMarks} />
        {item.instructions ? <Text style={styles.text}>{item.instructions}</Text> : null}
      </Card>
      {submission ? (
        <Card title={tr('Your answer')}>
          {submission.submissionText ? <Text style={styles.text}>{submission.submissionText}</Text> : null}
          <Line left={tr('Marks')} right={submission.marksAwarded === null ? tr('Not checked yet') : `${submission.marksAwarded} / ${item.maxMarks}`} />
          {submission.teacherFeedback ? <Notice text={submission.teacherFeedback} icon="chatbubble-outline" /> : null}
        </Card>
      ) : role === 'student' ? (
        <Card title={tr('Your answer')}>
          <Field label={tr('Answer')} value={text} onChangeText={setText} multiline placeholder={tr('Write your answer here')} />
          {error ? <Notice tone="danger" text={error} /> : null}
          <Button title={busy ? tr('Submitting…') : tr('Submit')} icon="send-outline" disabled={busy || !text.trim()} onPress={send} />
        </Card>
      ) : (
        <Empty icon="hourglass-outline" text={tr('Not submitted yet.')} />
      )}
    </Page>
  );
}
