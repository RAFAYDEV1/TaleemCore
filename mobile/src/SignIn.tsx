import { sendPasswordResetEmail, signInWithEmailAndPassword } from 'firebase/auth';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Text, View } from 'react-native';
import { auth } from './firebase';
import { Button, Field, styles } from './ui';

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
    <KeyboardAvoidingView style={styles.center} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={{ alignSelf: 'stretch', gap: 12 }}>
        <Text style={styles.title} accessibilityRole="header">TaleemCore</Text>
        <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" />
        <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="password" />
        {notice ? <Text style={styles.muted} accessibilityLiveRegion="polite">{notice}</Text> : null}
        <Button title={busy ? 'Please wait…' : 'Sign in'} disabled={busy || !email || !password} onPress={() => run(() => signInWithEmailAndPassword(auth, email.trim(), password))} />
        <Button
          title="Set or reset password"
          kind="plain"
          disabled={busy || !email}
          onPress={() => run(() => sendPasswordResetEmail(auth, email.trim()), 'If that account exists, a reset link is on its way.')}
        />
      </View>
    </KeyboardAvoidingView>
  );
}
