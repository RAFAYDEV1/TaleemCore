import { router } from 'expo-router';
import { Text, View } from 'react-native';
import { ChildSwitcher, usePortal } from '../../src/portal';
import { useSession } from '../../src/session';
import { Badge, Button, Card, day, Empty, Line, Loading, pkr, Screen, Stat, styles } from '../../src/ui';

export default function Fees() {
  const { bootstrap } = useSession();
  const { query, data, student } = usePortal();
  const fees = student?.fees;
  // The server only lets a payer confirm in demo schools until a real gateway callback exists.
  const payInApp = !!bootstrap.organization?.isDemo;
  return (
    <Screen query={query} title="Fees" subtitle={student?.student.fullName}>
      {query.isLoading ? <Loading /> : null}
      <ChildSwitcher />
      {!fees && !query.isLoading ? <Empty icon="wallet-outline" text="No fee records." /> : null}
      {fees ? (
        <View style={styles.wrap}>
          <Stat icon="hourglass-outline" tone={fees.overdueCount ? 'danger' : 'warn'} label="Outstanding" value={pkr(fees.pendingBalance)} />
          <Stat icon="checkmark-done-outline" tone="ok" label="Paid" value={pkr(fees.totalPaid)} />
        </View>
      ) : null}
      {fees?.invoices.map((i: any) => {
        const balance = Math.max(0, Number(i.totalAmount) - Number(i.paidAmount));
        return (
          <Card key={i.id} title={i.invoiceNumber} right={<Badge status={i.status} />}>
            <Text style={styles.muted}>Due {day(i.dueDate)}</Text>
            <Line left="Total" right={pkr(i.totalAmount)} />
            {Number(i.lateFineAmount) > 0 ? <Line left="Includes late surcharge" right={pkr(i.lateFineAmount)} tone="danger" /> : null}
            {balance > 0 ? (
              <>
                <Line left="Balance" right={pkr(balance)} />
                {fees.paymentGateways.oneBillEnabled ? <Text style={styles.muted} selectable>1Bill consumer number: {i.oneBillNumber}</Text> : null}
                {payInApp ? (
                  <Button title="Pay now" icon="card-outline" onPress={() => router.push({ pathname: '/pay', params: { invoiceId: i.id, amount: String(balance), title: i.invoiceNumber } })} />
                ) : null}
              </>
            ) : null}
          </Card>
        );
      })}
    </Screen>
  );
}
