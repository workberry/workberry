import { eachDate, localDate } from '../time/zone';
import { dayCapacityMinutes, dayKind, personDayCapacityMinutes, type CapacityConfig, type DayKind, type TimeOffKind } from './calendar';

export interface GridWorklog {
  authorAccountId: string;
  authorDisplayName: string;
  /** Atlassian instant with offset. */
  started: string;
  timeSpentSeconds: number;
}

export interface SprintWindow {
  /** Atlassian instants (UTC or offset form). */
  startDate: string;
  endDate: string;
}

export interface GridPerson {
  accountId: string;
  displayName: string;
  /** Their own daily target; the team's when absent. */
  dailyTargetMinutes?: number | null;
  /** Planned time off by date. */
  timeOff?: Readonly<Record<string, TimeOffKind>>;
}

export interface GridDay {
  date: string;
  kind: DayKind;
  capacityMinutes: number;
}

export interface GridRow {
  accountId: string;
  displayName: string;
  minutesByDay: Record<string, number>;
  /** What this person is expected to log each day, after holidays and their own time off. */
  capacityByDay: Record<string, number>;
  timeOff: Record<string, TimeOffKind>;
  loggedMinutes: number;
  expectedMinutes: number;
  /** `expected - logged`; negative when a person logged more than expected. */
  missingMinutes: number;
  /** Minutes logged on these tickets but dated outside the sprint window. */
  outsideWindowMinutes: number;
}

export interface SprintGrid {
  timeZone: string;
  days: GridDay[];
  rows: GridRow[];
  totals: {
    expectedMinutes: number;
    loggedMinutes: number;
    missingMinutes: number;
    outsideWindowMinutes: number;
  };
}

export interface BuildSprintGridOptions {
  window: SprintWindow;
  timeZone: string;
  worklogs: readonly GridWorklog[];
  capacity: CapacityConfig;
  /** Rows to show even with no worklogs (team members). Authors found in worklogs are added. */
  people?: readonly GridPerson[];
}

/**
 * The sprint window is taken as whole calendar days in the team zone, from the start date's
 * local date to the end date's local date inclusive. A sprint that ends at 03:30 local time still
 * counts that final day (as a half-day, if the calendar says so).
 */
export function buildSprintGrid(options: BuildSprintGridOptions): SprintGrid {
  const { timeZone, capacity } = options;
  const firstDay = localDate(options.window.startDate, timeZone);
  const lastDay = localDate(options.window.endDate, timeZone);
  const days: GridDay[] = eachDate(firstDay, lastDay).map((date) => ({
    date,
    kind: dayKind(date, capacity),
    capacityMinutes: dayCapacityMinutes(date, capacity),
  }));
  const dayIndex = new Set(days.map((day) => day.date));

  const rows = new Map<string, GridRow>();
  const rowFor = (person: GridPerson): GridRow => {
    let row = rows.get(person.accountId);
    if (!row) {
      const config = { ...capacity, dailyTargetMinutes: person.dailyTargetMinutes ?? capacity.dailyTargetMinutes };
      const capacityByDay = Object.fromEntries(
        days.map((day) => [day.date, personDayCapacityMinutes(day.date, config, person.timeOff?.[day.date])]),
      );
      const expectedMinutes = Object.values(capacityByDay).reduce((sum, minutes) => sum + minutes, 0);
      row = {
        accountId: person.accountId,
        displayName: person.displayName,
        minutesByDay: {},
        capacityByDay,
        timeOff: Object.fromEntries(Object.entries(person.timeOff ?? {}).filter(([date]) => dayIndex.has(date))),
        loggedMinutes: 0,
        expectedMinutes,
        missingMinutes: expectedMinutes,
        outsideWindowMinutes: 0,
      };
      rows.set(person.accountId, row);
    }
    return row;
  };

  for (const person of options.people ?? []) rowFor(person);

  for (const worklog of options.worklogs) {
    const row = rowFor({
      accountId: worklog.authorAccountId,
      displayName: worklog.authorDisplayName,
    });
    const minutes = worklog.timeSpentSeconds / 60;
    const date = localDate(worklog.started, timeZone);
    if (!dayIndex.has(date)) {
      row.outsideWindowMinutes += minutes;
      continue;
    }
    row.minutesByDay[date] = (row.minutesByDay[date] ?? 0) + minutes;
    row.loggedMinutes += minutes;
    row.missingMinutes = row.expectedMinutes - row.loggedMinutes;
  }

  const sortedRows = [...rows.values()].sort((a, b) => a.displayName.localeCompare(b.displayName));
  const totals = sortedRows.reduce(
    (acc, row) => ({
      expectedMinutes: acc.expectedMinutes + row.expectedMinutes,
      loggedMinutes: acc.loggedMinutes + row.loggedMinutes,
      // One person's extra hours do not fill another's gap.
      missingMinutes: acc.missingMinutes + Math.max(0, row.missingMinutes),
      outsideWindowMinutes: acc.outsideWindowMinutes + row.outsideWindowMinutes,
    }),
    { expectedMinutes: 0, loggedMinutes: 0, missingMinutes: 0, outsideWindowMinutes: 0 },
  );

  return { timeZone, days, rows: sortedRows, totals };
}
