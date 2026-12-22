import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import type { createApi } from './api';

type Api = ReturnType<typeof createApi>;
let registered: string | null = null;

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
});

export async function registerForPush(api: Api) {
  const projectId = Constants.expoConfig?.extra?.eas?.projectId;
  // Push needs a real device and an EAS project (`eas init` writes the id into app.json).
  if (!Device.isDevice || !projectId) return;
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
