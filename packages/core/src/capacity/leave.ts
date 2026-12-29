/** Leave is stored one row per day; people think of it as one stretch away. */
import { addDays, eachDate, isWeekend } from '../time/zone';
import { dayCapacityMinutes, dayKind, personDayCapacityMinutes, type CapacityConfig, type TimeOffKind } from './calendar';

export interface LeaveDay {
  date: string;
  kind: TimeOffKind;
  reason: string | null;
}

export interface Leave {
  from: string;
  to: string;
  kind: TimeOffKind;
  reason: string | null;
  /** Days stored for it; a half day counts as 0.5. */
  days: number;
}

/** Joins one person's days: same kind and note, with only weekends between them. */
export function joinLeave(days: readonly LeaveDay[], weekendDays: readonly number[]): Leave[] {
  const out: Leave[] = [];
  for (const day of [...days].sort((a, b) => (a.date < b.date ? -1 : 1))) {
    const share = day.kind === 'half' ? 0.5 : 1;
    const last = out.at(-1);
    if (last && last.kind === day.kind && last.reason === day.reason && onlyWeekendBetween(last.to, day.date, weekendDays)) {
      last.to = day.date;
      last.days += share;
    } else {
      out.push({ from: day.date, to: day.date, kind: day.kind, reason: day.reason, days: share });
    }
  }
  return out;
}

function onlyWeekendBetween(before: string, after: string, weekendDays: readonly number[]): boolean {
  return eachDate(addDays(before, 1), addDays(after, -1)).every((date) => isWeekend(date, weekendDays));
}

/** The whole leave a day belongs to, among one person's days. */
export function leaveOn(days: readonly LeaveDay[], date: string, weekendDays: readonly number[]): Leave | undefined {
  return joinLeave(days, weekendDays).find((leave) => leave.from <= date && date <= leave.to);
}

/** The team calendar, as the capacity rules read it. */
export function calendarConfig(calendar: ReadonlyArray<{ date: string; kind: string }>, dailyTargetMinutes: number, weekendDays: readonly number[]): CapacityConfig {
  return {
    dailyTargetMinutes,
    weekendDays,
    halfDays: calendar.filter((day) => day.kind === 'half').map((day) => day.date),
    holidays: calendar.filter((day) => day.kind === 'holiday').map((day) => day.date),
  };
}

/** `4 working days`, `Half a working day`, `3 half days`. */
export function leaveLengthLabel(workingDays: number, kind: TimeOffKind): string {
  if (kind === 'half') return workingDays === 1 ? 'Half a working day' : `${workingDays} half days`;
  return `${workingDays} working ${workingDays === 1 ? 'day' : 'days'}`;
}

/** What being off takes away: the days that would have been worked, and their minutes. */
export function leaveCost(from: string, to: string, kind: TimeOffKind, config: CapacityConfig): { workingDays: number; minutes: number } {
  // By the calendar, not by hours: someone with no hours on the plan still takes days off.
  const working = eachDate(from, to).filter((date) => ['full', 'half'].includes(dayKind(date, config)));
  const minutes = working.reduce((sum, date) => sum + dayCapacityMinutes(date, config) - personDayCapacityMinutes(date, config, kind), 0);
  return { workingDays: working.length, minutes };
}
