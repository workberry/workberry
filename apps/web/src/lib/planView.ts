/** Turns one `/plan` response into the numbers the dashboard, timeline and hierarchy show. */
import type { Plan, PlanIssue, PlanPerson, PlanSprint, TimeOffDay } from '@workberry/api-client';
import { calendarConfig, dayKind, personDayCapacityMinutes, type DayKind } from '@workberry/core/capacity';
import { finishedBefore, isDone, isWorkItem, personColor, plannedLoad, summarizeLoad, type LoadSummary, type PersonColor } from '@workberry/core/planning';
import { eachDate } from '@workberry/core/time';

export interface PlanDay {
  date: string;
  kind: DayKind;
  note: string | null;
  /** What the selected people can work that day together. */
  capacityMinutes: number;
}

export interface PersonPlan {
  person: PlanPerson;
  color: PersonColor;
  capacityByDay: Record<string, number>;
  offByDay: Record<string, TimeOffDay>;
  capacityMinutes: number;
  /** Up to and including today. */
  capacityToDateMinutes: number;
  /** Working days lost to their own time off; a half day counts as 0.5. */
  daysOff: number;
  items: PlanIssue[];
  /** Their open tickets that are not in this sprint. */
  outside: PlanIssue[];
  work: LoadSummary;
  loggedByDay: Record<string, number>;
  /** Logged inside the sprint on its tickets. */
  loggedMinutes: number;
}

export type SprintPhase = 'before' | 'during' | 'after';

export interface PlanView {
  plan: Plan;
  sprint: PlanSprint;
  phase: SprintPhase;
  days: PlanDay[];
  /** The whole core team; `people` is the part of it in view. */
  everyone: PersonPlan[];
  people: PersonPlan[];
  /** Tickets of the people in view in this sprint; epics and initiatives are not work items. */
  items: PlanIssue[];
  /** Their tickets that carry the sprint's name but were done before it started; not in `items`. */
  doneBefore: PlanIssue[];
  /** Planned minutes each ticket adds, without counting a story and its sub-tasks twice. */
  load: Map<string, number>;
  work: LoadSummary;
  capacityMinutes: number;
  capacityToDateMinutes: number;
  /** From today to the end of the sprint. */
  capacityLeftMinutes: number;
  loggedMinutes: number;
  /** What holidays and half days take off, for the people in view. */
  lostToHolidaysMinutes: number;
  lostToLeaveMinutes: number;
}

/** `1 point = 1 hour`, or nothing where points are not time. */
export function pointRate(minutesPerPoint: number): string | undefined {
  if (minutesPerPoint === 0) return undefined;
  const count = minutesPerPoint < 60 ? minutesPerPoint : Math.round((minutesPerPoint / 60) * 100) / 100;
  return `1 point = ${plural(count, minutesPerPoint < 60 ? 'minute' : 'hour')}`;
}

export function sprintDays(plan: Plan, sprint: PlanSprint): Array<{ date: string; kind: DayKind; note: string | null }> {
  if (!sprint.startDate || !sprint.endDate) return [];
  const config = calendarConfig(plan.calendar, plan.dailyTargetMinutes, plan.weekendDays);
  const notes = new Map(plan.calendar.map((d) => [d.date, d.note]));
  return eachDate(sprint.startDate, sprint.endDate).map((date) => ({ date, kind: dayKind(date, config), note: notes.get(date) ?? null }));
}

/** Capacity of one person on any dates in the plan's range, not only the selected sprint's. */
export function personCapacity(plan: Plan, person: PlanPerson, dates: readonly string[]) {
  const config = calendarConfig(plan.calendar, person.dailyTargetMinutes, plan.weekendDays);
  const day = { ...config, dailyTargetMinutes: 1 };
  const offByDay = Object.fromEntries(plan.timeOff.filter((d) => d.accountId === person.accountId).map((d) => [d.date, d]));
  let minutes = 0;
  let beforeLeave = 0;
  let beforeHolidays = 0;
  let daysOff = 0;
  const byDay: Record<string, number> = {};
  for (const date of dates) {
    const own = personDayCapacityMinutes(date, config, offByDay[date]?.kind);
    byDay[date] = own;
    minutes += own;
    beforeLeave += personDayCapacityMinutes(date, config);
    beforeHolidays += personDayCapacityMinutes(date, { dailyTargetMinutes: person.dailyTargetMinutes, weekendDays: plan.weekendDays });
    // In days rather than hours, so that it also holds for someone with no hours on the plan.
    daysOff += personDayCapacityMinutes(date, day) - personDayCapacityMinutes(date, day, offByDay[date]?.kind);
  }
  return {
    byDay,
    offByDay,
    minutes,
    lostToLeaveMinutes: beforeLeave - minutes,
    lostToHolidaysMinutes: beforeHolidays - beforeLeave,
    daysOff,
  };
}

const NO_WORK: LoadSummary = { tickets: 0, doneTickets: 0, plannedMinutes: 0, donePlannedMinutes: 0, loggedMinutes: 0 };

/** `who`: one person's account id, or undefined for the whole core team. */
export function buildPlanView(plan: Plan, who?: string): PlanView | null {
  const { sprint, today } = plan;
  if (!sprint?.startDate || !sprint.endDate) return null;
  const calendarDays = sprintDays(plan, sprint);
  const dates = calendarDays.map((d) => d.date);

  const start = sprint.startDate;
  const named = plan.issues.filter((i) => i.sprintIds.includes(sprint.id) && isWorkItem(i));
  const sprintItems = named.filter((i) => !finishedBefore(i, start));
  // Over all of them, so a story still leaves out what its already finished sub-tasks covered.
  const load = plannedLoad(named);
  let lostToHolidaysMinutes = 0;
  let lostToLeaveMinutes = 0;

  const chosen = who ? plan.people.filter((p) => p.accountId === who) : plan.people;
  const chosenIds = new Set((chosen.length ? chosen : plan.people).map((p) => p.accountId));

  const everyone = plan.people.map((person): PersonPlan => {
    const capacity = personCapacity(plan, person, dates);
    if (chosenIds.has(person.accountId)) {
      lostToHolidaysMinutes += capacity.lostToHolidaysMinutes;
      lostToLeaveMinutes += capacity.lostToLeaveMinutes;
    }
    const items = sprintItems.filter((i) => i.assigneeAccountId === person.accountId);
    const loggedByDay: Record<string, number> = {};
    for (const entry of plan.logged) if (entry.accountId === person.accountId) loggedByDay[entry.date] = (loggedByDay[entry.date] ?? 0) + entry.minutes;
    return {
      person,
      color: personColor(person.color),
      capacityByDay: capacity.byDay,
      offByDay: capacity.offByDay,
      capacityMinutes: capacity.minutes,
      capacityToDateMinutes: sum(dates.filter((d) => d <= today).map((d) => capacity.byDay[d] ?? 0)),
      daysOff: capacity.daysOff,
      items,
      outside: plan.issues.filter((i) => i.assigneeAccountId === person.accountId && isWorkItem(i) && !isDone(i) && !i.sprintIds.includes(sprint.id)),
      work: items.length ? summarizeLoad(items, load) : NO_WORK,
      loggedByDay,
      loggedMinutes: sum(Object.values(loggedByDay)),
    };
  });
  const people = everyone.filter((p) => chosenIds.has(p.person.accountId));
  const items = sprintItems.filter((i) => i.assigneeAccountId !== null && chosenIds.has(i.assigneeAccountId));
  const days = calendarDays.map((day) => ({ ...day, capacityMinutes: sum(people.map((p) => p.capacityByDay[day.date] ?? 0)) }));

  return {
    plan,
    sprint,
    phase: today < sprint.startDate ? 'before' : today > sprint.endDate ? 'after' : 'during',
    days,
    everyone,
    people,
    items,
    doneBefore: named.filter((i) => finishedBefore(i, start) && i.assigneeAccountId !== null && chosenIds.has(i.assigneeAccountId)),
    load,
    work: summarizeLoad(items, load),
    capacityMinutes: sum(people.map((p) => p.capacityMinutes)),
    capacityToDateMinutes: sum(people.map((p) => p.capacityToDateMinutes)),
    capacityLeftMinutes: sum(days.filter((d) => d.date >= today).map((d) => d.capacityMinutes)),
    loggedMinutes: sum(people.map((p) => p.loggedMinutes)),
    lostToHolidaysMinutes,
    lostToLeaveMinutes,
  };
}

export function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

export function initials(name: string): string {
  const words = name.trim().split(/\s+/);
  return ((words[0]?.[0] ?? '') + (words.length > 1 ? (words.at(-1)?.[0] ?? '') : '')).toUpperCase();
}

/** `90` → `1.5h`; `0` → `0h`. */
export function hours(minutes: number): string {
  const value = Math.round((minutes / 60) * 10) / 10;
  return `${value.toLocaleString('en-US')}h`;
}

/** `1.5` → `1.5 days`, `1` → `1 day`. */
export function dayCount(days: number): string {
  const value = Math.round(days * 10) / 10;
  return `${value} day${value === 1 ? '' : 's'}`;
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`;
}

/** The groups people talk about, in reading order; anything else keeps its Jira name. */
const TYPE_ORDER = ['Story', 'Task', 'Bug', 'Sub-task'];

export function typeGroups(items: readonly PlanIssue[]): Array<{ type: string; items: PlanIssue[] }> {
  const groups = new Map<string, PlanIssue[]>();
  for (const item of items) {
    const type = item.type ?? 'Other';
    groups.set(type, [...(groups.get(type) ?? []), item]);
  }
  const rank = (type: string) => (TYPE_ORDER.includes(type) ? TYPE_ORDER.indexOf(type) : TYPE_ORDER.length);
  return [...groups].map(([type, list]) => ({ type, items: list })).sort((a, b) => rank(a.type) - rank(b.type) || a.type.localeCompare(b.type));
}

export function typePlural(type: string): string {
  if (type === 'Story') return 'Stories';
  return type.endsWith('s') ? type : `${type}s`;
}
