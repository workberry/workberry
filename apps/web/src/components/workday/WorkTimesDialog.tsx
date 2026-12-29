/** Sets the windows of the usual day, or of today only. */
import type { Workday } from '@workberry/api-client';
import { isValidTime, toMinutes } from '@workberry/core/time';
import { EXAMPLE_WINDOWS, WORKDAY, checkWindows, describeWindows, nextWindow, sortWindows, type WorkWindow } from '@workberry/core/workday';
import clsx from 'clsx';
import { Plus, X } from 'lucide-react';
import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useSetTodayWindows, useSetUsualDay } from '../../api';
import { fmtMinutes } from '../../lib/format';
import { desktop } from '../../lib/desktop';
import { useNotifications } from '../../lib/notifications';
import { Modal } from '../Modal';
import { errorMessage, useToast } from '../Toast';

type Scope = 'usual' | 'today';
type Row = WorkWindow & { id: number };

export function WorkTimesDialog({ workday, onClose }: { workday: Workday; onClose: () => void }) {
  const isSet = workday.usual.length > 0;
  const [scope, setScope] = useState<Scope>(isSet && (workday.own || workday.half || workday.off) ? 'today' : 'usual');
  const saveUsual = useSetUsualDay();
  const saveToday = useSetTodayWindows();
  const toast = useToast();
  const busy = saveUsual.isPending || saveToday.isPending;

  const done = (title: string, detail?: string) => ({
    onSuccess: () => {
      toast.push('success', title, detail);
      onClose();
    },
    onError: (e: Error) => toast.push('error', 'The work times were not saved', errorMessage(e)),
  });

  return (
    <Modal title="Work times" description={`When you check in and out, breaks in between. Times are in ${workday.timeZone.replace(/_/g, ' ')}.`} busy={busy} onClose={onClose}>
      {isSet && (
        <div className="mb-4 inline-flex rounded-md border border-slate-200 p-0.5 text-sm" role="group" aria-label="Which days">
          {(['usual', 'today'] as const).map((which) => (
            <button key={which} type="button" aria-pressed={scope === which} onClick={() => setScope(which)} className={clsx('rounded px-3 py-1', scope === which ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100')}>
              {which === 'usual' ? 'Every working day' : 'Only today'}
            </button>
          ))}
        </div>
      )}
      <WorkTimesEditor
        key={scope}
        scope={scope}
        before={scope === 'today' && workday.windows.length ? workday.windows : isSet ? workday.usual : EXAMPLE_WINDOWS}
        notify={workday.notify}
        busy={busy}
        onClose={onClose}
        onSave={(windows, notify) =>
          scope === 'usual'
            ? saveUsual.mutate({ windows, notify }, done('Work times saved', workday.own ? 'Today keeps its own times' : notify ? 'Workberry tells you at each check-in and check-out' : undefined))
            : saveToday.mutate(windows, done('Times changed for today only'))
        }
        reset={
          scope === 'usual'
            ? isSet
              ? { label: 'Stop using work times', run: () => saveUsual.mutate({ windows: [], notify: false }, done('Work times are off')) }
              : null
            : workday.own
              ? { label: 'Back to the usual times', run: () => saveToday.mutate(null, done('Today follows the usual times again')) }
              : null
        }
      />
    </Modal>
  );
}

export function WorkTimesEditor({
  scope,
  before,
  notify: notifyBefore,
  busy,
  onSave,
  onClose,
  reset = null,
  labels = {},
  children,
}: {
  scope: Scope;
  before: readonly WorkWindow[];
  notify: boolean;
  busy: boolean;
  onSave: (windows: WorkWindow[], notify: boolean) => void;
  onClose: () => void;
  reset?: { label: string; run: () => void } | null;
  labels?: { cancel?: string; save?: string };
  /** More to fill in, above the buttons. */
  children?: ReactNode;
}) {
  const ids = useRef(0);
  const [rows, setRows] = useState<Row[]>(() => before.map((w) => ({ ...w, id: (ids.current += 1) })));
  const [notify, setNotify] = useState(notifyBefore);
  const browser = useNotifications();
  const check = checkWindows(rows);
  const words = describeWindows(rows);
  /** Any day that can be followed may be saved; 8 hours within 9 is only advice. */
  const mayall = check.usable;

  const change = (id: number, patch: Partial<WorkWindow>) => setRows((all) => all.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (mayall) onSave(sortWindows(rows), notify);
  };

  return (
    <form onSubmit={submit} className="space-y-4 text-sm">
      <ol className="space-y-2">
        {rows.map((row, i) => {
          const problem = check.problems[i];
          const length = isValidTime(row.start) && isValidTime(row.end) && row.end > row.start ? toMinutes(row.end) - toMinutes(row.start) : null;
          return (
            <li key={row.id}>
              <div className="flex flex-wrap items-end gap-2">
                <label className="min-w-0 flex-1">
                  <span className="label">Check in</span>
                  <input type="time" required className={clsx('input mt-1 w-full tabular-nums', problem && 'border-rose-400')} value={row.start} onChange={(e) => change(row.id, { start: e.target.value })} />
                </label>
                <label className="min-w-0 flex-1">
                  <span className="label">Check out</span>
                  <input type="time" required className={clsx('input mt-1 w-full tabular-nums', problem && 'border-rose-400')} value={row.end} onChange={(e) => change(row.id, { end: e.target.value })} />
                </label>
                {/* On a phone this goes above the fields, which need the whole width. */}
                <div className="order-first flex basis-full items-center justify-between gap-2 sm:order-none sm:basis-auto sm:pb-0.5">
                  <span className="text-slate-600 tabular-nums sm:w-14 sm:text-right">{length === null ? '' : fmtMinutes(length)}</span>
                  <button type="button" className="btn btn-ghost btn-sm" disabled={rows.length === 1} onClick={() => setRows((all) => all.filter((r) => r.id !== row.id))} title="Remove this window" aria-label={`Remove window ${i + 1}`}>
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
              {problem && <p className="mt-1 text-xs text-rose-700">{problem}</p>}
            </li>
          );
        })}
      </ol>
      {rows.length < WORKDAY.maxWindows && (
        <button type="button" className="btn btn-sm" onClick={() => setRows((all) => [...all, { ...nextWindow(all), id: (ids.current += 1) }])}>
          <Plus className="h-3.5 w-3.5" />
          Add a window
        </button>
      )}

      <div className={clsx('rounded-md px-3 py-2', words === null ? 'bg-emerald-50 text-emerald-900' : mayall ? 'bg-slate-50 text-slate-700' : 'bg-amber-50 text-amber-900')} aria-live="polite">
        <div className="tabular-nums">
          <span className="font-medium">{fmtMinutes(check.workMinutes)}</span> of work, <span className="font-medium">{fmtMinutes(check.spanMinutes)}</span> from first check-in to last check-out
        </div>
        {words !== null && check.problems.every((p) => p === null) && <div className="mt-0.5">{words} You can save it anyway.</div>}
      </div>

      {scope === 'usual' && (
        <div className="space-y-1">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
            Tell me at each check-in and check-out
          </label>
          {notify && browser.state === 'default' && (
            <button type="button" className="btn btn-sm ml-6" onClick={() => void browser.ask()}>
              Allow notifications
            </button>
          )}
          {notify && browser.state !== 'default' && (
            <p className="ml-6 text-xs text-slate-500">
              {browser.state === 'granted' ? `Notifications are on. They need Workberry open${desktop ? '' : ' in a tab'}.` : 'This browser blocks notifications for Workberry, so you will only see a banner in the app.'}
            </p>
          )}
        </div>
      )}

      {children}

      <div className="flex flex-wrap items-center gap-2">
        {reset && (
          <button type="button" className="btn btn-ghost" onClick={reset.run} disabled={busy}>
            {reset.label}
          </button>
        )}
        <span className="ml-auto flex gap-2">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            {labels.cancel ?? 'Cancel'}
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || !mayall}>
            {busy ? 'Saving…' : (labels.save ?? 'Save')}
          </button>
        </span>
      </div>
    </form>
  );
}
