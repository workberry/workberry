/** Work windows: the stretches of a day someone plans to be checked in, with breaks in between. */
import { isValidTime, toMinutes, toTime } from '../time/clock';
import { formatDuration } from '../time/duration';

/** `HH:MM` to `HH:MM` on one day. */
export interface WorkWindow {
  start: string;
  end: string;
}

/** A usual day: 8 hours of work, no more than 9 hours after the first check-in. */
export const WORKDAY = { workMinutes: 480, spanMinutes: 540, maxWindows: 6 } as const;

/** What to offer someone who has not set up a day yet. */
export const EXAMPLE_WINDOWS: readonly WorkWindow[] = [
  { start: '09:00', end: '13:00' },
  { start: '13:30', end: '16:00' },
  { start: '16:30', end: '18:00' },
];

export interface WindowsCheck {
  /** Per window, in the order given: why it cannot be used, or null. */
  problems: Array<string | null>;
  workMinutes: number;
  /** First check-in to last check-out. */
  spanMinutes: number;
  /** Whether the windows can be followed at all: real times, in order, not overlapping. */
  usable: boolean;
  /** More (+) or less (-) work than a usual day. */
  offMinutes: number;
  /** How far the day runs over the 9 hours. */
  overSpanMinutes: number;
  /** Usable, exactly 8 hours, within 9. */
  complete: boolean;
}

export function sortWindows(windows: readonly WorkWindow[]): WorkWindow[] {
  return [...windows].sort((a, b) => a.start.localeCompare(b.start)).map(({ start, end }) => ({ start, end }));
}

export function checkWindows(windows: readonly WorkWindow[]): WindowsCheck {
  const good = windows.filter((w) => isValidTime(w.start) && isValidTime(w.end) && w.end > w.start);
  const problems = windows.map((w) => {
    if (!isValidTime(w.start) || !isValidTime(w.end)) return 'Fill in both times';
    if (w.end <= w.start) return 'Check-out must be after check-in';
    const clash = good.find((other) => other !== w && other.start < w.end && w.start < other.end);
    if (clash) return `Overlaps ${clash.start} to ${clash.end}`;
    // Checking out and in again in the same minute is not a break.
    if (good.some((other) => other !== w && other.end === w.start)) return 'Leave a break before this, or make it one window';
    return null;
  });
  const workMinutes = good.reduce((sum, w) => sum + toMinutes(w.end) - toMinutes(w.start), 0);
  const spanMinutes = good.length ? Math.max(...good.map((w) => toMinutes(w.end))) - Math.min(...good.map((w) => toMinutes(w.start))) : 0;
  const usable = windows.length > 0 && windows.length <= WORKDAY.maxWindows && problems.every((p) => p === null);
  const offMinutes = workMinutes - WORKDAY.workMinutes;
  const overSpanMinutes = Math.max(0, spanMinutes - WORKDAY.spanMinutes);
  return { problems, workMinutes, spanMinutes, usable, offMinutes, overSpanMinutes, complete: usable && offMinutes === 0 && overSpanMinutes === 0 };
}

/** What keeps these windows from being a usual day, or null. */
export function describeWindows(windows: readonly WorkWindow[]): string | null {
  const check = checkWindows(windows);
  const say = (minutes: number) => formatDuration(minutes * 60);
  if (!windows.length) return 'Add at least one window.';
  if (windows.length > WORKDAY.maxWindows) return `A day has at most ${WORKDAY.maxWindows} windows.`;
  if (!check.usable) return `${check.problems.find((p) => p !== null)}.`;
  const parts: string[] = [];
  if (check.offMinutes < 0) parts.push(`Add ${say(-check.offMinutes)} of work to reach ${say(WORKDAY.workMinutes)}.`);
  if (check.offMinutes > 0) parts.push(`That is ${say(check.offMinutes)} more than ${say(WORKDAY.workMinutes)}.`);
  if (check.overSpanMinutes) parts.push(`The last check-out is ${say(check.overSpanMinutes)} past the ${WORKDAY.spanMinutes / 60} hours.`);
  return parts.join(' ') || null;
}

/** The next window to offer: after a half-hour break, as long as the day still needs. */
export function nextWindow(windows: readonly WorkWindow[]): WorkWindow {
  const last = sortWindows(windows.filter((w) => isValidTime(w.end))).at(-1);
  if (!last) return { ...EXAMPLE_WINDOWS[0]! };
  const start = Math.min(toMinutes(last.end) + 30, 23 * 60);
  const missing = -checkWindows(windows).offMinutes;
  return { start: toTime(start), end: toTime(Math.min(start + (missing > 0 ? missing : 60), 24 * 60 - 1)) };
}
