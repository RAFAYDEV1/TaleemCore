import { Ionicons } from '@expo/vector-icons';
import { sendPasswordResetEmail, signInWithEmailAndPassword } from 'firebase/auth';
import { StatusBar } from 'expo-status-bar';
import { useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { auth } from './firebase';
import { isEmail } from './format';
import { Button, Card, colors, Field, InputRef, Notice, styles, Text } from './ui';

const WRONG = 'Wrong email or password.';
const SIGN_IN_ERRORS: Record<string, string> = {
  'auth/invalid-credential': WRONG,
  'auth/wrong-password': WRONG,
  'auth/user-not-found': WRONG,
  'auth/invalid-email': 'Enter a valid email address.',
  'auth/too-many-requests': 'Too many attempts. Wait a few minutes, then try again.',
};

export default function SignIn() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [notice, setNotice] = useState<{ tone: 'ok' | 'danger'; text: string }>();
  const [busy, setBusy] = useState(false);
  const [touched, setTouched] = useState(false);
  const passwordRef = useRef<InputRef>(null);
  const emailError = touched && email && !isEmail(email) ? 'Enter a full email address.' : undefined;
  const canSignIn = !busy && isEmail(email) && !!password;

  async function run(action: () => Promise<unknown>, done?: string) {
    setBusy(true);
    setNotice(undefined);
    try {
      await action();
      if (done) setNotice({ tone: 'ok', text: done });
    } catch (err: any) {
      setNotice({ tone: 'danger', text: SIGN_IN_ERRORS[err.code] ?? 'Could not sign in. Check your connection and try again.' });
    } finally {
      setBusy(false);
    }
  }
  const signIn = () => canSignIn && run(() => signInWithEmailAndPassword(auth, email.trim(), password));

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.primary }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <StatusBar style="light" />
      <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: 20, gap: 24 }} keyboardShouldPersistTaps="handled">
        <View style={{ alignItems: 'center', gap: 8 }}>
          <View style={{ width: 80, height: 80, borderRadius: 24, backgroundColor: '#ffffff', alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="school" size={42} color={colors.primary} />
          </View>
          <Text style={{ fontSize: 30, fontWeight: '700', color: '#ffffff' }} accessibilityRole="header">TaleemCore</Text>
          <Text style={{ color: colors.onPrimary }}>Your school, in your pocket</Text>
        </View>
        <Card>
          <Text style={styles.title}>Sign in</Text>
          <Field label="Email" value={email} onChangeText={setEmail} onBlur={() => setTouched(true)} error={emailError} autoCapitalize="none" keyboardType="email-address" autoComplete="email" placeholder="name@school.edu.pk" onSubmitEditing={() => passwordRef.current?.focus()} />
          <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="password" inputRef={passwordRef} returnKeyType="go" onSubmitEditing={signIn} />
          {notice ? <Notice tone={notice.tone} text={notice.text} /> : null}
          <Button title={busy ? 'Please wait…' : 'Sign in'} disabled={!canSignIn} onPress={signIn} />
          <Button
            title="Forgot or set password"
            kind="plain"
            disabled={busy || !isEmail(email)}
            onPress={() => run(() => sendPasswordResetEmail(auth, email.trim()), 'If that account exists, a reset link is on its way.')}
          />
        </Card>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
