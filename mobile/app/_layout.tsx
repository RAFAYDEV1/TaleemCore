import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { router, Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { Notifications } from '../src/push';
import { maxCacheAge, persister, queryClient } from '../src/query';
import { SessionProvider } from '../src/session';

export default function RootLayout() {
  return (
    <PersistQueryClientProvider client={queryClient} persistOptions={{ persister, maxAge: maxCacheAge }}>
      <StatusBar style="dark" />
      <SessionProvider>
        {Notifications ? <OpenFromPush /> : null}
        <Stack screenOptions={{ headerShown: false }} />
      </SessionProvider>
    </PersistQueryClientProvider>
  );
}

/** Tapping a push opens the inbox, which has the full message. */
function OpenFromPush() {
  const response = Notifications!.useLastNotificationResponse();
  useEffect(() => {
    if (!response) return;
    queryClient.invalidateQueries();
    router.navigate('/inbox');
  }, [response]);
  return null;
}
