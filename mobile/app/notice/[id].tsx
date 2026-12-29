import { tr } from '../../src/i18n';
import { useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';
import { formatDate } from '../../src/format';
import { noticeIcon } from '../../src/notices';
import { useInbox } from '../../src/portal';
import { useSubmit } from '../../src/submit';
import { Card, Empty, IconBubble, Loading, Page, styles, Text } from '../../src/ui';

export default function NoticeDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const query = useInbox();
  const notice = query.data?.notifications.find((n: any) => n.id === id);
  const { submit } = useSubmit();
  const unread = notice && !notice.isRead;
  useEffect(() => {
    // Opening it is reading it. A failure just leaves it unread.
    if (unread) void submit(`/mobile/notifications/${id}/read`, {});
  }, [id, unread]);

  return (
    <Page query={query}>
      {notice ? (
        <Card>
          <IconBubble icon={noticeIcon(notice.category)} size={52} />
          <Text style={styles.title} accessibilityRole="header">{notice.title}</Text>
          <Text style={styles.muted}>{formatDate(notice.createdAt)}</Text>
          <Text style={[styles.text, { fontSize: 15, lineHeight: 24 }]} selectable>{notice.message}</Text>
        </Card>
      ) : query.isLoading ? (
        <Loading rows={0} />
      ) : (
        <Empty text={tr('This notice is not available now.')} />
      )}
    </Page>
  );
}
