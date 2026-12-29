import type { Plan } from '@workberry/api-client';
import { finishedBefore, isWorkItem, personColor, plannedLoad } from '@workberry/core/planning';
import { addDays, eachDate, firstWeekday, formatDateLabel, isWeekend, startOfWeek, weekday, weekdayName } from '@workberry/core/time';
import clsx from 'clsx';
import { ChevronLeft, ChevronRight, TreePalm, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { periodOf } from '../../lib/period';
import { dayCount, hours, personCapacity, sprintDays, sum } from '../../lib/planView';
import { AutomaticLeaveCard } from './AutomaticLeave';
import { PersonBadge } from './PersonBadge';
import { WhoIsOffCard } from './WhoIsOff';

const WEEKS = 5;

/** Who is away on which day, the team's holidays, and what every sprint can hold because of them. */
export function TimeOffBoard({
  plan,
  who,
  canEdit,
  onLeave,
  onHoliday,
  onConnect,
}: {
  plan: Plan;
  who: string | undefined;
  canEdit: boolean;
  onLeave: (accountId: string, date: string) => void;
  onHoliday: (date: string) => void;
  onConnect: (accountId: string | null) => void;
}) {
  const firstDay = firstWeekday(plan.weekendDays);
  const [start, setStart] = useState(() => startOfWeek(plan.sprint?.startDate && plan.sprint.startDate > plan.today ? plan.sprint.startDate : plan.today, firstDay));
  const days = eachDate(start, addDays(start, WEEKS * 7 - 1)).filter((d) => !isWeekend(d, plan.weekendDays));
  const people = who ? plan.people.filter((p) => p.accountId === who) : plan.people;
  const calendar = new Map(plan.calendar.map((d) => [d.date, d]));
  const sprintOf = (date: string) => plan.sprints.find((s) => s.startDate && s.endDate && s.startDate <= date && date <= s.endDate);

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <section className="card min-w-0 p-4 lg:col-span-3" aria-label="Time off calendar">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold text-slate-900">
            {formatDateLabel(days[0]!)} – {formatDateLabel(days.at(-1)!)}
          </h2>
          <span className="text-xs text-slate-500">{canEdit ? "Click a person's day to mark time off, or a team day to make it a holiday or half day." : 'Click one of your days to mark time off.'}</span>
          <span className="ml-auto flex gap-1">
            <button type="button" className="btn btn-sm px-1.5" aria-label="Earlier" onClick={() => setStart((s) => addDays(s, -14))}>
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button type="button" className="btn btn-sm" onClick={() => setStart(startOfWeek(plan.today, firstDay))}>
              Today
            </button>
            <button type="button" className="btn btn-sm px-1.5" aria-label="Later" onClick={() => setStart((s) => addDays(s, 14))}>
              <ChevronRight className="h-4 w-4" />
            </button>
          </span>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-240 table-fixed border-separate border-spacing-x-0.5 border-spacing-y-1 text-xs">
            <thead>
              <tr>
                <th className="sticky left-0 z-10 w-40 bg-white" />
                {days.map((date) => {
                  const sprint = sprintOf(date);
                  const opens = sprint && (sprint.startDate === date || date === days[0]);
                  return (
                    <th key={date} className={clsx('pb-1 text-center align-bottom font-normal text-slate-500', weekday(date) === firstDay && 'border-l-2 border-slate-200')}>
                      <span className="relative block h-4 text-left">{opens && <span className="absolute left-0.5 text-[10px] font-medium whitespace-nowrap text-slate-600">{sprint.name}</span>}</span>
                      <span className="block text-[10px]">{weekdayName(date)}</span>
                      <span className={clsx('mx-auto flex h-6 w-6 items-center justify-center rounded-full text-sm tabular-nums', date === plan.today ? 'bg-indigo-600 font-semibold text-white' : 'text-slate-800')}>{Number(date.slice(8))}</span>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row" className="sticky left-0 z-10 bg-white pr-2 text-left font-medium text-slate-600">
                  Whole team
                </th>
                {days.map((date) => {
                  const day = calendar.get(date);
                  const kind = day?.kind ?? 'full';
                  return (
                    <td key={date} className="p-0">
                      <button
                        type="button"
                        disabled={!canEdit}
                        onClick={() => onHoliday(date)}
                        title={day?.note ?? undefined}
                        aria-label={`${formatDateLabel(date)}, whole team: ${kind === 'full' ? 'full day' : kind === 'half' ? 'half day' : 'holiday'}`}
                        className={clsx(
                          'h-8 w-full truncate rounded text-[10px] outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40',
                          kind === 'holiday' ? 'bg-amber-200 font-medium text-amber-950' : kind === 'half' ? 'bg-amber-100 text-amber-900' : 'bg-slate-50 text-transparent',
                          canEdit && kind === 'full' && 'hover:bg-slate-100 hover:text-slate-500',
                        )}
                      >
                        {kind === 'holiday' ? 'Off' : kind === 'half' ? 'Half' : '+'}
                      </button>
                    </td>
                  );
                })}
              </tr>
              {people.map((person) => {
                const color = personColor(person.color);
                const { byDay, offByDay } = personCapacity(plan, person, days);
                const editable = canEdit || person.me;
                const ahead = sum(plan.timeOff.filter((d) => d.accountId === person.accountId && d.date >= plan.today).map((d) => (d.kind === 'half' ? 0.5 : 1)));
                return (
                  <tr key={person.accountId}>
                    <th scope="row" className="sticky left-0 z-10 bg-white pr-2 text-left font-normal">
                      <span className="flex items-center gap-2">
                        <PersonBadge name={person.displayName} color={color} />
                        <span className="min-w-0">
                          <span className="block truncate font-medium text-slate-800">{person.displayName}</span>
                          {ahead > 0 && <span className="block truncate text-[11px] text-slate-500">{dayCount(ahead)} off ahead</span>}
                        </span>
                      </span>
                    </th>
                    {days.map((date) => {
                      const off = offByDay[date];
                      const closed = calendar.get(date)?.kind === 'holiday';
                      return (
                        <td key={date} className="p-0">
                          <button
                            type="button"
                            disabled={!editable || closed}
                            onClick={() => onLeave(person.accountId, date)}
                            title={off ? `${off.kind === 'half' ? 'Half day off' : 'Off'}${off.reason ? `: ${off.reason}` : ''}${off.source === 'calendar' ? ' (from their calendar)' : ''}` : undefined}
                            aria-label={`${person.displayName}, ${formatDateLabel(date)}: ${closed ? 'holiday' : off ? (off.kind === 'half' ? 'half day off' : 'off') : `${hours(byDay[date] ?? 0)}`}`}
                            className={clsx(
                              'flex h-9 w-full items-center justify-center rounded text-[11px] tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40',
                              closed ? 'bg-amber-50 text-transparent' : !off && 'bg-slate-50 text-slate-400',
                              editable && !closed && !off && 'hover:bg-slate-200 hover:text-slate-700',
                            )}
                            style={off && !closed ? { background: off.kind === 'half' ? `linear-gradient(90deg, ${color.light} 50%, #f1f5f9 50%)` : color.light, color: off.kind === 'half' ? '#0f172a' : color.ink } : undefined}
                          >
                            {off && !closed ? off.kind === 'half' ? <span className="ml-auto w-1/2 text-center">½</span> : <TreePalm className="h-4 w-4" /> : hours(byDay[date] ?? 0)}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <div className="min-w-0 space-y-4 lg:col-span-2">
        <CapacityTable plan={plan} who={who} />
        <AutomaticLeaveCard plan={plan} canEdit={canEdit} onConnect={onConnect} />
      </div>
      <WhoIsOffCard plan={plan} who={who} limit={12} canEdit={canEdit} onLeave={onLeave} onHoliday={onHoliday} />
    </div>
  );
}

/** What this and the coming sprints can hold, person by person, next to what is already planned. */
function CapacityTable({ plan, who }: { plan: Plan; who: string | undefined }) {
  const period = periodOf(plan);
  const people = who ? plan.people.filter((p) => p.accountId === who) : plan.people;
  const rows = plan.sprints
    .filter((s) => s.startDate && s.endDate && (s.id === plan.sprint?.id || s.endDate >= plan.today))
    .map((sprint) => {
      const days = sprintDays(plan, sprint);
      const capacity = people.map((p) => personCapacity(plan, p, days.map((d) => d.date)));
      const items = plan.issues.filter((i) => i.sprintIds.includes(sprint.id) && isWorkItem(i) && people.some((p) => p.accountId === i.assigneeAccountId));
      const load = plannedLoad(items);
      return { sprint, capacity, total: sum(capacity.map((c) => c.minutes)), planned: sum(items.filter((i) => !finishedBefore(i, sprint.startDate!)).map((i) => load.get(i.key) ?? 0)), workDays: days.filter((d) => d.kind === 'full' || d.kind === 'half').length };
    });
  return (
    <section className="card min-w-0 p-4">
      <h2 className="text-sm font-semibold text-slate-900">Capacity by {period}</h2>
      <p className="mt-0.5 text-xs text-slate-500">Hours left after team holidays and each person's leave.</p>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-120 text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-xs text-slate-500">
              <th className="py-2 pr-3 text-left font-medium capitalize">{period}</th>
              {people.map((p) => (
                <th key={p.accountId} className="px-2 py-2 text-right font-medium">
                  <span className="inline-flex items-center gap-1.5" title={p.displayName}>
                    <PersonBadge name={p.displayName} color={personColor(p.color)} size="sm" />
                  </span>
                </th>
              ))}
              <th className="px-2 py-2 text-right font-medium">Capacity</th>
              <th className="px-2 py-2 text-right font-medium">Planned</th>
              <th className="py-2 pl-2 text-right font-medium">Room</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ sprint, capacity, total, planned, workDays }) => (
              <tr key={sprint.id} className={clsx('border-b border-slate-100 last:border-0', sprint.id === plan.sprint?.id && 'bg-slate-50')}>
                <td className="py-2 pr-3">
                  <span className="block font-medium text-slate-900">{sprint.name}</span>
                  <span className="block text-xs text-slate-500">
                    {formatDateLabel(sprint.startDate!)} – {formatDateLabel(sprint.endDate!)} · {workDays} working days
                    {sprint.datesFrom !== 'jira' && ' · dates not in Jira'}
                  </span>
                </td>
                {capacity.map((c, i) => (
                  <td key={people[i]!.accountId} className="px-2 py-2 text-right text-slate-600 tabular-nums">
                    {hours(c.minutes)}
                    {c.daysOff > 0 && <span className="block text-[11px] text-slate-500">{Math.round(c.daysOff * 10) / 10}d off</span>}
                  </td>
                ))}
                <td className="px-2 py-2 text-right font-semibold text-slate-900 tabular-nums">{hours(total)}</td>
                <td className="px-2 py-2 text-right text-slate-600 tabular-nums">{hours(planned)}</td>
                <td className={clsx('py-2 pl-2 text-right tabular-nums', planned > total ? 'font-medium text-rose-700' : 'text-slate-600')}>
                  {planned > total ? (
                    <span className="inline-flex items-center gap-1">
                      <TriangleAlert className="h-3.5 w-3.5" />
                      {hours(planned - total)} over
                    </span>
                  ) : (
                    hours(total - planned)
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
