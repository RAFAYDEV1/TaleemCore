import { tr } from '../../src/i18n';
import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { formatDate } from '../../src/format';
import { noticeIcon } from '../../src/notices';
import { useHeader, useInbox } from '../../src/portal';
import { useSubmit } from '../../src/submit';
import { Button, Card, colors, Empty, Loading, Notice, Row, Screen, styles, useToast } from '../../src/ui';

const CATEGORIES = [
  ['all', 'All'], ['fee_alert', 'Fees'], ['attendance_alert', 'Attendance'], ['exam_alert', 'Exams'], ['approval_alert', 'Approvals'], ['announcement', 'News'],
];

export default function Inbox() {
  const header = useHeader();
  const [category, setCategory] = useState('all');
  const query = useInbox(category);
  const { busy, error, submit } = useSubmit();
  const toast = useToast();
  const items: any[] = query.data?.notifications ?? [];

  return (
    <Screen {...header} query={query} title={tr('Notices')} subtitle={query.data ? (query.data.unreadCount ? tr('{n} unread', { n: query.data.unreadCount }) : tr('All read')) : undefined}>
      <Card>
        <View style={styles.wrap}>
          {CATEGORIES.map(([id, label]) => (
            <Button key={id} kind="chip" title={tr(label)} selected={category === id} onPress={() => setCategory(id)} />
          ))}
        </View>
      </Card>
      {query.data?.unreadCount ? (
        <Button title={tr('Mark all read')} kind="soft" icon="checkmark-done-outline" disabled={busy} onPress={async () => (await submit('/mobile/notifications/mark-all-read', {})) && toast(tr('All marked as read'))} />
      ) : null}
      {error ? <Notice tone="danger" text={error} /> : null}
      {query.isLoading ? <Loading /> : null}
      {query.data && !items.length ? <Empty icon="notifications-off-outline" title={tr('No notices')} text={tr('New messages from your school will show here.')} /> : null}
      {items.length ? (
        <Card>
          {items.map((n) => (
            <Row
              key={n.id}
              icon={noticeIcon(n.category)}
              tone={n.isRead ? 'neutral' : 'primary'}
              title={n.title}
              detail={`${formatDate(n.createdAt)} · ${n.message}`}
              right={n.isRead ? null : <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.primary }} accessibilityLabel={tr('Unread')} />}
              onPress={() => router.push(`/notice/${n.id}`)}
            />
          ))}
        </Card>
      ) : null}
    </Screen>
  );
}
