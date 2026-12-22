import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { api } from '../../src/client';
import { queryClient } from '../../src/query';
import { useSession } from '../../src/session';
import { Button, Card, colors, day, Empty, Screen, styles } from '../../src/ui';

const CATEGORIES = [
  ['all', 'All'], ['fee_alert', 'Fees'], ['attendance_alert', 'Attendance'], ['exam_alert', 'Exams'], ['approval_alert', 'Approvals'], ['announcement', 'News'],
];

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
    <Screen query={query}>
      <View style={styles.wrap}>
        {CATEGORIES.map(([id, label]) => (
          <Button key={id} kind="chip" title={label} selected={category === id} onPress={() => setCategory(id)} />
        ))}
      </View>
      {query.data?.unreadCount ? <Button title={`Mark all read (${query.data.unreadCount} unread)`} kind="plain" onPress={() => mark('/mobile/notifications/mark-all-read')} /> : null}
      {error ? <Text style={styles.muted}>{error}</Text> : null}
      {query.data?.notifications.length === 0 ? <Empty text="No notifications." /> : null}
      {query.data?.notifications.map((n: any) => (
        <Pressable
          key={n.id}
          accessibilityRole="button"
          accessibilityLabel={`${n.isRead ? '' : 'Unread. '}${n.title}. ${n.message}`}
          onPress={() => !n.isRead && mark(`/mobile/notifications/${n.id}/read`)}
        >
          <Card>
            <Text style={[styles.heading, !n.isRead && { color: colors.primary }]}>{n.isRead ? '' : '● '}{n.title}</Text>
            <Text style={styles.text}>{n.message}</Text>
            <Text style={styles.muted}>{day(n.createdAt)}</Text>
          </Card>
        </Pressable>
      ))}
    </Screen>
  );
}
