import { tr } from '../../src/i18n';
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
  if (!invoice) return <Page query={query}>{query.isLoading ? <Loading /> : <Empty text={tr('This fee bill is not available now.')} />}</Page>;
  const balance = invoice.status === 'void' ? 0 : Math.max(0, Number(invoice.totalAmount) - Number(invoice.paidAmount));
  // The server only lets a payer confirm in demo schools until a real gateway callback exists.
  const payInApp = !!bootstrap.organization?.isDemo;
  return (
    <Page query={query}>
      <Card title={invoice.invoiceNumber} right={<Badge status={invoice.status} />}>
        <Text style={{ fontSize: 32, fontWeight: '700' }}>{pkr(invoice.totalAmount)}</Text>
        <Line left={tr('Student')} right={student.student.fullName} />
        <Line left={tr('Last date')} right={formatDate(invoice.dueDate)} />
        <Line left={tr('Paid')} right={pkr(invoice.paidAmount)} tone="ok" />
        {Number(invoice.lateFineAmount) > 0 ? <Line left={tr('Late fee included')} right={pkr(invoice.lateFineAmount)} tone="danger" /> : null}
        <Line left={tr('Still to pay')} right={pkr(balance)} tone={balance ? 'danger' : undefined} />
      </Card>
      {balance > 0 && invoice.oneBillNumber ? (
        <Card title={tr('Pay at a bank or mobile wallet')}>
          <Text style={styles.muted}>{tr('1Bill number. Press and hold to copy.')}</Text>
          <Text style={styles.title} selectable>{invoice.oneBillNumber}</Text>
        </Card>
      ) : balance > 0 ? (
        <Card title={tr('How to pay')}>
          <Text style={styles.text}>{invoice.paymentInstructions || bootstrap.organization?.settings?.challanInstructions || tr('Pay by cash or bank at the school office.')}</Text>
        </Card>
      ) : null}
      {balance > 0 && payInApp ? (
        <Button title={tr('Pay {amount}', { amount: pkr(balance) })} icon="card-outline" onPress={() => router.push({ pathname: '/pay', params: { invoiceId: invoice.id, amount: String(balance), title: invoice.invoiceNumber } })} />
      ) : null}
    </Page>
  );
}
