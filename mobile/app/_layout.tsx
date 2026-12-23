import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold, useFonts } from '@expo-google-fonts/inter';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { router, Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { Notifications } from '../src/push';
import { maxCacheAge, persister, queryClient } from '../src/query';
import { SessionProvider } from '../src/session';
import { fonts } from '../src/theme';
import { colors, ToastProvider } from '../src/ui';

export default function RootLayout() {
  const [loaded, fontError] = useFonts({ Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold });
  // The native splash stays up meanwhile; a font that fails to load must not keep the app shut.
  if (!loaded && !fontError) return null;
  return (
    <PersistQueryClientProvider client={queryClient} persistOptions={{ persister, maxAge: maxCacheAge }}>
      <StatusBar style="dark" />
      <ToastProvider>
        <SessionProvider>
          {Notifications ? <OpenFromPush /> : null}
          <Stack screenOptions={() => ({ headerStyle: { backgroundColor: colors.bg }, headerTintColor: colors.primary, headerTitleStyle: { fontFamily: fonts.semibold, fontSize: 18, color: colors.text }, headerShadowVisible: false, headerBackButtonDisplayMode: 'minimal', animation: 'slide_from_right' })}>
            <Stack.Screen name="(tabs)" options={{ headerShown: false, title: 'Home' }} />
            <Stack.Screen name="profile" options={{ title: 'Profile' }} />
            <Stack.Screen name="pay" options={{ title: 'Pay fee' }} />
            <Stack.Screen name="invoice/[id]" options={{ title: 'Invoice' }} />
            <Stack.Screen name="result/[id]" options={{ title: 'Result' }} />
            <Stack.Screen name="homework/[id]" options={{ title: 'Homework' }} />
            <Stack.Screen name="notice/[id]" options={{ title: 'Notice' }} />
          </Stack>
        </SessionProvider>
      </ToastProvider>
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
