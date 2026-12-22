import { Ionicons } from '@expo/vector-icons';
import { StatusBar } from 'expo-status-bar';
import { sendPasswordResetEmail, signInWithEmailAndPassword } from 'firebase/auth';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, Text, View } from 'react-native';
import { auth } from './firebase';
import { Button, Card, colors, Field, Notice } from './ui';

export default function SignIn() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<unknown>, done = '') {
    setBusy(true);
    setNotice('');
    try {
      await action();
      setNotice(done);
    } catch (err: any) {
      setNotice(err.code === 'auth/invalid-credential' ? 'Wrong email or password.' : 'Could not sign in. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.primary }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <StatusBar style="light" />
      <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: 20, gap: 24 }} keyboardShouldPersistTaps="handled">
        <View style={{ alignItems: 'center', gap: 8 }}>
          <View style={{ width: 72, height: 72, borderRadius: 22, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="school" size={38} color={colors.primary} />
          </View>
          <Text style={{ fontSize: 30, fontWeight: '700', color: '#fff' }} accessibilityRole="header">TaleemCore</Text>
          <Text style={{ color: colors.onPrimary, fontSize: 14 }}>Your school, in your pocket</Text>
        </View>
        <Card>
          <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" />
          <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="password" />
          {notice ? <Notice text={notice} /> : null}
          <Button title={busy ? 'Please wait…' : 'Sign in'} disabled={busy || !email || !password} onPress={() => run(() => signInWithEmailAndPassword(auth, email.trim(), password))} />
          <Button
            title="Set or reset password"
            kind="plain"
            disabled={busy || !email}
            onPress={() => run(() => sendPasswordResetEmail(auth, email.trim()), 'If that account exists, a reset link is on its way.')}
          />
        </Card>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
