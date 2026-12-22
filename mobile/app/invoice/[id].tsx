import { router, useLocalSearchParams } from 'expo-router';
import { formatDate } from '../../src/format';
import { usePortal } from '../../src/portal';
import { useSession } from '../../src/session';
import { Badge, Button, Card, Empty, Line, Loading, Page, pkr, styles, Text } from '../../src/ui';

export default function Invoice() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { bootstrap } = useSession();
  const { query, student } = usePortal();
  const fees = student?.fees;
  const invoice = fees?.invoices.find((i: any) => i.id === id);
  if (!invoice) return <Page query={query}>{query.isLoading ? <Loading /> : <Empty text="This invoice is no longer available." />}</Page>;
  const balance = invoice.status === 'void' ? 0 : Math.max(0, Number(invoice.totalAmount) - Number(invoice.paidAmount));
  // The server only lets a payer confirm in demo schools until a real gateway callback exists.
  const payInApp = !!bootstrap.organization?.isDemo;
  return (
    <Page query={query}>
      <Card title={invoice.invoiceNumber} right={<Badge status={invoice.status} />}>
        <Text style={{ fontSize: 32, fontWeight: '700' }}>{pkr(invoice.totalAmount)}</Text>
        <Line left="Student" right={student.student.fullName} />
        <Line left="Due date" right={formatDate(invoice.dueDate)} />
        <Line left="Paid" right={pkr(invoice.paidAmount)} tone="ok" />
        {Number(invoice.lateFineAmount) > 0 ? <Line left="Includes late surcharge" right={pkr(invoice.lateFineAmount)} tone="danger" /> : null}
        <Line left="Balance" right={pkr(balance)} tone={balance ? 'danger' : undefined} />
      </Card>
      {balance > 0 && invoice.oneBillNumber ? (
        <Card title="Pay at a bank or wallet">
          <Text style={styles.muted}>1Bill consumer number. Press and hold to copy.</Text>
          <Text style={styles.title} selectable>{invoice.oneBillNumber}</Text>
        </Card>
      ) : balance > 0 ? (
        <Card title="How to pay">
          <Text style={styles.text}>{invoice.paymentInstructions || bootstrap.organization?.settings?.challanInstructions || 'Pay by cash or bank at the campus office.'}</Text>
        </Card>
      ) : null}
      {balance > 0 && payInApp ? (
        <Button title={`Pay ${pkr(balance)}`} icon="card-outline" onPress={() => router.push({ pathname: '/pay', params: { invoiceId: invoice.id, amount: String(balance), title: invoice.invoiceNumber } })} />
      ) : null}
    </Page>
  );
}
