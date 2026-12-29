import { JOBS, isDone, jobLabel, jobNoun, plannedMinutes } from '@workberry/core/planning';
import { formatDateLabel, weekdayName } from '@workberry/core/time';
import clsx from 'clsx';
import { useLayoutEffect, useRef } from 'react';
import { CalendarRange, Pencil, TreePalm, TriangleAlert } from 'lucide-react';
import { periodOf } from '../../lib/period';
import { TipBody, useTip } from '../../lib/tip';
import { dayCount, hours, plural, type PersonPlan, type PlanDay, type PlanView } from '../../lib/planView';
import { PersonBadge } from './PersonBadge';

function phaseText(view: PlanView): string {
  const { phase, days, plan, sprint } = view;
  const away = (date: string) => Math.round((Date.parse(date) - Date.parse(plan.today)) / 86_400_000);
  if (phase === 'before') return `Starts in ${plural(away(sprint.startDate!), 'day')}`;
  if (phase === 'after') return `Ended ${plural(-away(sprint.endDate!), 'day')} ago`;
  const working = days.filter((d) => d.kind === 'full' || d.kind === 'half');
  const number = working.filter((d) => d.date <= plan.today).length;
  return `Working day ${number} of ${working.length}`;
}

/**
 * The sprint at a glance: how many hours the people in view really have once holidays and leave
 * are taken out, who is off on which day, and how much of it the planned tickets use.
 */
export function Runway({
  view,
  canEdit,
  onDay,
  onHours,
  onDates,
}: {
  view: PlanView;
  canEdit: boolean;
  onDay: (accountId: string, date: string) => void;
  onHours: (accountId: string) => void;
  onDates: () => void;
}) {
  const { sprint, people, days, work, capacityMinutes } = view;
  const grid = useRef<HTMLDivElement>(null);
  // On a phone the days do not all fit: open on today, not on days that are over.
  useLayoutEffect(() => {
    const box = grid.current;
    const today = box?.querySelector<HTMLElement>('[data-today]');
    if (box && today) box.scrollLeft = today.offsetLeft - box.querySelector('th')!.offsetWidth - today.offsetWidth;
  }, [sprint.id]);
  const free = capacityMinutes - work.plannedMinutes;
  const scale = Math.max(capacityMinutes, work.plannedMinutes, 1);
  const pct = (minutes: number) => `${(minutes / scale) * 100}%`;
  /** The hours split by job: "3 developers 108h + 1 data engineer 36h + lead 36h". */
  const byJob = JOBS.flatMap(({ id }) => {
    const list = people.filter((p) => p.person.job === id);
    if (list.length === 0) return [];
    const who = id === 'lead' && list.length === 1 ? 'lead' : `${list.length} ${jobNoun(id, list.length)}`;
    return `${who} ${hours(list.reduce((s, p) => s + p.capacityMinutes, 0))}`;
  });
  const unsized = view.items.filter((i) => !isDone(i) && plannedMinutes(i) === null).length;
  const lost = view.lostToHolidaysMinutes + view.lostToLeaveMinutes;

  return (
    <section className="overflow-hidden rounded-2xl bg-slate-900 text-slate-300 shadow-lg" aria-label={`Capacity of ${sprint.name}`}>
      <div className="grid gap-x-8 gap-y-6 p-5 lg:grid-cols-[17rem_minmax(0,1fr)] lg:p-6">
        <div className="flex flex-col">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-sm font-semibold text-white">{sprint.name}</span>
            <span className="rounded-full bg-white/10 px-2 py-0.5 text-slate-200">{phaseText(view)}</span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-slate-400">
            <CalendarRange className="h-3.5 w-3.5" />
            {formatDateLabel(sprint.startDate!)} – {formatDateLabel(sprint.endDate!)}
            {sprint.datesFrom !== 'jira' && (
              <span className="inline-flex items-center gap-1 text-amber-300">
                {sprint.datesFrom === 'suggested' ? 'suggested, not in Jira yet' : 'planned here, not in Jira yet'}
                {canEdit && (
                  <button type="button" onClick={onDates} className="inline-flex items-center gap-1 rounded px-1 underline underline-offset-2 hover:text-amber-200">
                    <Pencil className="h-3 w-3" />
                    Change
                  </button>
                )}
              </span>
            )}
          </div>

          <div className="mt-5 text-6xl leading-none font-semibold tracking-tight text-white">{hours(capacityMinutes)}</div>
          <div className="mt-2 text-sm text-slate-300">
            {people.length === 1 ? `${people[0]!.person.displayName} can work this ${periodOf(view.plan)}` : `the team can work this ${periodOf(view.plan)}`}
          </div>
          <div className="mt-1 text-xs text-slate-400">
            {byJob.length > 1 && <div>{byJob.join(' + ')}</div>}
            <div>
              {lost > 0
                ? `Already without ${[view.lostToHolidaysMinutes > 0 && `${hours(view.lostToHolidaysMinutes)} of holidays`, view.lostToLeaveMinutes > 0 && `${hours(view.lostToLeaveMinutes)} of leave`].filter(Boolean).join(' and ')}`
                : 'No holidays or leave planned'}
            </div>
          </div>

          <div className="mt-5">
            <div className="relative flex h-3 gap-0.5 overflow-hidden rounded bg-slate-700">
              <span className="h-full bg-slate-100" style={{ width: pct(work.donePlannedMinutes) }} />
              <span className="h-full bg-slate-400" style={{ width: pct(work.plannedMinutes - work.donePlannedMinutes) }} />
              {free < 0 && <span className="absolute inset-y-0 w-0.5 bg-amber-300" style={{ left: pct(capacityMinutes) }} />}
            </div>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-sm bg-slate-100" /> Done {hours(work.donePlannedMinutes)}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-sm bg-slate-400" /> To do {hours(work.plannedMinutes - work.donePlannedMinutes)}
              </span>
              {free >= 0 ? (
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-sm bg-slate-700" /> Free {hours(free)}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 font-medium text-amber-300">
                  <TriangleAlert className="h-3.5 w-3.5" /> {hours(-free)} over capacity
                </span>
              )}
            </div>
            {view.doneBefore.length > 0 && (
              <p className="mt-2 text-xs text-slate-400">
                {plural(view.doneBefore.length, 'ticket')} in it {view.doneBefore.length === 1 ? 'was' : 'were'} done before it {view.phase === 'before' ? 'starts' : 'started'}, so not counted.
              </p>
            )}
            {unsized > 0 && (
              <p className="mt-2 text-xs text-amber-300">
                {plural(unsized, 'open ticket')} {unsized === 1 ? 'has' : 'have'} no estimate, so the real plan is bigger.
              </p>
            )}
          </div>
        </div>

        <div ref={grid} className="relative -mx-1 min-w-0 overflow-x-auto px-1 pb-1">
          <table className="w-full min-w-190 sm:min-w-150 table-fixed border-separate border-spacing-x-1 border-spacing-y-1 text-xs">
            <thead>
              <tr>
                <th className="sticky -left-1 z-10 w-42 sm:w-48 bg-slate-900 pl-1 text-left align-bottom font-normal text-slate-500">Hours each day</th>
                <th className="w-11 text-center align-bottom font-normal text-slate-500">A day</th>
                {days.map((day) => (
                  <DayHead key={day.date} day={day} today={view.plan.today} />
                ))}
                <th className="w-12 text-right font-normal text-slate-500">Total</th>
              </tr>
            </thead>
            <tbody>
              {people.map((p) => (
                <tr key={p.person.accountId}>
                  <th scope="row" className="sticky -left-1 z-10 bg-slate-900 pr-1 pl-1 text-left font-normal">
                    <span className="flex items-center gap-2">
                      <PersonBadge name={p.person.displayName} color={p.color} dark />
                      <span className="min-w-0">
                        <span className="block truncate font-medium text-slate-100">{p.person.displayName}</span>
                        <span className="block truncate text-[11px] text-slate-500">
                          {jobLabel(p.person.job)}
                          {p.daysOff > 0 && ` · ${dayCount(p.daysOff)} off`}
                        </span>
                      </span>
                    </span>
                  </th>
                  <td className="text-center tabular-nums">
                    {canEdit ? (
                      <button
                        type="button"
                        onClick={() => onHours(p.person.accountId)}
                        className="rounded px-1 py-1 text-slate-300 underline decoration-slate-600 decoration-dotted underline-offset-4 outline-none hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-white"
                        aria-label={`${p.person.displayName} has ${hours(p.person.dailyTargetMinutes)} a day. Change it`}
                        title="Change the hours a day"
                      >
                        {hours(p.person.dailyTargetMinutes)}
                      </button>
                    ) : (
                      <span className="text-slate-400">{hours(p.person.dailyTargetMinutes)}</span>
                    )}
                  </td>
                  {days.map((day) => (
                    <Cell key={day.date} person={p} day={day} today={view.plan.today} canEdit={canEdit || p.person.me} onClick={() => onDay(p.person.accountId, day.date)} />
                  ))}
                  <td className="text-right font-medium text-slate-100 tabular-nums">{hours(p.capacityMinutes)}</td>
                </tr>
              ))}
              {people.length > 1 && (
                <tr className="text-slate-400">
                  <th scope="row" className="sticky -left-1 z-10 bg-slate-900 pt-1 pl-1 text-left font-normal">
                    Team
                  </th>
                  <td />
                  {days.map((day) => (
                    <td key={day.date} className="pt-1 text-center tabular-nums">
                      {day.capacityMinutes ? hours(day.capacityMinutes) : ''}
                    </td>
                  ))}
                  <td className="pt-1 text-right font-medium text-slate-100 tabular-nums">{hours(capacityMinutes)}</td>
                </tr>
              )}
            </tbody>
          </table>
          <p className="sticky left-0 mt-2 w-fit max-w-full text-[11px] text-slate-400">
            {canEdit ? 'Click a day to plan time off for that person, or their hours a day to change them.' : 'Click one of your days to plan time off.'} Striped days are leave.
          </p>
        </div>
      </div>
    </section>
  );
}

function DayHead({ day, today }: { day: PlanDay; today: string }) {
  const off = day.kind === 'weekend' || day.kind === 'holiday';
  const label = day.kind === 'holiday' ? (day.note ?? 'Holiday') : day.kind === 'half' ? (day.note ?? 'Half day') : '';
  return (
    <th data-today={day.date === today || undefined} className={clsx('rounded-t pb-1 text-center align-bottom font-normal', day.kind === 'weekend' && 'w-6', off ? 'text-slate-500' : 'text-slate-400')} title={label ? `${formatDateLabel(day.date)}: ${label}` : formatDateLabel(day.date)}>
      <span className="line-clamp-2 text-[10px] leading-3 text-amber-300">{label}</span>
      <span className="block text-[10px]">{weekdayName(day.date)}</span>
      <span className={clsx('mx-auto mt-0.5 flex h-6 w-6 items-center justify-center rounded-full text-sm tabular-nums', day.date === today ? 'bg-white font-semibold text-slate-900' : off ? '' : 'text-slate-200')}>
        {Number(day.date.slice(8))}
      </span>
    </th>
  );
}

function Cell({ person, day, today, canEdit, onClick }: { person: PersonPlan; day: PlanDay; today: string; canEdit: boolean; onClick: () => void }) {
  const tip = useTip();
  const off = person.offByDay[day.date];
  const minutes = person.capacityByDay[day.date] ?? 0;
  if (day.kind === 'weekend' || day.kind === 'holiday') {
    return (
      <td className="text-center text-slate-700" aria-label={`${formatDateLabel(day.date)}: ${day.kind}`}>
        <span className="inline-block h-1 w-1 rounded-full bg-slate-700" />
      </td>
    );
  }
  const target = person.person.dailyTargetMinutes;
  const share = target > 0 ? Math.min(1, minutes / target) : 0;
  const what = off ? `${off.kind === 'leave' ? 'Off' : 'Off half the day'}${off.reason ? `: ${off.reason}` : ''}` : target === 0 ? 'No hours on the plan' : day.kind === 'half' ? 'Half day for everyone' : 'Working';
  return (
    <td className="p-0">
      <button
        type="button"
        disabled={!canEdit}
        onClick={onClick}
        aria-label={`${person.person.displayName}, ${formatDateLabel(day.date)}: ${hours(minutes)}. ${what}`}
        {...tip.bind(<TipBody title={person.person.displayName} rows={[{ color: person.color.light, value: hours(minutes), label: formatDateLabel(day.date) }]} note={what} />)}
        className={clsx(
          'relative block h-9 w-full overflow-hidden rounded-md bg-slate-800 outline-none focus-visible:ring-2 focus-visible:ring-white',
          canEdit && 'cursor-pointer hover:brightness-125',
          day.date < today && 'opacity-45',
        )}
      >
        {off && <span className="absolute inset-0 bg-[repeating-linear-gradient(135deg,#475569_0_3px,transparent_3px_8px)]" />}
        {share > 0 && <span className="absolute inset-x-0 bottom-0 rounded-md" style={{ height: `${share * 100}%`, background: person.color.dark }} />}
        {off && share === 0 && <TreePalm className="absolute inset-0 m-auto h-4 w-4 text-slate-100" />}
      </button>
    </td>
  );
}
