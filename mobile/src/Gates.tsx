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
      if (!auth.currentUser!.emailVerified) return setNote('Not verified yet. Open the link in the email first.');
      await auth.currentUser!.getIdToken(true);
      onDone();
    } catch {
      setNote('Could not check. Check your connection and try again.');
    }
  };
  const resend = () =>
    sendEmailVerification(auth.currentUser!).then(
      () => setNote('Sent. Check your inbox and spam folder.'),
      () => setNote('Could not send it. Wait a few minutes and try again.'),
    );
  return (
    <Message title="Check your inbox" text={`Open the verification link sent to ${auth.currentUser?.email}, then come back.`}>
      {note ? <Notice tone="ok" text={note} /> : null}
      <Button title="I've verified, continue" onPress={check} />
      <Button title="Send the email again" kind="soft" onPress={resend} />
      <Button title="Sign out" kind="plain" onPress={signOut} />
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
    if (password !== confirm) return setError('The two passwords do not match.');
    setBusy(true);
    setError('');
    try {
      await updatePassword(auth.currentUser!, password);
      await auth.currentUser!.getIdToken(true);
      await onDone();
    } catch (err: any) {
      setError(err.code === 'auth/requires-recent-login' ? 'Sign out, sign in again, then change it.' : 'Could not change the password. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.primary }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: 20 }} keyboardShouldPersistTaps="handled">
        <Card>
          <Text style={styles.title} accessibilityRole="header">Choose your password</Text>
          <Text>You signed in with a temporary password. Set your own, at least 8 characters.</Text>
          <Field label="New password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="new-password" />
          <Field label="Repeat it" value={confirm} onChangeText={setConfirm} secureTextEntry autoComplete="new-password" returnKeyType="go" onSubmitEditing={save} />
          {error ? <Notice tone="danger" text={error} /> : null}
          <Button title={busy ? 'Saving…' : 'Save password'} disabled={!ready} onPress={save} />
          <Button title="Sign out" kind="plain" onPress={signOut} />
        </Card>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
