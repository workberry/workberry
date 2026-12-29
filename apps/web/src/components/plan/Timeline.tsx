import type { Plan, PlanIssue } from '@workberry/api-client';
import { CHECKS, NEUTRAL_COLOR, checksFor, finishedBefore, isDone, isOverdue, isWaitingToClose, isWorkItem, personColor, planBar, plannedLoad, plannedMinutes, type PersonColor, type PlanBar, type SprintDates } from '@workberry/core/planning';
import { addDays, eachDate, firstWeekday, formatDateLabel, isWeekend, startOfWeek, weekday, weekdayName } from '@workberry/core/time';
import clsx from 'clsx';
import { Check, ChevronDown, ChevronRight, CircleAlert } from 'lucide-react';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useMediaQuery, useWidth } from '../../lib/hooks';
import { periodOf, type Period } from '../../lib/period';
import { hours, plural, sum, type PlanView } from '../../lib/planView';
import { TipBody, useTip } from '../../lib/tip';
import { PersonBadge } from './PersonBadge';

/** The narrowest a day gets. */
const ZOOMS = { sprint: 34, weeks: 22, all: 12 };
type Zoom = keyof typeof ZOOMS;

interface Row {
  issue: PlanIssue;
  bar: PlanBar;
  color: PersonColor;
  overdue: boolean;
  /** Late, but only closing it in Jira is left. */
  waiting: boolean;
}

interface Group {
  id: string;
  title: string;
  subtitle: string;
  color: PersonColor | null;
  issue: PlanIssue | null;
  rows: Row[];
  leave: Array<{ date: string; kind: 'leave' | 'half'; reason: string | null }>;
}

/** Every ticket as a bar over the calendar, by person or by epic. Dashed ends are the sprint's dates, not the ticket's own. */
export function Timeline({ plan, view, who, onIssue }: { plan: Plan; view: PlanView; who: string | undefined; onIssue: (issue: PlanIssue) => void }) {
  const tip = useTip();
  const [zoom, setZoom] = useState<Zoom>('sprint');
  const [by, setBy] = useState<'person' | 'epic'>('person');
  const [hideDone, setHideDone] = useState(false);
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const [measure, width] = useWidth<HTMLDivElement>();
  const scroller = useRef<HTMLDivElement>(null);
  const wide = useMediaQuery('(min-width: 768px)');
  const label = wide ? 300 : 148;
  const { sprint } = view;
  const period = periodOf(plan);
  const firstDay = firstWeekday(plan.weekendDays);

  const days = useMemo(() => {
    const start = startOfWeek(sprint.startDate!, firstDay);
    if (zoom === 'sprint') return eachDate(start, addDays(startOfWeek(sprint.endDate!, firstDay), 6));
    if (zoom === 'weeks') return eachDate(start, addDays(start, 41));
    const last = plan.sprints.reduce((max, s) => (s.endDate && s.endDate > max ? s.endDate : max), sprint.endDate!);
    return eachDate(start, addDays(startOfWeek(last, firstDay), 6));
  }, [zoom, sprint, plan.sprints, firstDay]);
  const first = days[0]!;
  const last = days.at(-1)!;
  const dayWidth = Math.max(ZOOMS[zoom], (width - label) / days.length);
  const x = (date: string) => Math.round((Date.parse(date) - Date.parse(first)) / 86_400_000) * dayWidth;

  const { groups, undated } = useMemo(() => {
    const sprints = new Map<number, SprintDates>(plan.sprints.map((s) => [s.id, s]));
    const byKey = new Map(plan.issues.map((i) => [i.key, i]));
    const people = new Map(plan.people.map((p) => [p.accountId, p]));
    const shown = plan.issues.filter(
      (i) =>
        isWorkItem(i) &&
        (who ? i.assigneeAccountId === who : i.assigneeAccountId !== null && people.has(i.assigneeAccountId)) &&
        ((i.sprintIds.includes(sprint.id) && !finishedBefore(i, sprint.startDate!)) || (zoom !== 'sprint' && !isDone(i))) &&
        !(hideDone && isDone(i)),
    );
    let missing = 0;
    const rows: Row[] = [];
    for (const issue of shown) {
      const bar = planBar(issue, sprints);
      if (!bar) {
        missing += 1;
        continue;
      }
      const overdue = isOverdue(issue, plan.today);
      const waiting = isWaitingToClose(issue, plan.today);
      // The sprint's own tickets always get a row, with a note when their dates are outside the calendar.
      if (!issue.sprintIds.includes(sprint.id) && (bar.start > last || (overdue || waiting ? plan.today : bar.end) < first)) continue;
      rows.push({ issue, bar, color: personColor(people.get(issue.assigneeAccountId!)?.color), overdue, waiting });
    }
    rows.sort((a, b) => a.bar.start.localeCompare(b.bar.start) || a.bar.end.localeCompare(b.bar.end) || a.issue.key.localeCompare(b.issue.key, 'en', { numeric: true }));

    const epicOf = (issue: PlanIssue): PlanIssue | null => {
      let at: PlanIssue | undefined = issue;
      for (let i = 0; at && i < 5; i++) {
        if (at.hierarchyLevel >= 1) return at;
        at = at.parentKey ? byKey.get(at.parentKey) : undefined;
      }
      return null;
    };
    // The same sums as the dashboard: a story and its sub-tasks are not counted twice.
    const load = zoom === 'sprint' && !hideDone ? view.load : plannedLoad(rows.map((r) => r.issue));
    const planned = (list: Row[]) => hours(sum(list.map((r) => load.get(r.issue.key) ?? 0)));
    const result: Group[] = [];
    if (by === 'person') {
      for (const person of plan.people) {
        if (who && person.accountId !== who) continue;
        const mine = rows.filter((r) => r.issue.assigneeAccountId === person.accountId);
        result.push({
          id: person.accountId,
          title: person.displayName,
          subtitle: `${plural(mine.length, 'ticket')} · ${planned(mine)}${zoom === 'sprint' ? ` of ${hours(view.everyone.find((p) => p.person.accountId === person.accountId)?.capacityMinutes ?? 0)}` : ' planned'}`,
          color: personColor(person.color),
          issue: null,
          rows: mine,
          leave: plan.timeOff.filter((d) => d.accountId === person.accountId && d.date >= first && d.date <= last),
        });
      }
    } else {
      const map = new Map<string, Group>();
      for (const row of rows) {
        const epic = epicOf(row.issue);
        const id = epic?.key ?? 'none';
        const group = map.get(id) ?? { id, title: epic ? epic.summary : 'No epic', subtitle: '', color: null, issue: epic, rows: [], leave: [] };
        group.rows.push(row);
        map.set(id, group);
      }
      for (const group of map.values()) {
        const done = group.rows.filter((r) => isDone(r.issue)).length;
        group.subtitle = `${group.issue ? `${group.issue.key} · ` : ''}${done} of ${group.rows.length} done · ${planned(group.rows)}`;
        result.push(group);
      }
      result.sort((a, b) => Number(a.id === 'none') - Number(b.id === 'none') || b.rows.length - a.rows.length);
    }
    return { groups: result, undated: missing };
  }, [plan, view, who, sprint.id, zoom, hideDone, by, first, last]);

  // Start with today in sight when the calendar is wider than the page.
  const todayX = plan.today >= first && plan.today <= last ? x(plan.today) : null;
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollLeft = todayX === null ? 0 : Math.max(0, todayX - (width - label) / 3);
    // Only when the calendar itself changes, not while someone scrolls it.
  }, [zoom, sprint.id, width > 0]);

  const holidays = new Map(plan.calendar.map((d) => [d.date, d]));
  const count = sum(groups.map((g) => g.rows.length));

  return (
    <section className="card overflow-hidden" aria-label="Timeline">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-slate-200 px-4 py-2.5">
        <Segmented label="Show" options={[{ id: 'sprint', label: period === 'sprint' ? 'Sprint' : 'Week' }, { id: 'weeks', label: '6 weeks' }, { id: 'all', label: `All ${period}s` }]} value={zoom} onChange={setZoom} />
        <Segmented
          label="Group by"
          options={[
            { id: 'person', label: 'By person' },
            { id: 'epic', label: 'By epic' },
          ]}
          value={by}
          onChange={setBy}
        />
        <label className="flex items-center gap-1.5 text-xs text-slate-600">
          <input type="checkbox" checked={hideDone} onChange={(e) => setHideDone(e.target.checked)} />
          Hide done
        </label>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 lg:ml-auto">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-6 rounded bg-slate-500" /> Own dates
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-6 rounded border border-dashed border-slate-500 bg-slate-100" /> Dates from the {period}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-4 bg-[repeating-linear-gradient(135deg,#94a3b8_0_2px,transparent_2px_6px)]" /> Leave
          </span>
          <span className="inline-flex items-center gap-1 text-rose-700">
            <CircleAlert className="h-3.5 w-3.5" /> Overdue
          </span>
        </div>
      </div>

      <div ref={measure}>
        {width > 0 && (
          <div ref={scroller} className="max-h-[72vh] overflow-auto">
            <div className="relative" style={{ width: label + days.length * dayWidth }}>
              {/* The calendar behind the bars. */}
              <div className="pointer-events-none absolute inset-y-0" style={{ left: label, right: 0 }} aria-hidden>
                {days.map((date) => {
                  const off = isWeekend(date, plan.weekendDays) || holidays.get(date)?.kind === 'holiday';
                  const opens = weekday(date) === firstDay;
                  return off || opens ? <span key={date} className={clsx('absolute inset-y-0', off && 'bg-slate-100/80', opens && 'border-l border-slate-200')} style={{ left: x(date), width: dayWidth }} /> : null;
                })}
                {todayX !== null && <span className="absolute inset-y-0 z-10 w-0.5 bg-indigo-600" style={{ left: todayX + dayWidth / 2 - 1 }} />}
              </div>

              <div className="sticky top-0 z-20 border-b border-slate-200 bg-white text-xs">
                <div className="flex h-6">
                  <span className="sticky left-0 z-10 flex shrink-0 items-center border-r border-slate-200 bg-white px-3 text-slate-500" style={{ width: label }}>
                    {plural(count, 'ticket')}
                  </span>
                  <span className="relative flex-1">
                    {plan.sprints.map((s) => {
                      if (!s.startDate || !s.endDate || s.endDate < first || s.startDate > last) return null;
                      const from = s.startDate < first ? first : s.startDate;
                      const to = s.endDate > last ? last : s.endDate;
                      return (
                        <span
                          key={s.id}
                          title={`${s.name}: ${formatDateLabel(s.startDate)} – ${formatDateLabel(s.endDate)}${s.datesFrom === 'jira' ? '' : ' (not in Jira yet)'}`}
                          className={clsx('absolute inset-y-0.5 truncate rounded px-2 leading-5', s.id === sprint.id ? 'bg-slate-900 font-medium text-white' : 'bg-slate-200 text-slate-700')}
                          style={{ left: x(from) + 1, width: x(to) + dayWidth - x(from) - 2 }}
                        >
                          <span className="sticky left-0">{s.name}</span>
                        </span>
                      );
                    })}
                  </span>
                </div>
                <div className="flex h-9">
                  <span className="sticky left-0 z-10 shrink-0 border-r border-slate-200 bg-white" style={{ width: label }} />
                  <span className="relative flex-1">
                    {dayWidth >= 20
                      ? days.map((date) => (
                          <span key={date} className={clsx('absolute inset-y-0 flex flex-col items-center justify-center leading-tight', isWeekend(date, plan.weekendDays) ? 'text-slate-400' : 'text-slate-600')} style={{ left: x(date), width: dayWidth }} title={holidays.get(date)?.note ?? undefined}>
                            <span className="text-[10px]">{dayWidth >= 30 ? weekdayName(date) : weekdayName(date).slice(0, 1)}</span>
                            <span className={clsx('flex h-5 min-w-5 items-center justify-center rounded-full tabular-nums', date === plan.today && 'bg-indigo-600 font-semibold text-white', holidays.has(date) && date !== plan.today && 'bg-amber-100 text-amber-900')}>{Number(date.slice(8))}</span>
                          </span>
                        ))
                      : days
                          .filter((d) => weekday(d) === firstDay)
                          .map((date) => (
                            <span key={date} className="absolute inset-y-0 flex items-center pl-1.5 whitespace-nowrap text-slate-600" style={{ left: x(date) }}>
                              {formatDateLabel(date).replace(/^\w+,? /, '')}
                            </span>
                          ))}
                  </span>
                </div>
              </div>

              {groups.map((group) => {
                const folded = closed[group.id] ?? false;
                return (
                  <div key={group.id} className="relative border-b border-slate-200 last:border-0">
                    {/* Leave runs through all of a person's rows, so a bar across it stands out. */}
                    {group.leave.map((d) => (
                      <span
                        key={d.date}
                        className="absolute inset-y-0 bg-[repeating-linear-gradient(135deg,#cbd5e1_0_2px,transparent_2px_7px)]"
                        style={{ left: label + x(d.date), width: d.kind === 'half' ? dayWidth / 2 : dayWidth }}
                        {...tip.bind(<TipBody title={`${group.title}: ${d.kind === 'half' ? 'half day off' : 'off'}`} note={`${formatDateLabel(d.date)}${d.reason ? ` · ${d.reason}` : ''}`} />)}
                      />
                    ))}
                    <div className="flex h-11">
                      <button
                        type="button"
                        aria-expanded={!folded}
                        onClick={() => setClosed((c) => ({ ...c, [group.id]: !folded }))}
                        className="sticky left-0 z-10 flex shrink-0 items-center gap-2 border-r border-slate-200 bg-slate-50 px-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40 focus-visible:ring-inset"
                        style={{ width: label }}
                      >
                        {folded ? <ChevronRight className="h-4 w-4 shrink-0 text-slate-500" /> : <ChevronDown className="h-4 w-4 shrink-0 text-slate-500" />}
                        {group.color ? (
                          <PersonBadge name={group.title} color={group.color} size={wide ? 'md' : 'sm'} />
                        ) : (
                          group.issue?.typeIconUrl && <img src={group.issue.typeIconUrl} alt={group.issue.type ?? ''} className="h-4 w-4" />
                        )}
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-semibold text-slate-900" title={group.title}>
                            {group.title}
                          </span>
                          <span className="block truncate text-[11px] text-slate-500">{group.subtitle}</span>
                        </span>
                      </button>
                      <span className="relative flex-1">{group.rows.length > 0 && <Span group={group} x={x} dayWidth={dayWidth} first={first} last={last} />}</span>
                    </div>
                    {!folded &&
                      group.rows.map((row) => <TicketRow period={period} key={row.issue.key} row={row} label={label} x={x} dayWidth={dayWidth} first={first} last={last} today={plan.today} showPerson={by === 'epic'} onOpen={() => onIssue(row.issue)} />)}
                    {!folded && group.rows.length === 0 && (
                      <div className="flex h-9 items-center">
                        <span className="sticky left-0 bg-white px-9 text-xs text-slate-500">Nothing planned in these dates.</span>
                      </div>
                    )}
                  </div>
                );
              })}
              {groups.length === 0 && <p className="sticky left-0 p-8 text-center text-sm text-slate-500">No tickets in these dates.</p>}
            </div>
          </div>
        )}
      </div>
      {undated > 0 && <p className="border-t border-slate-200 px-4 py-2 text-xs text-slate-500">{plural(undated, 'open ticket')} not shown: no dates{period === 'sprint' && ' and no sprint'}. The work tree lists them.</p>}
    </section>
  );
}

/** From the first ticket's start to the last one's end, filled as far as the group is done. */
function Span({ group, x, dayWidth, first, last }: { group: Group; x: (date: string) => number; dayWidth: number; first: string; last: string }) {
  const inside = group.rows.filter((r) => r.bar.end >= first && r.bar.start <= last);
  if (inside.length === 0) return null;
  const start = inside.reduce((min, r) => (r.bar.start < min ? r.bar.start : min), last);
  const end = inside.reduce((max, r) => (r.bar.end > max ? r.bar.end : max), first);
  const left = x(start < first ? first : start);
  const right = x(end > last ? last : end) + dayWidth;
  const done = group.rows.filter((r) => isDone(r.issue)).length / group.rows.length;
  return (
    <span className="absolute top-1/2 h-1.5 -translate-y-1/2 overflow-hidden rounded-full bg-slate-300" style={{ left: left + 3, width: Math.max(4, right - left - 6) }}>
      <span className="block h-full rounded-full bg-slate-700" style={{ width: `${done * 100}%` }} />
    </span>
  );
}

function TicketRow({ row, label, x, dayWidth, first, last, today, period, showPerson, onOpen }: { row: Row; label: number; x: (date: string) => number; dayWidth: number; first: string; last: string; today: string; period: Period; showPerson: boolean; onOpen: () => void }) {
  const tip = useTip();
  const { issue, bar, overdue, waiting } = row;
  const color = row.color.id === 'none' ? NEUTRAL_COLOR : row.color;
  const done = isDone(issue);
  const visible = bar.end >= first && bar.start <= last;
  const left = x(bar.start < first ? first : bar.start) + 2;
  const right = x(bar.end > last ? last : bar.end) + dayWidth - 2;
  const planned = plannedMinutes(issue);
  const assumed = bar.startAssumed && bar.endAssumed;
  const checks = checksFor(issue, today);
  const dates = `${bar.startAssumed ? `${period} start` : formatDateLabel(bar.start)} – ${bar.endAssumed ? `${period} end` : formatDateLabel(bar.end)}`;
  const body = (
    <TipBody
      title={`${issue.key} ${issue.summary}`}
      rows={[
        { color: color.light, value: dates, label: '' },
        { value: planned === null ? 'Not estimated' : hours(planned), label: planned === null ? '' : 'planned' },
        { value: hours(issue.loggedMinutes), label: 'logged' },
      ]}
      note={[issue.assigneeDisplayName ?? 'Unassigned', issue.status, ...checks.map((c) => CHECKS.find((i) => i.id === c)!.label)].filter(Boolean).join(' · ')}
    />
  );
  return (
    <div className="group flex h-8 hover:bg-indigo-50/40">
      <button
        type="button"
        onClick={onOpen}
        title={issue.summary}
        className="sticky left-0 z-10 flex shrink-0 items-center gap-1.5 border-r border-slate-200 bg-white pr-2 pl-3 text-left text-xs outline-none group-hover:bg-indigo-50 focus-visible:bg-indigo-100 md:pl-8"
        style={{ width: label }}
      >
        {showPerson ? <PersonBadge name={issue.assigneeDisplayName ?? 'Unassigned'} color={color} size="sm" /> : issue.typeIconUrl && <img src={issue.typeIconUrl} alt={issue.type ?? ''} className="h-3.5 w-3.5 shrink-0" />}
        <span className={clsx('shrink-0 font-medium', done ? 'text-slate-500' : 'text-slate-900')}>{issue.key}</span>
        <span className="hidden truncate text-slate-500 md:block">{issue.summary}</span>
      </button>
      <span className="relative flex-1">
        {visible && (
          <button
            type="button"
            tabIndex={-1}
            aria-hidden
            onClick={onOpen}
            {...tip.bind(body)}
            className={clsx('absolute inset-y-1.5 flex cursor-pointer items-center gap-1 overflow-hidden rounded px-1.5 text-[11px] leading-none font-medium whitespace-nowrap hover:brightness-95', assumed && 'border border-dashed', done && 'opacity-50')}
            style={{
              left,
              width: Math.max(8, right - left),
              ...(assumed ? { background: `${color.light}26`, borderColor: color.light, color: '#0f172a' } : { background: color.light, color: color.ink }),
              // One known date: only the assumed end fades out.
              ...(!assumed && (bar.startAssumed || bar.endAssumed) ? { background: `linear-gradient(${bar.startAssumed ? '270deg' : '90deg'}, ${color.light} 55%, ${color.light}40)`, ...(bar.startAssumed ? { justifyContent: 'flex-end' } : {}) } : {}),
            }}
          >
            {done && <Check className="h-3 w-3 shrink-0" />}
            {right - left > 44 && planned !== null && hours(planned)}
          </button>
        )}
        {!visible && (
          <span className={clsx('pointer-events-none absolute inset-y-0 flex items-center gap-1 text-[11px] whitespace-nowrap', bar.end < first ? 'left-2' : 'right-2', overdue ? 'font-medium text-rose-700' : 'text-slate-500')}>
            {overdue && <CircleAlert className="h-3.5 w-3.5" />}
            {bar.end < first ? (overdue ? `Overdue since ${formatDateLabel(bar.end)}` : waiting ? `Waiting to close, was due ${formatDateLabel(bar.end)}` : `Was planned until ${formatDateLabel(bar.end)}`) : `Starts ${formatDateLabel(bar.start)}`}
            {planned !== null && ` · ${hours(planned)}`}
          </span>
        )}
        {visible && overdue && today >= first && (
          <span className="pointer-events-none absolute top-1/2 flex -translate-y-1/2 items-center text-rose-700" style={{ left: right, width: Math.max(0, x(today > last ? last : today) + dayWidth / 2 - right) }}>
            <span className="flex-1 border-t-2 border-dashed border-rose-600" />
            <CircleAlert className="h-3.5 w-3.5 shrink-0 rounded-full bg-white" />
          </span>
        )}
      </span>
    </div>
  );
}

export function Segmented<T extends string>({ label, options, value, onChange }: { label: string; options: ReadonlyArray<{ id: T; label: string }>; value: T; onChange: (id: T) => void }) {
  return (
    <div className="flex rounded-md border border-slate-200 p-0.5 text-xs" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} type="button" aria-pressed={value === o.id} onClick={() => onChange(o.id)} className={clsx('rounded px-2.5 py-1 whitespace-nowrap', value === o.id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100')}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
