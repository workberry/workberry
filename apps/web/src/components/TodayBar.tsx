import { Link } from '@tanstack/react-router';
import type { Summary } from '@workberry/api-client';
import { formatDateLabel, weekdayName } from '@workberry/core/time';
import clsx from 'clsx';
import type { ReactNode } from 'react';
import { fmtHoursCompact, fmtMinutes } from '../lib/format';
import { usePeriod } from '../lib/period';

const TONES: Record<Summary['today']['status'], { bar: string; text: string }> = {
  good: { bar: 'bg-emerald-500', text: 'text-emerald-700' },
  warning: { bar: 'bg-amber-500', text: 'text-amber-700' },
  critical: { bar: 'bg-rose-500', text: 'text-rose-700' },
  off: { bar: 'bg-slate-300', text: 'text-slate-500' },
};

function statusLine(today: Summary['today'], noHours: boolean): string {
  switch (today.status) {
    case 'good':
      return 'Target met';
    case 'off':
      return noHours ? 'No hours are expected of you' : 'Day off';
    case 'critical':
      return `${fmtMinutes(today.remainingMinutes)} to go, and it is past 15:00`;
    default:
      return `${fmtMinutes(today.remainingMinutes)} to go`;
  }
}

/** The team's week. Its days off are light blue, a colour no other state here uses. */
function WeekStrip({
  week,
  selectedDate,
  onSelect,
}: {
  week: Summary['week'];
  selectedDate: string | null;
  onSelect: (date: string) => void;
}) {
  return (
    <div className="flex items-end gap-0.5 sm:gap-1">
      {week.map((day) => {
        const pct = day.capacityMinutes ? Math.min(100, (day.loggedMinutes / day.capacityMinutes) * 100) : 0;
        const off = day.capacityMinutes === 0;
        const met = !off && day.loggedMinutes >= day.capacityMinutes;
        const selected = selectedDate === day.date;
        const { weekend } = day;
        return (
          <button
            key={day.date}
            type="button"
            onClick={() => onSelect(day.date)}
            title={`${formatDateLabel(day.date)}${weekend ? ', weekend' : ''}: ${fmtMinutes(day.loggedMinutes)}${off ? ' logged' : ` of ${fmtMinutes(day.capacityMinutes)}`}`}
            className={clsx(
              'flex min-w-0 flex-1 flex-col items-center gap-1 rounded-md border px-1 py-1.5 text-xs transition lg:w-12 lg:flex-none',
              selected ? 'border-indigo-500 bg-indigo-50' : weekend ? 'border-transparent bg-sky-100 hover:bg-sky-200' : 'border-transparent hover:bg-slate-100',
              day.isToday && !selected && 'ring-1 ring-slate-300',
            )}
          >
            <span className={clsx('font-medium', weekend ? 'text-sky-800' : off ? 'text-slate-400' : 'text-slate-600')}>{weekdayName(day.date).slice(0, 3)}</span>
            <span className={clsx('flex h-10 w-3 items-end overflow-hidden rounded-sm', weekend ? 'bg-white' : 'bg-slate-100')}>
              <span
                className={clsx('w-full rounded-sm', off ? (weekend ? 'bg-sky-500' : 'bg-slate-300') : met ? 'bg-emerald-500' : day.loggedMinutes > 0 ? 'bg-amber-400' : 'bg-transparent')}
                style={{ height: `${off ? (day.loggedMinutes > 0 ? 100 : 0) : pct}%` }}
              />
            </span>
            <span className={clsx('tabular-nums', day.loggedMinutes > 0 ? 'text-slate-800' : weekend ? 'text-sky-800' : 'text-slate-400')}>
              {day.loggedMinutes > 0 ? fmtHoursCompact(day.loggedMinutes) : off ? '·' : '0'}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function SprintStanding({ sprint }: { sprint: Summary['sprint'] }) {
  const period = usePeriod();
  if (!sprint) {
    return (
      <div className="text-sm text-slate-500 sm:col-span-2 lg:col-span-1">
        <div className="text-xs font-medium tracking-wide text-slate-500 uppercase">Sprint</div>
        <div className="mt-1">No active sprint</div>
      </div>
    );
  }
  const behind = sprint.missingToDateMinutes > 0;
  const over = sprint.state === 'closed';
  return (
    <div className="text-sm sm:col-span-2 lg:col-span-1">
      <div className="text-xs font-medium tracking-wide text-slate-500 uppercase">
        <Link to="/team" search={{ sprint: sprint.id }} className="hover:text-slate-800 hover:underline">
          {sprint.name}
        </Link>
        {over && ' · ended'}
      </div>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-2">
        <span className="text-xl font-semibold tabular-nums">{fmtMinutes(sprint.loggedMinutes)}</span>
        <span className="text-slate-500">{sprint.expectedMinutes > 0 ? `of ${fmtMinutes(sprint.expectedToDateMinutes)} expected${over ? '' : ' so far'}` : 'logged'}</span>
      </div>
      <div className={clsx('mt-1', sprint.expectedMinutes === 0 ? 'text-slate-500' : behind ? 'text-amber-700' : 'text-emerald-700')}>
        {sprint.expectedMinutes === 0 ? 'No hours expected' : behind ? `${fmtMinutes(sprint.missingToDateMinutes)} ${over ? 'not logged' : 'behind'}` : over ? 'All logged' : 'On track'}
        {sprint.outsideWindowMinutes > 0 && (
          <span className="text-slate-500"> · {fmtMinutes(sprint.outsideWindowMinutes)} logged outside the {period}</span>
        )}
      </div>
      <div className="mt-0.5 text-xs text-slate-400">
        {formatDateLabel(sprint.firstDay)} – {formatDateLabel(sprint.lastDay)} · {fmtMinutes(sprint.expectedMinutes)} total
      </div>
    </div>
  );
}

export function TodayBar({
  summary,
  noHours,
  selectedDate,
  onSelectDate,
  children,
}: {
  summary: Summary;
  /** The viewer has 0 hours a day, so a day without a target is not a day off. */
  noHours: boolean;
  selectedDate: string | null;
  onSelectDate: (date: string) => void;
  /** Shown under today's progress. */
  children?: ReactNode;
}) {
  const { today } = summary;
  const pct = today.targetMinutes ? Math.min(100, Math.round((today.loggedMinutes / today.targetMinutes) * 100)) : 0;
  const tone = TONES[today.status];
  return (
    <section className="card grid gap-4 p-4 sm:grid-cols-2 sm:gap-6 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] lg:items-center">
      <div>
        <div className="text-xs font-medium tracking-wide text-slate-500 uppercase">Today · {formatDateLabel(summary.date)}</div>
        <div className="mt-1 flex items-baseline gap-2">
          <span className="text-3xl font-semibold tabular-nums">{fmtMinutes(today.loggedMinutes)}</span>
          <span className="text-slate-500">of {fmtMinutes(today.targetMinutes)}</span>
        </div>
        <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-100">
          <div className={clsx('h-full rounded-full transition-all', tone.bar)} style={{ width: `${pct}%` }} />
        </div>
        <div className={clsx('mt-1 text-sm', tone.text)}>{statusLine(today, noHours)}</div>
        {children}
      </div>
      <WeekStrip week={summary.week} selectedDate={selectedDate} onSelect={onSelectDate} />
      <SprintStanding sprint={summary.sprint} />
    </section>
  );
}
