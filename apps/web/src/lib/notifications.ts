/** Browser notifications: whether they are allowed, asking for them, and showing one. */
import { useState } from 'react';

export type NotificationState = 'default' | 'granted' | 'denied' | 'unsupported';

export function useNotifications(): { state: NotificationState; ask: () => Promise<void> } {
  const [state, setState] = useState<NotificationState>(() => (typeof Notification === 'undefined' ? 'unsupported' : Notification.permission));
  const ask = async () => {
    if (typeof Notification === 'undefined') return;
    const result = await Notification.requestPermission();
    setState(result);
    if (result === 'granted') notify('Workberry', 'Notifications are on.', 'workberry-on');
  };
  return { state, ask };
}

/** Clicking one brings Workberry to the front. The same `tag` never shows twice at once, not even from two tabs. */
export function notify(title: string, body: string, tag: string): void {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  try {
    const shown = new Notification(title, { body, tag });
    shown.onclick = () => {
      window.focus();
      shown.close();
    };
  } catch {
    // Some browsers refuse constructor notifications; the page still says it.
  }
}
