import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert } from 'react-native';
import { formatDate } from '../../src/format';
import { usePortal } from '../../src/portal';
import { useSession } from '../../src/session';
import { useSubmit } from '../../src/submit';
import { Badge, Button, Card, Empty, Field, Line, Loading, Notice, Page, styles, Text, useToast } from '../../src/ui';

export default function Homework() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { role } = useSession();
  const { query, student } = usePortal();
  const toast = useToast();
  const [text, setText] = useState('');
  const { busy, error, submit } = useSubmit();
  const item = student?.academics.assignments.find((h: any) => h.id === id);
  if (!item) return <Page query={query}>{query.isLoading ? <Loading /> : <Empty text="This homework is no longer available." />}</Page>;
  const submission = student.academics.submissions.find((s: any) => s.assignmentId === id);

  const send = () =>
    Alert.alert('Submit homework?', "You can't change your answer after submitting.", [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Submit', onPress: async () => (await submit(`/lms/assignments/${id}/submit`, { submissionText: text })) && toast('Homework submitted') },
    ]);

  return (
    <Page query={query}>
      <Card title={item.title} right={<Badge status={submission ? 'Submitted' : 'To do'} tone={submission ? 'ok' : 'warn'} />}>
        <Line left="Subject" right={item.subjectName} />
        <Line left="Due" right={formatDate(item.dueAt)} />
        <Line left="Marks" right={item.maxMarks} />
        {item.instructions ? <Text style={styles.text}>{item.instructions}</Text> : null}
      </Card>
      {submission ? (
        <Card title="Your submission">
          {submission.submissionText ? <Text style={styles.text}>{submission.submissionText}</Text> : null}
          <Line left="Marks" right={submission.marksAwarded === null ? 'Not graded yet' : `${submission.marksAwarded} / ${item.maxMarks}`} />
          {submission.teacherFeedback ? <Notice text={submission.teacherFeedback} icon="chatbubble-outline" /> : null}
        </Card>
      ) : role === 'student' ? (
        <Card title="Your answer">
          <Field label="Answer" value={text} onChangeText={setText} multiline placeholder="Write your answer here" />
          {error ? <Notice tone="danger" text={error} /> : null}
          <Button title={busy ? 'Submitting…' : 'Submit'} icon="send-outline" disabled={busy || !text.trim()} onPress={send} />
        </Card>
      ) : (
        <Empty icon="hourglass-outline" text="Not submitted yet." />
      )}
    </Page>
  );
}
