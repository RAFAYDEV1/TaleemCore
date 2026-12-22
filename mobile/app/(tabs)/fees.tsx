import { router } from 'expo-router';
import { View } from 'react-native';
import { formatDate, statusTone } from '../../src/format';
import { useHeader, ChildSwitcher, usePortal } from '../../src/portal';
import { Badge, Card, Empty, Loading, pkr, Row, Screen, Stat, styles } from '../../src/ui';

export default function Fees() {
  const header = useHeader();
  const { query, data, student } = usePortal();
  const fees = student?.fees;
  return (
    <Screen {...header} query={query} title="Fees" subtitle={student?.student.fullName}>
      <ChildSwitcher />
      {query.isLoading ? <Loading /> : null}
      {data && !fees ? <Empty icon="wallet-outline" title="No fees" text="There are no fee records yet." /> : null}
      {fees ? (
        <>
          <View style={styles.wrap}>
            <Stat icon="hourglass-outline" tone={fees.overdueCount ? 'danger' : 'warn'} label="Outstanding" value={pkr(fees.pendingBalance)} />
            <Stat icon="checkmark-done-outline" tone="ok" label="Paid" value={pkr(fees.totalPaid)} />
          </View>
          <Card title="Invoices">
            {fees.invoices.length === 0 ? <Empty text="No invoices yet." /> : null}
            {fees.invoices.map((i: any) => (
              <Row
                key={i.id}
                icon="receipt-outline"
                tone={statusTone(i.status)}
                title={pkr(i.totalAmount)}
                detail={`${i.invoiceNumber} · due ${formatDate(i.dueDate)}`}
                right={<Badge status={i.status} />}
                onPress={() => router.push(`/invoice/${i.id}`)}
              />
            ))}
          </Card>
        </>
      ) : null}
    </Screen>
  );
}
