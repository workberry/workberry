/** Says where a day stands, in the same words on the web and on the phone. */
import { formatDuration } from '../time/duration';
import type { DayStep, FollowedDay, PunchKind } from './follow';
import { WORKDAY } from './windows';

const say = (minutes: number) => formatDuration(Math.round(minutes) * 60);

export const punchName = (kind: PunchKind): string => (kind === 'in' ? 'Check in' : 'Check out');

export interface DayWords {
  title: string;
  detail: string;
}

export function dayWords(day: FollowedDay): DayWords {
  const next = day.steps.find((s) => s.state === 'planned');
  const target = say(day.targetMinutes);
  if (day.due) {
    const full = day.due.kind === 'out' && day.due.time === day.finish;
    return { title: full ? `${target} done, time to check out` : `Time to ${punchName(day.due.kind).toLowerCase()}`, detail: `Due at ${day.due.time}` };
  }
  if (day.working) {
    return {
      title: `Checked in since ${day.since}`,
      detail: next ? `Check out at ${next.time}` : `${say(day.workedMinutes)} worked, so check out when you are ready`,
    };
  }
  if (day.over) {
    const short = day.targetMinutes - day.workedMinutes;
    return short > 0 ? { title: 'Checked out', detail: `${say(day.workedMinutes)} worked, ${say(short)} short of ${target}` } : { title: 'Done for today', detail: `${say(day.workedMinutes)} worked` };
  }
  const begun = day.steps.some((s) => s.state !== 'planned');
  return { title: begun ? 'On a break' : 'Not started yet', detail: next ? `Check in at ${next.time}` : '' };
}

/** `8h at 18:12`, with how long the day gets once that passes 9 hours; null when there is no finish. */
export function finishWords(day: FollowedDay): { text: string; long: boolean } | null {
  if (!day.finish || day.over) return null;
  const long = day.spanMinutes !== null && day.spanMinutes > WORKDAY.spanMinutes;
  return { text: `${say(day.targetMinutes)} at ${day.finish}${long ? `, ${say(day.spanMinutes!)} after your first check-in` : ''}`, long };
}

/** Each check-in with the check-out that ends it. */
export function stepPairs(steps: readonly DayStep[]): Array<{ in: DayStep; out: DayStep | null }> {
  const pairs: Array<{ in: DayStep; out: DayStep | null }> = [];
  for (const step of steps) {
    if (step.kind === 'in') pairs.push({ in: step, out: null });
    else if (pairs.length) pairs[pairs.length - 1]!.out = step;
  }
  return pairs;
}
