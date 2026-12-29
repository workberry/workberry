import { WEEKEND_DAYS, addDays, firstWeekday, isWeekend, startOfWeek } from '../time/zone';

/** `jira`: set there. `planned`: set by a lead in Workberry. `suggested`: worked out from the cadence. */
export type SprintDatesFrom = 'jira' | 'planned' | 'suggested';

export interface SprintDateInput {
  id: number;
  state: string;
  /** Team-zone dates from Jira. */
  startDate: string | null;
  endDate: string | null;
  plannedStart: string | null;
  plannedEnd: string | null;
}

export interface SprintDates {
  startDate: string | null;
  endDate: string | null;
  datesFrom: SprintDatesFrom | null;
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** Whole weeks between the starts of recent sprints: the median, so one odd sprint does not count. */
export function sprintCadenceWeeks(starts: readonly string[]): number {
  const sorted = [...starts].sort().slice(-6);
  const gaps = sorted
    .slice(1)
    .map((start, i) => daysBetween(sorted[i]!, start))
    .filter((days) => days > 0)
    .sort((a, b) => a - b);
  if (gaps.length === 0) return 2;
  return Math.max(1, Math.round(gaps[Math.floor((gaps.length - 1) / 2)]! / 7));
}

/**
 * Dates for every sprint. Boards often hold upcoming sprints with no dates; each of those follows
 * the sprint before it for as many weeks as recent sprints took, from the first working day of a
 * week to the last: Monday to Friday, unless the team works other days.
 */
export function resolveSprintDates(sprints: readonly SprintDateInput[], today: string, weekendDays: readonly number[] = WEEKEND_DAYS): Map<number, SprintDates> {
  const out = new Map<number, SprintDates>();
  const dated: Array<{ startDate: string; endDate: string }> = [];
  const undated: SprintDateInput[] = [];
  for (const sprint of sprints) {
    if (sprint.startDate && sprint.endDate) {
      out.set(sprint.id, { startDate: sprint.startDate, endDate: sprint.endDate, datesFrom: 'jira' });
      dated.push({ startDate: sprint.startDate, endDate: sprint.endDate });
    } else if (sprint.plannedStart && sprint.plannedEnd) {
      out.set(sprint.id, { startDate: sprint.plannedStart, endDate: sprint.plannedEnd, datesFrom: 'planned' });
      dated.push({ startDate: sprint.plannedStart, endDate: sprint.plannedEnd });
    } else {
      undated.push(sprint);
    }
  }

  const weeks = sprintCadenceWeeks(dated.map((d) => d.startDate));
  const first = firstWeekday(weekendDays);
  const endOf = (start: string) => {
    let end = addDays(start, weeks * 7 - 1);
    while (end > start && isWeekend(end, weekendDays)) end = addDays(end, -1);
    return end;
  };
  let lastEnd = dated.reduce<string | null>((max, d) => (max === null || d.endDate > max ? d.endDate : max), null);
  for (const sprint of undated.sort((a, b) => a.id - b.id)) {
    // Only upcoming sprints can be guessed; an old one without dates stays without.
    if (sprint.state !== 'future') {
      out.set(sprint.id, { startDate: null, endDate: null, datesFrom: null });
      continue;
    }
    // The week after the last sprint ends, but never a sprint that would already be over.
    let start = addDays(startOfWeek(lastEnd ?? addDays(today, -7), first), 7);
    while (endOf(start) < today) start = addDays(start, 7);
    const end = endOf(start);
    out.set(sprint.id, { startDate: start, endDate: end, datesFrom: 'suggested' });
    lastEnd = end;
  }
  return out;
}

export interface PlanBar {
  start: string;
  end: string;
  /** True when Jira has no such date and the sprint's is shown instead. */
  startAssumed: boolean;
  endAssumed: boolean;
}

/** Where a ticket sits on the timeline, or null when nothing says when it is planned. */
export function planBar(
  item: { sprintIds: readonly number[]; startDate: string | null; dueDate: string | null; doneOn: string | null },
  sprints: ReadonlyMap<number, SprintDates>,
): PlanBar | null {
  const own = item.sprintIds
    .map((id) => sprints.get(id))
    .filter((s): s is { startDate: string; endDate: string; datesFrom: SprintDatesFrom | null } => Boolean(s?.startDate && s.endDate))
    .sort((a, b) => (a.startDate < b.startDate ? -1 : 1));
  const first = own[0];
  const last = own.at(-1);
  const start = item.startDate ?? first?.startDate ?? null;
  const end = item.dueDate ?? last?.endDate ?? null;
  if (!start && !end) return item.doneOn ? { start: item.doneOn, end: item.doneOn, startAssumed: true, endAssumed: true } : null;
  const from = start ?? end!;
  const to = end ?? start!;
  // A due date before the assumed start (or the reverse) means the known date is the one to trust.
  if (from > to) {
    const known = item.startDate && !item.dueDate ? from : to;
    return { start: known, end: known, startAssumed: !item.startDate, endAssumed: !item.dueDate };
  }
  return { start: from, end: to, startAssumed: !item.startDate, endAssumed: !item.dueDate };
}
