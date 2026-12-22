import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { api } from '../../src/client';
import { queryClient } from '../../src/query';
import { useSession } from '../../src/session';
import { Button, Card, colors, day, Empty, IconBubble, IconName, Loading, Notice, Screen, styles } from '../../src/ui';

const CATEGORIES = [
  ['all', 'All'], ['fee_alert', 'Fees'], ['attendance_alert', 'Attendance'], ['exam_alert', 'Exams'], ['approval_alert', 'Approvals'], ['announcement', 'News'],
];

const ICONS: Record<string, IconName> = { fee_alert: 'wallet-outline', attendance_alert: 'calendar-outline', exam_alert: 'school-outline', approval_alert: 'document-text-outline' };

export default function Inbox() {
  const { uid } = useSession();
  const [category, setCategory] = useState('all');
  const query = useQuery({ queryKey: [uid, 'inbox', category], queryFn: () => api(`/mobile/notifications?category=${category}`) });
  const [error, setError] = useState('');

  async function mark(path: string) {
    setError('');
    try {
      await api(path, { method: 'POST' });
      await queryClient.invalidateQueries({ queryKey: [uid] });
    } catch (err: any) {
      setError(err.message);
    }
  }

  return (
    <Screen query={query} title="Inbox" subtitle={query.data ? (query.data.unreadCount ? `${query.data.unreadCount} unread` : 'All caught up') : undefined}>
      <Card>
        <View style={styles.wrap}>
          {CATEGORIES.map(([id, label]) => (
            <Button key={id} kind="chip" title={label} selected={category === id} onPress={() => setCategory(id)} />
          ))}
        </View>
      </Card>
      {query.isLoading ? <Loading /> : null}
      {query.data?.unreadCount ? <Button title="Mark all read" kind="soft" icon="checkmark-done-outline" onPress={() => mark('/mobile/notifications/mark-all-read')} /> : null}
      {error ? <Notice tone="danger" text={error} /> : null}
      {query.data?.notifications.length === 0 ? <Empty icon="notifications-off-outline" text="No notifications." /> : null}
      {query.data?.notifications.map((n: any) => (
        <Pressable
          key={n.id}
          accessibilityRole="button"
          accessibilityLabel={`${n.isRead ? '' : 'Unread. '}${n.title}. ${n.message}`}
          onPress={() => !n.isRead && mark(`/mobile/notifications/${n.id}/read`)}
        >
          <Card>
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <IconBubble icon={ICONS[n.category] ?? 'megaphone-outline'} tone={n.isRead ? 'neutral' : 'primary'} />
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={[styles.heading, !n.isRead && { color: colors.primary }]}>{n.title}</Text>
                <Text style={styles.text}>{n.message}</Text>
                <Text style={styles.muted}>{day(n.createdAt)}</Text>
              </View>
              {n.isRead ? null : <View style={{ width: 8, height: 8, borderRadius: 4, marginTop: 6, backgroundColor: colors.primary }} />}
            </View>
          </Card>
        </Pressable>
      ))}
    </Screen>
  );
}
