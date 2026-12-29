/** One person's work times around a day, wherever they are kept: what applies, what is due, what to announce. */
import { toMinutes, toTime } from '../time/clock';
import { addDays, zonedToInstant } from '../time/zone';
import type { MinuteSpan } from './fill';
import { followDay, type FollowedDay, type Punch, type PunchKind } from './follow';
import type { WorkWindow } from './windows';

/** How far ahead a phone is told, for people who do not open the app every day. */
const DAYS_AHEAD = 7;
/** Where the log form starts a day nobody planned. */
const GUESS_START = 10 * 60;

export type DayOff = 'leave' | 'holiday' | 'weekend' | null;

export interface WorkTimesInput {
  date: string;
  /** `HH:MM` now, in `timeZone`. */
  time: string;
  timeZone: string;
  /** The windows of every working day. */
  usual: readonly WorkWindow[];
  /** Other windows for this day only. */
  own: readonly WorkWindow[] | null;
  /** Marked today, oldest first. */
  punches: readonly Punch[];
  notify: boolean;
  offOn: (date: string) => DayOff;
  /** Half of the day is off. */
  half: boolean;
}

export interface WorkTimes {
  date: string;
  timeZone: string;
  now: string;
  usual: WorkWindow[];
  notify: boolean;
  windows: WorkWindow[];
  own: boolean;
  off: DayOff;
  half: boolean;
  day: FollowedDay | null;
  lastPunch: Punch | null;
  reminders: Array<{ at: string; date: string; time: string; kind: PunchKind }>;
}

/** The last day `workTimes` asks `offOn` about. */
export const lastDayAhead = (date: string): string => addDays(date, DAYS_AHEAD - 1);

export function workTimes({ date, time, timeZone, usual, own, punches, notify, offOn, half }: WorkTimesInput): WorkTimes {
  // Times set for a weekend or a holiday mean working on it. Leave always wins.
  const off = own && offOn(date) !== 'leave' ? null : offOn(date);
  const windows = off ? [] : [...(own ?? usual)];
  const day = windows.length ? followDay(windows, punches, time) : null;

  const reminders: WorkTimes['reminders'] = [];
  if (notify) {
    const add = (on: string, kind: PunchKind, at: string) => reminders.push({ at: zonedToInstant(on, at, timeZone).toISOString(), date: on, time: at, kind });
    for (const step of day?.steps ?? []) if (step.state === 'planned') add(date, step.kind, step.time);
    const last = lastDayAhead(date);
    for (let next = addDays(date, 1); next <= last; next = addDays(next, 1)) {
      if (offOn(next)) continue;
      for (const w of usual) {
        add(next, 'in', w.start);
        add(next, 'out', w.end);
      }
    }
  }
  return { date, timeZone, now: time, usual: [...usual], notify, windows, own: Boolean(own) && !off, off, half: !off && half, day, lastPunch: punches.at(-1) ?? null, reminders };
}

const marked = (day: FollowedDay) => day.steps.filter((s) => s.state === 'marked').length;

/** Why a punch cannot be marked at `at`, or null when it can. */
export function punchProblem(windows: readonly WorkWindow[], before: readonly Punch[], punch: Punch, now: string): string | null {
  const latest = before.at(-1);
  if (latest && punch.time < latest.time) return `You already marked a check-${latest.kind} at ${latest.time}`;
  const was = followDay(windows, before, now);
  if (marked(followDay(windows, [...before, punch], now)) !== marked(was)) return null;
  return punch.kind === 'in' ? `You are already checked in${was.since ? `, since ${was.since}` : ''}` : 'You are not checked in';
}

export interface AtWork {
  spans: MinuteSpan[];
  /** `marked` check-ins, the `planned` day, or a `guess` where no work times are set. */
  spansFrom: 'marked' | 'planned' | 'guess';
}

/** When someone was at work on a day, up to the minute `until`: as they marked it, else as planned, else a guess. */
export function atWork(windows: readonly WorkWindow[], punches: readonly Punch[], until: number, targetMinutes: number): AtWork {
  if (!windows.length) {
    const guess = { start: GUESS_START, end: Math.min(GUESS_START + targetMinutes, until) };
    return { spans: guess.end > guess.start ? [guess] : [], spansFrom: 'guess' };
  }
  const end = Math.min(until, 24 * 60 - 1);
  const { steps } = followDay(windows, punches, toTime(end));
  const spans = steps.flatMap((step, i) => {
    const out = steps[i + 1];
    return step.kind === 'in' && out?.kind === 'out' ? [{ start: toMinutes(step.time), end: Math.min(toMinutes(out.time), end) }] : [];
  });
  return { spans: spans.filter((s) => s.end > s.start), spansFrom: punches.length ? 'marked' : 'planned' };
}
