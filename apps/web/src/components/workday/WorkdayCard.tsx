/** Work times on the Today page: where the day stands, its windows, and the next punch. */
import type { Workday } from '@workberry/api-client';
import { toMinutes } from '@workberry/core/time';
import { dayWords, finishWords, stepPairs, type DayStep, type FollowedDay } from '@workberry/core/workday';
import clsx from 'clsx';
import { AlarmClock, Check } from 'lucide-react';
import { useState } from 'react';
import { useUndoPunch, useWorkday } from '../../api';
import { fmtMinutes } from '../../lib/format';
import { LoadError } from '../LoadError';
import { errorMessage, useToast } from '../Toast';
import { AlreadyDone, PunchButton } from './PunchButton';
import { WorkTimesDialog } from './WorkTimesDialog';

const OFF = { leave: 'You are on leave today', holiday: 'Today is a holiday', weekend: 'It is the weekend' } as const;

export function WorkdayCard() {
  const query = useWorkday();
  const [editing, setEditing] = useState(false);
  const workday = query.data;
  if (!workday) return <LoadError query={query} what="your work times" />;
  const { day } = workday;
  return (
    <>
      {day ? (
        <Following workday={workday} day={day} onEdit={() => setEditing(true)} />
      ) : (
        <section className="card flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 text-sm" aria-label="Work times">
          <AlarmClock className="h-4 w-4 shrink-0 text-slate-400" />
          <p className="min-w-48 flex-1 text-slate-600">
            {workday.off && workday.usual.length > 0
              ? `${OFF[workday.off]}, so there is nothing to check in for.`
              : 'Plan when you check in and out, breaks included. Workberry tells you at each time and works out when you reach 8h.'}
          </p>
          {workday.off !== 'leave' || workday.usual.length === 0 ? (
            <button type="button" className="btn btn-sm" onClick={() => setEditing(true)}>
              {workday.usual.length ? 'Change work times' : 'Set work times'}
            </button>
          ) : null}
        </section>
      )}
      {editing && <WorkTimesDialog workday={workday} onClose={() => setEditing(false)} />}
    </>
  );
}

function Following({ workday, day, onEdit }: { workday: Workday; day: FollowedDay; onEdit: () => void }) {
  const undo = useUndoPunch();
  const toast = useToast();
  const words = dayWords(day);
  const finish = finishWords(day);
  const last = workday.lastPunch;
  const assumed = day.steps.some((s) => s.state === 'assumed');
  return (
    <section className={clsx('card p-4', day.due && 'border-indigo-300 ring-1 ring-indigo-200')} aria-label="Work times">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="min-w-52 flex-1">
          <div className="text-xs font-medium tracking-wide text-slate-500 uppercase">Work times{workday.own && ' · today only'}</div>
          <div className="mt-1 text-lg font-semibold text-slate-900" role="status">
            {words.title}
          </div>
          <div className="text-sm text-slate-600">{words.detail}</div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {day.due && <AlreadyDone due={day.due} />}
          <PunchButton workday={workday} kind={day.working ? 'out' : 'in'} primary={day.due !== null} />
        </div>
      </div>

      <Bar day={day} now={workday.now} />

      <ul className="mt-3 flex flex-wrap gap-2 text-sm" aria-label="Today’s windows">
        {stepPairs(day.steps).map((pair) => {
          const past = [pair.in, pair.out].every((s) => s && (s.state === 'marked' || s.state === 'assumed'));
          const guess = [pair.in, pair.out].some((s) => s?.state === 'assumed');
          const running = !past && pair.in.state !== 'planned' && pair.in.state !== 'due';
          return (
            <li
              key={pair.in.time}
              title={guess ? 'Not marked here, so taken from your plan' : undefined}
              className={clsx(
                'inline-flex items-center gap-1.5 rounded-md border px-2 py-1 tabular-nums',
                past ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : running ? 'border-indigo-300 bg-indigo-50 text-indigo-900' : 'border-slate-200 text-slate-600',
                guess && 'border-dashed',
              )}
            >
              {past && !guess && <Check className="h-3.5 w-3.5" aria-label="done" />}
              {pair.in.time} – {pair.out?.time ?? 'now'}
            </li>
          );
        })}
      </ul>

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-600">
        <span>
          <span className="font-medium text-slate-900 tabular-nums">{fmtMinutes(day.workedMinutes)}</span> of {fmtMinutes(day.targetMinutes)}
          {day.sure ? '' : day.workedMinutes > 0 ? ', going by your plan' : ''}
        </span>
        {finish && <span className={clsx(finish.long && 'font-medium text-amber-700')}>{finish.text}</span>}
        {workday.half && !workday.own && <span className="font-medium text-amber-700">Half of today is off: change today’s times to match</span>}
        <span className="ml-auto flex gap-3">
          {last && (
            <button
              type="button"
              className="font-medium text-slate-600 hover:text-slate-900 hover:underline"
              disabled={undo.isPending}
              onClick={() =>
                undo.mutate(undefined, {
                  onSuccess: () => toast.push('success', `Check-${last.kind} at ${last.time} taken back here`, 'Nothing changes in the time clock'),
                  onError: (e) => toast.push('error', 'Could not take it back', errorMessage(e)),
                })
              }
            >
              Undo check-{last.kind} at {last.time}
            </button>
          )}
          <button type="button" className="font-medium text-indigo-700 hover:underline" onClick={onEdit}>
            Change times
          </button>
        </span>
      </div>
      {assumed && <p className="mt-2 text-xs text-slate-500">Dashed times were not marked here, so they come from your plan. The time clock has the official ones.</p>}
    </section>
  );
}

/** The day to scale: marked solid, assumed paler, still to come grey, now as a line. */
function Bar({ day, now }: { day: FollowedDay; now: string }) {
  const at = toMinutes(now);
  const pairs = stepPairs(day.steps);
  const times = day.steps.map((s) => toMinutes(s.time));
  const from = Math.min(...times);
  const to = Math.max(...times, from + 60, ...(day.working ? [at] : []));
  const left = (minutes: number) => `${((minutes - from) / (to - from)) * 100}%`;
  const width = (a: number, b: number) => `${(Math.max(0, b - a) / (to - from)) * 100}%`;
  const over = (step: DayStep | null) => step !== null && (step.state === 'marked' || step.state === 'assumed');
  return (
    <div className="relative mt-4 h-3" aria-hidden>
      <div className="absolute inset-x-0 top-1/2 h-px bg-slate-200" />
      {pairs.map((pair) => {
        const start = toMinutes(pair.in.time);
        const end = pair.out ? toMinutes(pair.out.time) : at;
        const begun = over(pair.in);
        const guess = [pair.in, pair.out].some((s) => s?.state === 'assumed');
        const done = begun ? (over(pair.out) || (guess && at > end) ? end : Math.max(start, at)) : start;
        return (
          <div key={pair.in.time}>
            <div className="absolute inset-y-0 rounded-sm bg-slate-200" style={{ left: left(start), width: width(start, Math.max(end, done)) }} />
            {done > start && <div className={clsx('absolute inset-y-0 rounded-sm', over(pair.out) ? (guess ? 'bg-emerald-300' : 'bg-emerald-500') : guess ? 'bg-indigo-300' : 'bg-indigo-500')} style={{ left: left(start), width: width(start, done) }} />}
          </div>
        );
      })}
      {at >= from && at <= to && <div className="absolute -inset-y-1 w-0.5 -translate-x-1/2 bg-slate-900" style={{ left: left(at) }} />}
    </div>
  );
}
