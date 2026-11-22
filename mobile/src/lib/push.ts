import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { endpoints, keys } from '@/api/endpoints';
import { routeForNotification } from './deeplink';
import { deviceId } from './device';
import { currentLocale } from './i18n';
import { openRoute } from './nav';
import { queryClient } from './query';

/**
 * Native notifications (spec M15): the phone registers its Expo token for the team events; each
 * notification carries `{ type, url: "fmtagence://…" }` and opens that screen (E-20).
 */
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: true }),
});

export async function registerPush(): Promise<boolean> {
  if (!Device.isDevice) return false;
  if (Platform.OS === 'android') {
    // Android 13+ only shows the permission prompt once a channel exists.
    await Notifications.setNotificationChannelAsync('default', { name: 'Follow Me Agence', importance: Notifications.AndroidImportance.HIGH, lightColor: '#F9871D' });
  }
  const settings = await Notifications.getPermissionsAsync();
  const granted = settings.granted || (settings.canAskAgain !== false && (await Notifications.requestPermissionsAsync()).granted);
  if (!granted) return false;
  const projectId = (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId;
  const { data: token } = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
  await endpoints.registerPush(await deviceId(), token, currentLocale());
  return true;
}

export async function unregisterPush() {
  await endpoints.unregisterPush(await deviceId()).catch(() => undefined);
  await Notifications.setBadgeCountAsync(0).catch(() => undefined);
}

/** Opens what a tapped notification points to; refreshes the inbox and Aujourd'hui on arrival. */
export function listenToNotifications(getRoles: () => readonly string[]) {
  const open = (data: Record<string, unknown> | undefined) => {
    if (!data) return;
    openRoute(routeForNotification({ data }, getRoles()));
  };
  const tapped = Notifications.addNotificationResponseReceivedListener((r) => open(r.notification.request.content.data as Record<string, unknown>));
  const received = Notifications.addNotificationReceivedListener(() => {
    void queryClient.invalidateQueries({ queryKey: keys.inbox });
    void queryClient.invalidateQueries({ queryKey: ['today'] });
  });
  // The notification that launched the app (cold start).
  void Notifications.getLastNotificationResponseAsync().then((r) => r && open(r.notification.request.content.data as Record<string, unknown>));
  return () => {
    tapped.remove();
    received.remove();
  };
}

export const setBadge = (n: number) => Notifications.setBadgeCountAsync(n).catch(() => undefined);
