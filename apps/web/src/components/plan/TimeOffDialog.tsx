import type { Plan, TimeOffDay } from '@workberry/api-client';
import { calendarConfig, leaveCost, leaveLengthLabel, leaveOn } from '@workberry/core/capacity';
import { formatDateLabel, formatRangeLabel } from '@workberry/core/time';
import { useState, type FormEvent } from 'react';
import { useSetTimeOff } from '../../api';
import { hours } from '../../lib/planView';
import { Modal } from '../Modal';
import { errorMessage, useToast } from '../Toast';

export interface TimeOffTarget {
  accountId: string;
  date: string;
}

export interface TimeOffPerson {
  accountId: string;
  displayName: string;
  dailyTargetMinutes: number;
}

/**
 * Mark, change or remove leave. A day that is already off opens the whole leave it belongs to.
 * It stays in Workberry and lowers capacity there.
 */
export function TimeOffDialog({
  people,
  timeOff,
  calendar,
  weekendDays,
  target,
  onClose,
}: {
  /** Whose leave may be set here. */
  people: readonly TimeOffPerson[];
  timeOff: readonly TimeOffDay[];
  calendar: Plan['calendar'];
  weekendDays: readonly number[];
  target: TimeOffTarget;
  onClose: () => void;
}) {
  const save = useSetTimeOff();
  const toast = useToast();
  // Fixed while the dialog is open: a refresh behind it must not change what "this leave" means.
  const [leave] = useState(() => leaveOn(timeOff.filter((d) => d.accountId === target.accountId), target.date, weekendDays));
  const [accountId, setAccountId] = useState(target.accountId);
  const [from, setFrom] = useState(leave?.from ?? target.date);
  const [to, setTo] = useState(leave?.to ?? target.date);
  const [kind, setKind] = useState<'leave' | 'half'>(leave?.kind ?? 'leave');
  const [reason, setReason] = useState(leave?.reason ?? '');
  const person = people.find((p) => p.accountId === accountId);
  const name = person?.displayName ?? '';
  const fromCalendar = timeOff.some((d) => d.accountId === accountId && d.date === target.date && d.source === 'calendar');

  const cost = from && to >= from ? leaveCost(from, to, kind, calendarConfig(calendar, person?.dailyTargetMinutes ?? 0, weekendDays)) : null;

  const send = (body: Parameters<typeof save.mutate>[0], done: string) =>
    save.mutate(body, {
      onSuccess: () => {
        toast.push('success', done, 'Capacity is updated');
        onClose();
      },
      onError: (e) => toast.push('error', 'Could not save the time off', errorMessage(e)),
    });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!from || to < from) return;
    const note = reason.trim();
    send(
      { accountId, from, to, kind, ...(note ? { reason: note } : {}), ...(leave ? { replaces: { from: leave.from, to: leave.to } } : {}) },
      `${name} is off ${kind === 'half' ? 'half a day ' : ''}${formatRangeLabel(from, to)}`,
    );
  };
  const remove = (first: string, last: string) => send({ accountId, from: first, to: last, kind: 'none' }, `${name} is working ${formatRangeLabel(first, last)}`);

  return (
    <Modal title={leave ? 'Change time off' : 'Mark time off'} description="Kept in Workberry only, and taken off the capacity on those days. Weekends are skipped." busy={save.isPending} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <label className="block">
          <span className="label">Who</span>
          <select className="input mt-1 w-full" value={accountId} onChange={(e) => setAccountId(e.target.value)} disabled={people.length <= 1 || leave !== undefined}>
            {people.map((p) => (
              <option key={p.accountId} value={p.accountId}>
                {p.displayName}
              </option>
            ))}
          </select>
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="label">First day</span>
            <input
              type="date"
              required
              className="input mt-1 w-full"
              value={from}
              onChange={(e) => {
                setFrom(e.target.value);
                if (to < e.target.value) setTo(e.target.value);
              }}
            />
          </label>
          <label className="block">
            <span className="label">Last day</span>
            <input type="date" required min={from} className="input mt-1 w-full" value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
        </div>
        <fieldset>
          <legend className="label">How much of each day</legend>
          <div className="mt-1 flex gap-4 text-sm">
            <label className="flex items-center gap-2">
              <input type="radio" name="kind" checked={kind === 'leave'} onChange={() => setKind('leave')} /> The whole day
            </label>
            <label className="flex items-center gap-2">
              <input type="radio" name="kind" checked={kind === 'half'} onChange={() => setKind('half')} /> Half
            </label>
          </div>
        </fieldset>
        <label className="block">
          <span className="label">Note (optional, the team can see it)</span>
          <input className="input mt-1 w-full" maxLength={120} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Annual leave" />
        </label>
        <p className="rounded-md bg-slate-50 px-3 py-2 text-sm text-slate-700" aria-live="polite">
          {!cost?.workingDays ? 'No working days in these dates.' : person?.dailyTargetMinutes === 0 ? `${leaveLengthLabel(cost.workingDays, kind)}. ${name} has no hours on the plan, so capacity stays the same.` : cost.minutes === 0 ? 'Already a team half day, so capacity stays the same.' : `${leaveLengthLabel(cost.workingDays, kind)}: ${hours(cost.minutes)} less capacity.`}
          {fromCalendar && ` This leave comes from ${name}’s calendar; what you save here overrules it.`}
        </p>
        {leave && leave.from !== leave.to && (
          <button type="button" className="text-sm text-slate-600 underline underline-offset-2 hover:text-slate-900 disabled:opacity-50" disabled={save.isPending} onClick={() => remove(target.date, target.date)}>
            Keep the leave, but work on {formatDateLabel(target.date)}
          </button>
        )}
        <div className="flex items-center justify-end gap-2">
          {leave && (
            <button type="button" className="btn btn-danger mr-auto" disabled={save.isPending} onClick={() => remove(leave.from, leave.to)}>
              Remove
            </button>
          )}
          <button type="button" className="btn" onClick={onClose} disabled={save.isPending}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={save.isPending || !from || to < from}>
            {save.isPending ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
