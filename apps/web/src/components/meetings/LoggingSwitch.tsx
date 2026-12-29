import type { DayMeetings } from '@workberry/api-client';
import clsx from 'clsx';
import { usePatchMeetingSettings } from '../../api';
import { errorMessage, useToast } from '../Toast';

/** Whether meetings are only shown or also offered for logging; the same choice as in Settings. */
export function LoggingSwitch({ calendar, className }: { calendar: NonNullable<DayMeetings['calendar']>; className?: string }) {
  const patch = usePatchMeetingSettings();
  const toast = useToast();
  const on = patch.isPending ? (patch.variables.logging ?? calendar.logging) : calendar.logging;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      disabled={patch.isPending}
      title={on ? 'Off: meetings are only shown' : 'On: you can check and log each meeting'}
      onClick={() => patch.mutate({ logging: !on }, { onError: (e) => toast.push('error', 'Could not change that', errorMessage(e)) })}
      className={clsx('inline-flex items-center gap-2 rounded-md py-1 text-xs font-medium text-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40', className)}
    >
      Log meetings in Jira
      <span className={clsx('flex h-5 w-9 rounded-full p-0.5 transition-colors', on ? 'justify-end bg-indigo-600' : 'justify-start bg-slate-400')}>
        <span className="h-4 w-4 rounded-full bg-white shadow-sm" />
      </span>
    </button>
  );
}
