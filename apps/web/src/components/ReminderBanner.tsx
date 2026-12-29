/**
 * In-app channel: polls `/me/reminders/pending`; when a reminder is due, shows a banner and,
 * if the browser allows it, a system notification. "Dismiss for today" acknowledges it server-side.
 */
import { BellRing, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useAckReminder, usePendingReminder } from '../api';

export function ReminderBanner() {
  const pending = usePendingReminder();
  const ack = useAckReminder();
  const notified = useRef<string | null>(null);
  const due = pending.data?.due ? pending.data : null;

  useEffect(() => {
    if (!due || notified.current === due.date) return;
    notified.current = due.date;
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      try {
        const n = new Notification('Workberry reminder', { body: due.message ?? 'Your day is below target.', tag: `workberry-${due.date}` });
        n.onclick = () => window.focus();
      } catch {
        // Some browsers refuse constructor notifications; the banner still shows.
      }
    }
  }, [due]);

  if (!due) return null;
  return (
    <div className="border-b border-amber-200 bg-amber-50">
      <div className="mx-auto flex max-w-7xl items-center gap-3 px-4 py-2 text-sm text-amber-900">
        <BellRing className="h-4 w-4 shrink-0" />
        <span className="flex-1">{due.message}</span>
        <button type="button" className="btn btn-sm" onClick={() => ack.mutate()} disabled={ack.isPending}>
          <X className="h-3 w-3" />
          Dismiss for today
        </button>
      </div>
    </div>
  );
}
