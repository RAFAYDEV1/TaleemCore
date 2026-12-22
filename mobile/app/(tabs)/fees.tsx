import { router } from 'expo-router';
import { Text } from 'react-native';
import { ChildSwitcher, usePortal } from '../../src/portal';
import { useSession } from '../../src/session';
import { Button, Card, day, Empty, Line, pkr, Screen, styles } from '../../src/ui';

export default function Fees() {
  const { bootstrap } = useSession();
  const { query, data, student } = usePortal();
  const fees = student?.fees;
  // The server only lets a payer confirm in demo schools until a real gateway callback exists.
  const payInApp = !!bootstrap.organization?.isDemo;
  return (
    <Screen query={query}>
      <ChildSwitcher items={data?.children} />
      {!fees ? <Empty text="No fee records." /> : null}
      {fees ? (
        <Card>
          <Line left="Outstanding" right={pkr(fees.pendingBalance)} />
          <Line left="Paid" right={pkr(fees.totalPaid)} tone="ok" />
        </Card>
      ) : null}
      {fees?.invoices.map((i: any) => {
        const balance = Math.max(0, Number(i.totalAmount) - Number(i.paidAmount));
        return (
          <Card key={i.id} title={i.invoiceNumber}>
            <Line left={`Due ${day(i.dueDate)}`} right={i.status} tone={i.status === 'overdue' ? 'danger' : i.status === 'paid' ? 'ok' : undefined} />
            <Line left="Total" right={pkr(i.totalAmount)} />
            {Number(i.lateFineAmount) > 0 ? <Line left="Includes late surcharge" right={pkr(i.lateFineAmount)} tone="danger" /> : null}
            {balance > 0 ? (
              <>
                <Line left="Balance" right={pkr(balance)} />
                {fees.paymentGateways.oneBillEnabled ? <Text style={styles.muted} selectable>1Bill consumer number: {i.oneBillNumber}</Text> : null}
                {payInApp ? (
                  <Button title="Pay now" onPress={() => router.push({ pathname: '/pay', params: { invoiceId: i.id, amount: String(balance), title: i.invoiceNumber } })} />
                ) : null}
              </>
            ) : null}
          </Card>
        );
      })}
    </Screen>
  );
}
