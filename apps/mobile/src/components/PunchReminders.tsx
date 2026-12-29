/** Keeps the scheduled reminders in step with the day, and acts on the button of one. Draws nothing. */
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { useWorkday } from '../api';
import { useAuth } from '../auth';
import { usePunchNow } from '../hooks';
import { readPunch, schedulePunches } from '../punchReminders';

export function PunchReminders() {
  const auth = useAuth();
  const signedIn = auth.ready && auth.signedIn && (!auth.phone || auth.phone.direct !== null);
  const workday = useWorkday(signedIn).data;
  const reminders = workday?.reminders;
  const { punch } = usePunchNow();
  const response = Notifications.useLastNotificationResponse();

  // Signed out, nobody is to be reminded; while the day is still loading, what is scheduled stays.
  useEffect(() => {
    if (auth.ready && !signedIn) return void schedulePunches([]);
    if (!reminders) return;
    void schedulePunches(reminders);
    // Notifications may have been allowed in the phone's settings meanwhile.
    const listener = AppState.addEventListener('change', (state) => state === 'active' && void schedulePunches(reminders));
    return () => listener.remove();
  }, [auth.ready, signedIn, reminders]);

  useEffect(() => {
    if (!response || !signedIn || !workday) return;
    const about = readPunch(response);
    if (!about) return;
    Notifications.clearLastNotificationResponse();
    router.navigate('/');
    // The button of yesterday's notification must not punch today.
    if (about.pressed && about.date === workday.date) punch(workday.clockUrl, about.kind);
  }, [response, signedIn, workday, punch]);

  return null;
}
