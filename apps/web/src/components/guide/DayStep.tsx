import type { ReminderSettings, Settings, Workday } from '@workberry/api-client';
import { EXAMPLE_WINDOWS, type WorkWindow } from '@workberry/core/workday';
import { useState } from 'react';
import { useReminder, useSetUsualDay, useSettings, useUpdateReminder, useUpdateSettings, useWorkday } from '../../api';
import { LoadError } from '../LoadError';
import { Field } from '../settings/Field';
import { errorMessage, useToast } from '../Toast';
import { WorkTimesEditor } from '../workday/WorkTimesDialog';
import { StepHeading } from './GuideFrame';

export function DayStep({ lead, onNext }: { lead: boolean; onNext: () => void }) {
  const workday = useWorkday();
  const settings = useSettings();
  const reminder = useReminder();
  return (
    <>
      <StepHeading title="Your day">When you check in and out, with your breaks in between. Workberry tells you when it is time, and works out when your day is done.</StepHeading>
      <LoadError query={workday} what="your work times" className="mb-4" />
      <LoadError query={settings} what="the settings" className="mb-4" />
      <LoadError query={reminder} what="the reminder" className="mb-4" />
      {workday.data && settings.data && reminder.data ? (
        <DayForm lead={lead} workday={workday.data} settings={settings.data} reminder={reminder.data} onNext={onNext} />
      ) : (
        <div className="h-64 animate-pulse rounded bg-slate-100" />
      )}
    </>
  );
}

function DayForm({ lead, workday, settings, reminder, onNext }: { lead: boolean; workday: Workday; settings: Settings; reminder: ReminderSettings; onNext: () => void }) {
  const saveDay = useSetUsualDay();
  const saveSettings = useUpdateSettings();
  const saveReminder = useUpdateReminder();
  const toast = useToast();
  const [remind, setRemind] = useState(reminder.enabled);
  const [remindAt, setRemindAt] = useState(reminder.time);
  const [clock, setClock] = useState(settings.timeClockUrl ?? '');

  const save = async (windows: WorkWindow[], notify: boolean) => {
    try {
      const timeClockUrl = clock.trim() || null;
      // The address is the one that can be refused, so nothing else is saved before it.
      if (lead && timeClockUrl !== settings.timeClockUrl) await saveSettings.mutateAsync({ timeClockUrl });
      if (remind !== reminder.enabled || remindAt !== reminder.time) await saveReminder.mutateAsync({ enabled: remind, time: remindAt });
      await saveDay.mutateAsync({ windows, notify });
      onNext();
    } catch (error) {
      toast.push('error', 'Your day was not saved', errorMessage(error));
    }
  };

  return (
    <WorkTimesEditor
      scope="usual"
      before={workday.usual.length ? workday.usual : EXAMPLE_WINDOWS}
      notify={workday.notify}
      busy={saveDay.isPending || saveSettings.isPending || saveReminder.isPending}
      onSave={(windows, notify) => void save(windows, notify)}
      onClose={onNext}
      labels={{ cancel: 'Skip', save: 'Save and go on' }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={remind} onChange={(e) => setRemind(e.target.checked)} />
          Remind me to log my time if I am behind at
        </label>
        <input type="time" required aria-label="Time of the reminder" className="input tabular-nums" value={remindAt} onChange={(e) => setRemindAt(e.target.value)} disabled={!remind} />
      </div>
      {lead && (
        <Field
          label="Time clock page (optional)"
          hint="If your company has a page where you punch in and out, Check in and Check out open it for the whole team. A clock that takes requests can punch from Workberry — the Extras step sets that up."
        >
          <input type="url" className="input w-full" placeholder="https://…" value={clock} onChange={(e) => setClock(e.target.value)} maxLength={500} />
        </Field>
      )}
    </WorkTimesEditor>
  );
}
