import { tr } from './i18n';
import { sendEmailVerification, updatePassword } from 'firebase/auth';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView } from 'react-native';
import { signOut } from './client';
import { auth } from './firebase';
import { Button, Card, colors, Field, Message, Notice, styles, Text } from './ui';

export function VerifyEmail({ onDone }: { onDone: () => unknown }) {
  const [note, setNote] = useState('');
  const check = async () => {
    try {
      await auth.currentUser!.reload();
      if (!auth.currentUser!.emailVerified) return setNote(tr('Not verified yet. First open the link in the email.'));
      await auth.currentUser!.getIdToken(true);
      onDone();
    } catch {
      setNote(tr('Could not check. Check your internet and try again.'));
    }
  };
  const resend = () =>
    sendEmailVerification(auth.currentUser!).then(
      () => setNote(tr('Sent. Check your inbox and spam folder.')),
      () => setNote(tr('Could not send it. Wait a few minutes and try again.')),
    );
  return (
    <Message title={tr('Check your email')} text={tr('Open the link we sent to {email}, then come back.', { email: auth.currentUser?.email })}>
      {note ? <Notice tone="ok" text={note} /> : null}
      <Button title={tr('I have verified, continue')} onPress={check} />
      <Button title={tr('Send the email again')} kind="soft" onPress={resend} />
      <Button title={tr('Sign out')} kind="plain" onPress={signOut} />
    </Message>
  );
}

export function ChangePassword({ onDone }: { onDone: () => unknown }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const ready = !busy && password.length >= 8 && !!confirm;

  const save = async () => {
    if (!ready) return;
    if (password !== confirm) return setError(tr('The two passwords are not the same.'));
    setBusy(true);
    setError('');
    try {
      await updatePassword(auth.currentUser!, password);
      await auth.currentUser!.getIdToken(true);
      await onDone();
    } catch (err: any) {
      setError(err.code === 'auth/requires-recent-login' ? tr('Sign out, sign in again, then change it.') : tr('Could not change the password. Try again.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: 20 }} keyboardShouldPersistTaps="handled">
        <Card>
          <Text style={styles.title} accessibilityRole="header">{tr('Choose your password')}</Text>
          <Text>{tr('You signed in with a temporary password. Set your own, at least 8 letters or numbers.')}</Text>
          <Field label={tr('New password')} value={password} onChangeText={setPassword} secureTextEntry autoComplete="new-password" />
          <Field label={tr('Write it again')} value={confirm} onChangeText={setConfirm} secureTextEntry autoComplete="new-password" returnKeyType="go" onSubmitEditing={save} />
          {error ? <Notice tone="danger" text={error} /> : null}
          <Button title={busy ? tr('Saving…') : tr('Save password')} disabled={!ready} onPress={save} />
          <Button title={tr('Sign out')} kind="plain" onPress={signOut} />
        </Card>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
