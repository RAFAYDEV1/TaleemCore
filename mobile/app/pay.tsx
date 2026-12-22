import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { api } from '../src/client';
import { usePortal } from '../src/portal';
import { queryClient } from '../src/query';
import { Button, Card, Field, Notice, Page, pkr, styles, Text, useToast } from '../src/ui';

const PROVIDERS = [
  { id: 'jazzcash', label: 'JazzCash', flag: 'jazzcashEnabled' },
  { id: 'easypaisa', label: 'Easypaisa', flag: 'easypaisaEnabled' },
  { id: '1bill', label: '1Bill', flag: 'oneBillEnabled' },
];

export default function Pay() {
  const { invoiceId, amount, title } = useLocalSearchParams<{ invoiceId: string; amount: string; title: string }>();
  const flags = usePortal().student?.fees.paymentGateways ?? {};
  const [provider, setProvider] = useState<string>();
  const [mobileNumber, setMobileNumber] = useState('');
  const [pin, setPin] = useState('');
  const [token, setToken] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [paid, setPaid] = useState(false);
  const toast = useToast();
  const wallet = provider === 'jazzcash' || provider === 'easypaisa';

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setNotice('');
    try {
      await action();
    } catch (err: any) {
      setNotice(err.message);
    } finally {
      setBusy(false);
      // Paid state always comes from the server, including after an error.
      queryClient.invalidateQueries();
    }
  }

  const start = () =>
    run(async () => {
      const res = await api('/fees/gateway/initiate', { method: 'POST', body: { provider, invoiceId, mobileNumber } });
      setToken(res.checkout.checkoutToken);
    });
  const confirm = () =>
    run(async () => {
      await api('/fees/gateway/confirm', { method: 'POST', body: { checkoutToken: token, mpinOrOtp: pin } });
      setPaid(true);
      toast('Payment received');
    });

  return (
    <Page>
      <Card>
        <Text style={styles.muted}>Paying {title}</Text>
        <Text style={{ fontSize: 32, fontWeight: '700' }}>{pkr(amount)}</Text>
      </Card>
      {paid ? (
        <Notice tone="ok" text="Payment received." />
      ) : (
        <Card title="Pay with">
          <View style={styles.wrap}>
            {PROVIDERS.filter((p) => flags[p.flag]).map((p) => (
              <Button key={p.id} kind="chip" title={p.label} selected={provider === p.id} disabled={!!token} onPress={() => setProvider(p.id)} />
            ))}
          </View>
          {wallet && !token ? <Field label="Mobile account number" value={mobileNumber} onChangeText={setMobileNumber} keyboardType="phone-pad" /> : null}
          {wallet && token ? <Field label="MPIN / OTP" value={pin} onChangeText={setPin} keyboardType="number-pad" secureTextEntry maxLength={6} error={pin && pin.length < 4 ? 'Enter at least 4 digits.' : undefined} /> : null}
          {!token ? (
            <Button title="Continue" disabled={busy || !provider || (wallet && !mobileNumber)} onPress={start} />
          ) : (
            <Button title={`Confirm ${pkr(amount)}`} disabled={busy || (wallet && pin.length < 4)} onPress={confirm} />
          )}
        </Card>
      )}
      {notice ? <Notice tone="danger" text={notice} /> : null}
      <Button title={paid ? 'Done' : 'Cancel'} kind="plain" onPress={() => router.back()} />
    </Page>
  );
}
