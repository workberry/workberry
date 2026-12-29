/** When to be nudged, and where (in-app with browser notifications, optional Slack). */
import { useEffect, useState, type FormEvent } from 'react';
import { useReminder, useTestSlack, useUpdateReminder } from '../../api';
import { useNotifications } from '../../lib/notifications';
import { LoadError } from '../LoadError';
import { errorMessage, useToast } from '../Toast';
import { Field } from './Field';

export function ReminderCard() {
  const reminder = useReminder();
  const update = useUpdateReminder();
  const testSlack = useTestSlack();
  const toast = useToast();
  const [form, setForm] = useState<{ enabled: boolean; time: string; inApp: boolean; slackWebhookUrl: string } | null>(null);
  const { state: permission, ask: askPermission } = useNotifications();

  useEffect(() => {
    if (reminder.data && !form) {
      setForm({
        enabled: reminder.data.enabled,
        time: reminder.data.time,
        inApp: reminder.data.inApp,
        slackWebhookUrl: reminder.data.slackWebhookUrl ?? '',
      });
    }
  }, [reminder.data, form]);

  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!form) return;
    update.mutate(
      { enabled: form.enabled, time: form.time, inApp: form.inApp, slackWebhookUrl: form.slackWebhookUrl.trim() || null },
      {
        onSuccess: () => {
          toast.push('success', form.enabled ? `Reminder set for ${form.time}` : 'Reminders off');
          setForm(null);
        },
        onError: (error) => toast.push('error', 'Could not save the reminder', errorMessage(error)),
      },
    );
  };

  return (
    <section className="card p-5">
      <h2 className="text-lg font-semibold">Reminders</h2>
      <p className="mt-1 text-sm text-slate-500">If your day is still below target at the chosen time, Workberry nudges you once. Times follow the team zone.</p>
      {form ? (
        <form onSubmit={save} className="mt-4 space-y-4">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />
            Remind me when I am behind
          </label>
          <div className="grid grid-cols-2 gap-4">
            <Field label="At" hint="24-hour clock">
              <input type="time" className="input w-full" value={form.time} onChange={(e) => setForm({ ...form, time: e.target.value })} required disabled={!form.enabled} />
            </Field>
            <Field label="In this app" hint={permission === 'granted' ? 'Notifications on' : permission === 'denied' ? 'Notifications blocked; banner only' : 'Banner, plus a notification if allowed'}>
              <div className="flex items-center gap-2">
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={form.inApp} onChange={(e) => setForm({ ...form, inApp: e.target.checked })} disabled={!form.enabled} />
                  Show a banner
                </label>
                {permission === 'default' && (
                  <button type="button" className="btn btn-sm" onClick={() => void askPermission()}>
                    Allow notifications
                  </button>
                )}
              </div>
            </Field>
          </div>
          <Field label="Slack incoming webhook (optional)" hint="Create one in Slack → Apps → Incoming Webhooks; the message goes to that channel or DM">
            <div className="flex gap-2">
              <input
                type="url"
                className="input w-full"
                placeholder="https://hooks.slack.com/services/…"
                value={form.slackWebhookUrl}
                onChange={(e) => setForm({ ...form, slackWebhookUrl: e.target.value })}
                disabled={!form.enabled}
              />
              <button
                type="button"
                className="btn"
                disabled={!reminder.data?.slackWebhookUrl || testSlack.isPending}
                title={reminder.data?.slackWebhookUrl ? 'Send a test message to the saved webhook' : 'Save a webhook URL first'}
                onClick={() =>
                  testSlack.mutate(undefined, {
                    onSuccess: () => toast.push('success', 'Test message sent to Slack'),
                    onError: (error) => toast.push('error', 'Slack test failed', errorMessage(error)),
                  })
                }
              >
                Test
              </button>
            </div>
          </Field>
          <div className="flex items-center gap-2">
            <button type="submit" className="btn btn-primary" disabled={update.isPending}>
              {update.isPending ? 'Saving…' : 'Save reminder'}
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => setForm(null)} disabled={update.isPending}>
              Reset
            </button>
            {reminder.data?.lastSentOn && <span className="text-xs text-slate-400">Last Slack reminder {reminder.data.lastSentOn}</span>}
          </div>
        </form>
      ) : reminder.isError ? (
        <LoadError query={reminder} what="the reminder" className="mt-4" />
      ) : (
        <div className="mt-4 h-40 animate-pulse rounded bg-slate-100" />
      )}
    </section>
  );
}
