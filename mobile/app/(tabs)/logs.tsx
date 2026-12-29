import { tr } from '../../src/i18n';
import { View } from 'react-native';
import { formatDate, formatTime, toIsoDate } from '../../src/format';
import { useHeader, usePortal } from '../../src/portal';
import { Card, Empty, IconBubble, Loading, Screen, styles, Text } from '../../src/ui';

export default function Logs() {
  const header = useHeader();
  const { query, data } = usePortal();
  const logs: any[] | undefined = data?.recentAuditLogs;

  return (
    <Screen {...header} query={query} title={tr('Activity')} subtitle={tr('What happened recently')}>
      {query.isLoading ? <Loading /> : null}
      {logs && logs.length === 0 ? <Empty icon="list-outline" text={tr('No activity yet.')} /> : null}
      {logs?.length ? (
        <Card>
          {logs.map((l) => {
            const at = new Date(l.createdAt);
            return (
              <View key={l.id} style={styles.row} accessible>
                <IconBubble icon="time-outline" />
                <View style={{ flex: 1 }}>
                  <Text style={styles.heading}>{`${l.actorName ?? tr('System')} · ${tr(String(l.action).replace(/_/g, ' ').toLowerCase())}`}</Text>
                  <Text style={styles.muted}>{`${formatDate(toIsoDate(at))}, ${formatTime(at.getTime())}`}</Text>
                </View>
              </View>
            );
          })}
        </Card>
      ) : null}
    </Screen>
  );
}
