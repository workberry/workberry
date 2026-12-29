import { WEEKEND_DAYS, isWeekend } from '../time/zone';

export type DayKind = 'full' | 'half' | 'weekend' | 'holiday';

export interface CapacityConfig {
  /** Expected minutes on a full working day. The team default is 360 (6h). */
  dailyTargetMinutes: number;
  /** `YYYY-MM-DD` dates that count for half the daily target. */
  halfDays?: readonly string[];
  /** `YYYY-MM-DD` dates that count for nothing. */
  holidays?: readonly string[];
  /** Weekday numbers (0 = Sunday) with zero capacity. Default Saturday and Sunday. */
  weekendDays?: readonly number[];
}

export const DEFAULT_CAPACITY: CapacityConfig = {
  dailyTargetMinutes: 360,
  weekendDays: WEEKEND_DAYS,
};

export function dayKind(date: string, config: CapacityConfig): DayKind {
  if (config.holidays?.includes(date)) return 'holiday';
  if (config.halfDays?.includes(date)) return 'half';
  if (isWeekend(date, config.weekendDays ?? WEEKEND_DAYS)) return 'weekend';
  return 'full';
}

export function dayCapacityMinutes(date: string, config: CapacityConfig): number {
  switch (dayKind(date, config)) {
    case 'full':
      return config.dailyTargetMinutes;
    case 'half':
      return config.dailyTargetMinutes / 2;
    default:
      return 0;
  }
}

/** One person's planned absence on a day: the whole day, or half of it. */
export type TimeOffKind = 'leave' | 'half';

/** What one person can work on a date: the team calendar, less their own time off. */
export function personDayCapacityMinutes(date: string, config: CapacityConfig, timeOff?: TimeOffKind): number {
  const base = dayCapacityMinutes(date, config);
  if (timeOff === 'leave') return 0;
  // Half a day off on a day that is already half leaves that half: nobody works a quarter day.
  if (timeOff === 'half') return Math.min(base, config.dailyTargetMinutes / 2);
  return base;
}
