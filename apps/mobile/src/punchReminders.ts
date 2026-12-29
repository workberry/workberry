/**
 * Check-in and check-out reminders. The phone schedules them itself, a week ahead, so they arrive
 * without the server being reachable, and in Expo Go too. They follow the day whenever the app is
 * open; a punch marked on the computer is only known here after that.
 */
import type { Workday } from '@workberry/api-client';
import { punchName, type PunchKind } from '@workberry/core/workday';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

const PREFIX = 'punch:';
const CHANNEL = 'punches';
/** iOS keeps 64 at most and drops the rest without a word. */
const MOST = 60;
/** The button on the notification itself. */
export const PUNCH_ACTION = 'punch';

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

export type ReminderPermission = 'granted' | 'ask' | 'denied';

export async function reminderPermission(): Promise<ReminderPermission> {
  const now = await Notifications.getPermissionsAsync();
  return now.granted ? 'granted' : now.canAskAgain ? 'ask' : 'denied';
}

export async function askForReminders(): Promise<ReminderPermission> {
  const answer = await Notifications.requestPermissionsAsync();
  return answer.granted ? 'granted' : answer.canAskAgain ? 'ask' : 'denied';
}

let queue: Promise<void> = Promise.resolve();

/** Makes what is scheduled match `reminders`. Runs one at a time, so two updates cannot mix. */
export function schedulePunches(reminders: Workday['reminders']): Promise<void> {
  queue = queue.then(() => apply(reminders)).catch((error: unknown) => console.warn('Could not schedule the reminders', error));
  return queue;
}

async function apply(reminders: Workday['reminders']): Promise<void> {
  const wanted = new Map(reminders.slice(0, MOST).map((r) => [`${PREFIX}${r.at}:${r.kind}`, r]));
  const scheduled = (await Notifications.getAllScheduledNotificationsAsync()).map((n) => n.identifier).filter((id) => id.startsWith(PREFIX));
  await Promise.all(scheduled.filter((id) => !wanted.has(id)).map((id) => Notifications.cancelScheduledNotificationAsync(id)));
  const missing = [...wanted].filter(([id, r]) => !scheduled.includes(id) && Date.parse(r.at) > Date.now());
  if (!missing.length || (await reminderPermission()) !== 'granted') return;

  if (Platform.OS === 'android') await Notifications.setNotificationChannelAsync(CHANNEL, { name: 'Check-in and check-out', importance: Notifications.AndroidImportance.HIGH });
  for (const kind of ['in', 'out'] as const) {
    await Notifications.setNotificationCategoryAsync(`punch-${kind}`, [{ identifier: PUNCH_ACTION, buttonTitle: punchName(kind), options: { opensAppToForeground: true } }]);
  }
  for (const [identifier, r] of missing) {
    await Notifications.scheduleNotificationAsync({
      identifier,
      content: {
        title: `Time to ${punchName(r.kind).toLowerCase()}`,
        body: `Planned for ${r.time}`,
        sound: true,
        categoryIdentifier: `punch-${r.kind}`,
        data: { punch: r.kind, date: r.date },
      },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(r.at), channelId: CHANNEL },
    });
  }
}

/** The punch a notification is about, and whether its button was pressed. */
export function readPunch(response: Notifications.NotificationResponse): { kind: PunchKind; date: string; pressed: boolean } | null {
  const { punch, date } = (response.notification.request.content.data ?? {}) as { punch?: unknown; date?: unknown };
  if ((punch !== 'in' && punch !== 'out') || typeof date !== 'string') return null;
  return { kind: punch, date, pressed: response.actionIdentifier === PUNCH_ACTION };
}
