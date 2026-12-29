import { tr } from '../../src/i18n';
import { useState } from 'react';
import { View } from 'react-native';
import { formatDate } from '../../src/format';
import { api } from '../../src/client';
import { useHeader, usePortal } from '../../src/portal';
import { queryClient } from '../../src/query';
import { useSession } from '../../src/session';
import { Button, Card, confirm, Empty, IconBubble, Loading, Notice, pkr, Screen, styles, Text, useToast } from '../../src/ui';

const QUEUES = [
  { key: 'leaves', icon: 'calendar-outline' as const, type: 'leave', permission: 'attendance.approve', title: (x: any) => `${x.applicantName ?? tr('Unknown')} · ${x.applicantType === 'student' ? tr('student leave') : tr('staff leave')}`, detail: (x: any) => `${tr('{from} to {to}', { from: formatDate(x.startDate), to: formatDate(x.endDate) })} · ${x.reason}` },
  { key: 'corrections', icon: 'create-outline' as const, type: 'correction', permission: 'attendance.approve', title: (x: any) => tr('Correction: {what}', { what: x.targetLabel }), detail: (x: any) => `${x.previousValue} → ${x.requestedValue} · ${x.reason}` },
  { key: 'expenses', icon: 'cash-outline' as const, type: 'expense', permission: 'accounting.manage', title: (x: any) => x.title, detail: (x: any) => [pkr(x.amount), x.description].filter(Boolean).join(' · ') },
  { key: 'admissions', icon: 'person-add-outline' as const, type: 'admission', permission: 'admissions.manage', title: (x: any) => `${x.firstName} ${x.lastName}`, detail: (x: any) => `${x.applicationNo} · ${tr(x.stage)}` },
];

export default function Approvals() {
  const header = useHeader();
  const { can, campusId } = useSession();
  const { query, data } = usePortal();
  const [decided, setDecided] = useState<string[]>([]);
  const toast = useToast();
  const [error, setError] = useState('');

  function ask(queueType: string, id: string, decision: 'approved' | 'rejected', label: string) {
    const verb = decision === 'approved' ? tr('Approve') : tr('Reject');
    confirm(tr('{action}?', { action: verb }), label, verb, () => void send(queueType, id, decision), decision === 'rejected');
  }

  // Hide the row at once; put it back if the server says no.
  async function send(queueType: string, id: string, decision: string) {
    setError('');
    setDecided((d) => [...d, id]);
    try {
      await api('/governance/approvals/action', { method: 'POST', campusId, body: { queueType, id, decision } });
      toast(decision === 'approved' ? tr('Approved') : tr('Rejected'));
      await queryClient.invalidateQueries();
    } catch (err: any) {
      setError(err.message);
      if (err.status === 409) void queryClient.invalidateQueries(); // decided by someone else: keep it hidden and reload
      else setDecided((d) => d.filter((x) => x !== id));
    }
  }

  const queues = QUEUES.filter((q) => can(q.permission));
  const rows = queues.flatMap((q) => (data?.pendingApprovals?.[q.key] ?? []).map((item: any) => ({ q, item }))).filter((r) => !decided.includes(r.item.id));

  return (
    <Screen {...header} query={query} title={tr('Approvals')} subtitle={data ? tr('{n} waiting for you', { n: rows.length }) : undefined}>
      {query.isLoading ? <Loading /> : null}
      {error ? <Notice tone="danger" text={error} /> : null}
      {data && rows.length === 0 ? <Empty icon="checkmark-done-outline" text={tr('Nothing waiting for your approval.')} /> : null}
      {rows.map(({ q, item }) => (
        <Card key={item.id}>
          <View style={{ flexDirection: 'row', gap: 12 }}>
            <IconBubble icon={q.icon} />
            <View style={{ flex: 1 }}>
              <Text style={styles.heading}>{q.title(item)}</Text>
              <Text style={styles.muted}>{q.detail(item)}</Text>
            </View>
          </View>
          <View style={styles.row}>
            <Button title={tr('Approve')} grow icon="checkmark" onPress={() => ask(q.type, item.id, 'approved', q.title(item))} />
            <Button title={tr('Reject')} grow icon="close" kind="soft" onPress={() => ask(q.type, item.id, 'rejected', q.title(item))} />
          </View>
        </Card>
      ))}
    </Screen>
  );
}
