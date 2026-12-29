/**
 * Push reminders: ask for permission, fetch the Expo push token and hand it to the API, which sends
 * through Expo's push service. Expo Go cannot receive remote pushes since SDK 53, so this only works
 * in a development or store build; the caller shows why when it does not.
 */
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

export type PushResult = { ok: true; token: string } | { ok: false; reason: string };

export async function obtainPushToken(): Promise<PushResult> {
  if (!Device.isDevice && Platform.OS === 'ios') return { ok: false, reason: 'iOS simulators cannot receive push notifications; use a device.' };
  if (Constants.appOwnership === 'expo') return { ok: false, reason: 'Expo Go cannot receive remote notifications; use a development build.' };
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('reminders', { name: 'Reminders', importance: Notifications.AndroidImportance.DEFAULT });
  }
  const current = await Notifications.getPermissionsAsync();
  const status = current.granted ? current : await Notifications.requestPermissionsAsync();
  if (!status.granted) return { ok: false, reason: 'Notifications are turned off for Workberry in the system settings.' };
  const projectId = (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId;
  try {
    const token = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : {});
    return { ok: true, token: token.data };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : 'Could not get a push token' };
  }
}

export function deviceName(): string {
  return [Device.manufacturer, Device.modelName].filter(Boolean).join(' ') || Platform.OS;
}
