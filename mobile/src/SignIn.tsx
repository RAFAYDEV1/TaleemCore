import { isRtl, tr } from './i18n';
import { LanguageSwitch } from './language';
import { Ionicons } from '@expo/vector-icons';
import { sendPasswordResetEmail, signInWithEmailAndPassword } from 'firebase/auth';
import { StatusBar } from 'expo-status-bar';
import { useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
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
  const [started, setStarted] = useState(false);
  const emailError = touched && email && !isEmail(email) ? tr('Enter a full email address.') : undefined;
  const canSignIn = !busy && isEmail(email) && !!password;

  async function run(action: () => Promise<unknown>, done?: string) {
    setBusy(true);
    setNotice(undefined);
    try {
      await action();
      if (done) setNotice({ tone: 'ok', text: done });
    } catch (err: any) {
      setNotice({ tone: 'danger', text: tr(SIGN_IN_ERRORS[err.code] ?? 'Could not sign in. Check your internet and try again.') });
    } finally {
      setBusy(false);
    }
  }
  const signIn = () => canSignIn && run(() => signInWithEmailAndPassword(auth, email.trim(), password));

  if (!started) return <Welcome onContinue={() => setStarted(true)} />;

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <StatusBar style="dark" />
      <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: 20, gap: 24 }} keyboardShouldPersistTaps="handled">
        <View style={{ alignItems: 'center', gap: 8 }}>
          <View style={{ width: 80, height: 80, borderRadius: 40, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="school" size={42} color="#ffffff" />
          </View>
          <Text style={{ fontSize: 30, fontWeight: '700' }} accessibilityRole="header">TaleemCore</Text>
          <Text style={styles.muted}>{tr('Your school, on your phone')}</Text>
        </View>
        <Card>
          <Text style={styles.title}>{tr('Sign in')}</Text>
          <Field label={tr('Email')} value={email} onChangeText={setEmail} onBlur={() => setTouched(true)} error={emailError} autoCapitalize="none" keyboardType="email-address" autoComplete="email" placeholder="name@school.edu.pk" onSubmitEditing={() => passwordRef.current?.focus()} />
          <Field label={tr('Password')} value={password} onChangeText={setPassword} secureTextEntry autoComplete="password" inputRef={passwordRef} returnKeyType="go" onSubmitEditing={signIn} />
          {notice ? <Notice tone={notice.tone} text={notice.text} /> : null}
          <Button title={busy ? tr('Please wait…') : tr('Sign in')} disabled={!canSignIn} onPress={signIn} />
          <Button
            title={tr('Forgot password or set a new one')}
            kind="plain"
            disabled={busy || !isEmail(email)}
            onPress={() => run(() => sendPasswordResetEmail(auth, email.trim()), tr('If this account exists, a password link has been sent.'))}
          />
        </Card>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

/** The first screen when signed out: what the app is for, then sign in. */
function Welcome({ onContinue }: { onContinue: () => void }) {
  const { bottom } = useSafeAreaInsets();
  const bubble = (icon: 'book-outline' | 'trophy-outline', place: object) => (
    <View style={[{ position: 'absolute', width: 56, height: 56, borderRadius: 28, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' }, place]}>
      <Ionicons name={icon} size={26} color={colors.ink} />
    </View>
  );
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <StatusBar style="dark" />
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <View style={{ width: 280, height: 280, alignItems: 'center', justifyContent: 'center' }}>
          <View style={{ position: 'absolute', width: 250, height: 250, borderRadius: 125, borderWidth: 22, borderColor: colors.primarySoft, borderTopColor: colors.accent, borderRightColor: colors.accent2 }} />
          <View style={{ width: 150, height: 150, borderRadius: 75, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="school" size={74} color="#ffffff" />
          </View>
          {bubble('book-outline', { left: 0, top: 30 })}
          {bubble('trophy-outline', { right: 0, bottom: 30 })}
        </View>
      </View>
      <View style={{ backgroundColor: colors.card, borderTopLeftRadius: 32, borderTopRightRadius: 32, padding: 24, paddingBottom: Math.max(bottom, 24), gap: 16 }}>
        <Text style={{ fontSize: 30, lineHeight: 38, textAlign: 'center' }} accessibilityRole="header">
          {tr('Every school day,')}{'\n'}<Text style={{ fontSize: 30, fontWeight: '700' }}>{tr('in one place')}</Text>
        </Text>
        <Text style={[styles.muted, { textAlign: 'center' }]}>{tr('Attendance, homework, results, fees and notices from your school.')}</Text>
        <LanguageSwitch />
        <Button title={tr('Continue')} icon={isRtl() ? 'arrow-back' : 'arrow-forward'} onPress={onContinue} />
      </View>
    </View>
  );
}
