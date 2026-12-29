import { isDone, isWorkItem, type PlanItem } from './types';

export interface BurndownPoint {
  date: string;
  /** What should be left at the end of the day if work is spread over the working hours. */
  ideal: number;
  /** What was left at the end of the day; null for days still to come. */
  remaining: number | null;
}

export interface Burndown {
  total: number;
  points: BurndownPoint[];
}

/**
 * Work left at the end of each sprint day. `weights` says what each ticket counts for (planned
 * minutes, or 1 to count tickets). The guide line follows capacity, so it stays level over
 * weekends, holidays and leave instead of expecting work on them.
 */
export function burndown(
  items: readonly PlanItem[],
  weights: (item: PlanItem) => number,
  days: ReadonlyArray<{ date: string; capacityMinutes: number }>,
  today: string,
): Burndown {
  const work = items.filter(isWorkItem);
  const total = work.reduce((sum, item) => sum + weights(item), 0);
  const capacity = days.reduce((sum, day) => sum + day.capacityMinutes, 0);
  let used = 0;
  const points = days.map((day, index) => {
    used += capacity > 0 ? day.capacityMinutes / capacity : 1 / days.length;
    const left = work
      .filter((item) => !isDone(item) || (item.doneOn !== null && item.doneOn > day.date))
      .reduce((sum, item) => sum + weights(item), 0);
    return {
      date: day.date,
      ideal: index === days.length - 1 ? 0 : Math.max(0, total * (1 - used)),
      remaining: day.date <= today ? left : null,
    };
  });
  return { total, points };
}
