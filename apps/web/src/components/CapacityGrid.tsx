import type { SprintGrid } from '@workberry/api-client';
import { weekdayName } from '@workberry/core/time';
import clsx from 'clsx';
import { fmtHoursCompact, fmtMinutes } from '../lib/format';

type Day = SprintGrid['grid']['days'][number];
type Off = 'leave' | 'half' | undefined;

/** Judged against what this person had to work that day, so leave is never a missed day. */
function cellTone(day: Day, minutes: number, capacity: number, off: Off, today: string): string {
  if (day.kind === 'weekend' || day.kind === 'holiday') {
    return minutes > 0 ? 'bg-slate-100 text-slate-700' : 'bg-slate-50 text-slate-300';
  }
  if (off === 'leave') return 'bg-sky-50 text-sky-800';
  if (day.date > today) return minutes > 0 ? 'text-slate-700' : 'text-slate-300';
  // No hours on the plan: nothing was expected, so nothing was met or missed.
  if (capacity === 0) return minutes > 0 ? 'bg-slate-50 text-slate-700' : 'text-slate-300';
  if (minutes >= capacity) return 'bg-emerald-50 text-emerald-800';
  if (minutes > 0) return 'bg-amber-50 text-amber-800';
  return 'bg-rose-50 text-rose-700';
}

export function CapacityGrid({
  data,
  canEdit,
  onDay,
}: {
  data: SprintGrid;
  canEdit: boolean;
  onDay: (date: string) => void;
}) {
  const { grid, today, toDate } = data;
  const toDateByPerson = new Map(toDate.perPerson.map((p) => [p.accountId, p]));
  const sprintOver = grid.days.every((d) => d.date <= today);
  const teamMissing = sprintOver ? grid.totals.missingMinutes : toDate.missingMinutes;

  return (
    <div className="card overflow-x-auto">
      <table className="w-full text-xs">
        <thead>
          <tr className="bg-slate-50 text-slate-500">
            <th className="sticky left-0 z-10 bg-slate-50 px-3 py-2 text-left font-medium">Person</th>
            {grid.days.map((day) => {
              const dayNumber = Number(day.date.slice(8, 10));
              const isToday = day.date === today;
              return (
                <th key={day.date} className={clsx('px-1 py-1.5 text-center font-medium', isToday && 'bg-indigo-50 text-indigo-700')}>
                  <button
                    type="button"
                    disabled={!canEdit || day.kind === 'weekend'}
                    onClick={() => onDay(day.date)}
                    title={
                      `${day.date}: ${day.kind} (${fmtMinutes(day.capacityMinutes)})${canEdit && day.kind !== 'weekend' ? '. Click to change it for the whole team.' : ''}`
                    }
                    className={clsx('flex w-full flex-col items-center rounded px-1 py-0.5', canEdit && day.kind !== 'weekend' && 'hover:bg-slate-200/60')}
                  >
                    <span className="text-[10px] uppercase">{weekdayName(day.date).slice(0, 2)}</span>
                    <span className="text-sm font-semibold text-slate-700 tabular-nums">{dayNumber}</span>
                    <span
                      className={clsx(
                        'mt-0.5 h-1 w-6 rounded-full',
                        day.kind === 'full' ? 'bg-slate-400' : day.kind === 'half' ? 'bg-amber-400' : day.kind === 'holiday' ? 'bg-rose-300' : 'bg-slate-200',
                      )}
                    />
                  </button>
                </th>
              );
            })}
            <th className="px-2 py-2 text-right font-medium">Logged</th>
            <th className="px-2 py-2 text-right font-medium">{sprintOver ? 'Expected' : 'Expected so far'}</th>
            <th className="px-2 py-2 text-right font-medium">Missing</th>
            <th className="px-2 py-2 text-right font-medium" title="Logged on these tickets, but on days before or after the ones shown">
              Outside
            </th>
          </tr>
        </thead>
        <tbody>
          {grid.rows.map((row) => {
            const pt = toDateByPerson.get(row.accountId);
            const expected = sprintOver ? row.expectedMinutes : (pt?.expectedMinutes ?? row.expectedMinutes);
            const missing = sprintOver ? row.missingMinutes : (pt?.missingMinutes ?? row.missingMinutes);
            return (
              <tr key={row.accountId} className="border-t border-slate-100">
                <td className="sticky left-0 z-10 bg-white px-3 py-1.5 font-medium whitespace-nowrap text-slate-800">{row.displayName}</td>
                {grid.days.map((day) => {
                  const minutes = row.minutesByDay[day.date] ?? 0;
                  const capacity = row.capacityByDay[day.date] ?? day.capacityMinutes;
                  // A holiday already covers any leave marked over it.
                  const off: Off = day.capacityMinutes > 0 ? row.timeOff[day.date] : undefined;
                  return (
                    <td
                      key={day.date}
                      className={clsx('px-1 py-1.5 text-center tabular-nums', cellTone(day, minutes, capacity, off, today))}
                      title={`${day.date}: ${fmtMinutes(minutes)}${off === 'leave' ? ', on leave' : off === 'half' ? `, half day off (${fmtMinutes(capacity)} to work)` : ''}`}
                    >
                      {minutes > 0 ? fmtHoursCompact(minutes) : off === 'leave' ? 'off' : day.date <= today && capacity > 0 ? '0' : ''}
                    </td>
                  );
                })}
                <td className="px-2 py-1.5 text-right font-medium tabular-nums">{fmtHoursCompact(row.loggedMinutes)}h</td>
                <td className="px-2 py-1.5 text-right text-slate-500 tabular-nums">{fmtHoursCompact(expected)}h</td>
                <td className={clsx('px-2 py-1.5 text-right font-medium tabular-nums', missing > 0 ? 'text-rose-700' : expected > 0 ? 'text-emerald-700' : 'text-slate-400')}>
                  {missing > 0 ? `${fmtHoursCompact(missing)}h` : expected > 0 ? '✓' : '–'}
                </td>
                <td className="px-2 py-1.5 text-right text-slate-400 tabular-nums">{row.outsideWindowMinutes > 0 ? `${fmtHoursCompact(row.outsideWindowMinutes)}h` : ''}</td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr className="border-t-2 border-slate-200 bg-slate-50 font-medium">
            <td className="sticky left-0 z-10 bg-slate-50 px-3 py-2">Team</td>
            {grid.days.map((day) => {
              const minutes = grid.rows.reduce((sum, row) => sum + (row.minutesByDay[day.date] ?? 0), 0);
              return (
                <td key={day.date} className="px-1 py-2 text-center text-slate-600 tabular-nums">
                  {minutes > 0 ? fmtHoursCompact(minutes) : ''}
                </td>
              );
            })}
            <td className="px-2 py-2 text-right tabular-nums">{fmtHoursCompact(grid.totals.loggedMinutes)}h</td>
            <td className="px-2 py-2 text-right text-slate-500 tabular-nums">{fmtHoursCompact(sprintOver ? grid.totals.expectedMinutes : toDate.expectedMinutes)}h</td>
            <td className={clsx('px-2 py-2 text-right tabular-nums', teamMissing > 0 ? 'text-rose-700' : 'text-slate-500')}>{fmtHoursCompact(teamMissing)}h</td>
            <td className="px-2 py-2 text-right text-slate-400 tabular-nums">{grid.totals.outsideWindowMinutes > 0 ? `${fmtHoursCompact(grid.totals.outsideWindowMinutes)}h` : ''}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
