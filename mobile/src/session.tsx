import { tr } from './i18n';
import { useQuery } from '@tanstack/react-query';
import Constants from 'expo-constants';
import { onAuthStateChanged, User } from 'firebase/auth';
import { createContext, ReactNode, useContext, useEffect, useState } from 'react';
import { Alert, AppState } from 'react-native';
import { ApiError } from './api';
import { api, outbox, signOut } from './client';
import { auth } from './firebase';
import { registerForPush } from './push';
import { queryClient } from './query';
import { can, roleGroup, versionLessThan } from './rules';
import { Button, Message, Splash } from './ui';
import SignIn from './SignIn';
import { applyPalette } from './theme';
import { ChangePassword, VerifyEmail } from './Gates';

type Session = {
  bootstrap: any;
  role: NonNullable<ReturnType<typeof roleGroup>>;
  uid: string;
  can: (permission: string) => boolean;
  campusId?: string;
  setCampusId: (id: string) => void;
  childId?: string;
  setChildId: (id: string | undefined) => void;
};

const Context = createContext<Session | null>(null);
export const useSession = () => useContext(Context)!;

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  useEffect(() => onAuthStateChanged(auth, setUser), []);
  if (user === undefined) return <Splash />;
  if (user) return <SignedIn key={user.uid} uid={user.uid}>{children}</SignedIn>;
  applyPalette(null);
  return <SignIn />;
}

function SignedIn({ uid, children }: { uid: string; children: ReactNode }) {
  const [campusId, setCampusId] = useState<string>();
  const [childId, setChildId] = useState<string>();
  const boot = useQuery({ queryKey: [uid, 'bootstrap'], queryFn: () => api('/session/bootstrap') });
  // Access was taken away: saved data on the phone must not keep the app open.
  const denied = boot.error instanceof ApiError && boot.error.status === 403;
  const role = boot.data && !denied ? roleGroup(boot.data.user.effectiveRole) : null;
  const ready = !!role && !boot.data.user.mustChangePassword;

  useEffect(() => {
    if (!ready) return;
    registerForPush(api).catch(() => {});
    // A background send has no screen of its own, so a rejection is announced.
    const flush = () =>
      outbox.flush(uid).then(({ rejected }) => {
        if (rejected.length) Alert.alert(tr('Attendance was not saved'), rejected.map((r) => tr(r)).join('\n'));
      }).catch(() => {});
    flush();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        flush();
        // Campus, role and data may all have changed on the web.
        queryClient.invalidateQueries();
      }
    });
    return () => sub.remove();
  }, [ready, uid]);

  const signOutButton = <Button title={tr('Sign out')} kind="plain" onPress={signOut} />;
  if (!boot.data || denied) {
    if (!boot.error) return <Splash />;
    if (/verify your email/i.test(boot.error.message)) return <VerifyEmail onDone={() => boot.refetch()} />;
    return (
      <Message title={tr('Could not load your account')} text={boot.error.message}>
        <Button title={tr('Try again')} onPress={() => boot.refetch()} />
        {signOutButton}
      </Message>
    );
  }
  const minimum = boot.data.minAppVersion;
  if (minimum && versionLessThan(Constants.expoConfig?.version ?? '0', minimum)) {
    return <Message title={tr('Update needed')} text={tr('Please install the newest version of the app to continue.')} />;
  }
  if (boot.data.user.mustChangePassword) return <ChangePassword onDone={() => boot.refetch()} />;
  if (!role) {
    return (
      <Message title={tr('Use the website')} text={tr('The phone app is for students, parents, teachers and school admins.')}>
        {signOutButton}
      </Message>
    );
  }
  // During render, so the screens below are drawn in the right colours the first time.
  applyPalette(role);
  return (
    <Context.Provider
      value={{
        bootstrap: boot.data,
        role,
        uid,
        can: (permission) => can(boot.data.user.permissions, permission),
        campusId,
        setCampusId,
        childId,
        setChildId,
      }}
    >
      {children}
    </Context.Provider>
  );
}
