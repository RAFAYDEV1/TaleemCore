import Constants from 'expo-constants';
import { isRunningInExpoGo } from 'expo';
import * as Device from 'expo-device';
import { Platform } from 'react-native';
import type { createApi } from './api';

type Api = ReturnType<typeof createApi>;
let registered: string | null = null;

// No push in a browser, and Expo Go on Android throws as soon as expo-notifications is imported: load it only where it works.
export const Notifications: typeof import('expo-notifications') | null =
  Platform.OS === 'web' || (Platform.OS === 'android' && isRunningInExpoGo()) ? null : require('expo-notifications');

Notifications?.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
});

export async function registerForPush(api: Api) {
  const projectId = Constants.expoConfig?.extra?.eas?.projectId;
  // Push needs a real device and an EAS project (`eas init` writes the id into app.json).
  if (!Notifications || !Device.isDevice || !projectId) return;
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', { name: 'School updates', importance: Notifications.AndroidImportance.DEFAULT });
  }
  const { granted } = await Notifications.requestPermissionsAsync();
  if (!granted) return;
  const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
  await api('/mobile/devices', { method: 'POST', body: { token, platform: Platform.OS } });
  registered = token;
}

export async function forgetPush(api: Api) {
  if (!registered) return;
  const token = registered;
  registered = null;
  await api(`/mobile/devices/${encodeURIComponent(token)}`, { method: 'DELETE' });
}
