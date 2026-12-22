import AsyncStorage from '@react-native-async-storage/async-storage';
import { signOut as firebaseSignOut } from 'firebase/auth';
import { createApi } from './api';
import { auth } from './firebase';
import { createOutbox } from './outbox';
import { forgetPush } from './push';
import { clearCache } from './query';

const baseUrl = (process.env.EXPO_PUBLIC_API_URL || 'http://10.0.2.2:3000').replace(/\/$/, '');

export const api = createApi({
  baseUrl,
  getToken: async () => (await auth.currentUser?.getIdToken()) ?? null,
  onUnauthorized: () => void signOut(),
});

export async function signOut() {
  await forgetPush(api).catch(() => {});
  await firebaseSignOut(auth);
  await clearCache();
}

export const outbox = createOutbox(AsyncStorage, (item) =>
  api('/attendance/students/bulk', { method: 'POST', body: item.body, campusId: item.campusId }),
);
