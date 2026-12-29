/** How a day is drawn for "Fill this day", on the web and on the phone alike. */
import { toTime } from '../time/clock';
import { formatDateLabel, localDate } from '../time/zone';
import type { FillMoment, FillStretch, MinuteSpan } from './fill';

export const DAY_END = 24 * 60;

/** `HH:MM`, or `24:00` for midnight at the end of the day. */
export const clockTime = (minute: number): string => (minute >= DAY_END ? '24:00' : toTime(minute));

/** Whole hours around the work times and everything that happened, so nobody looks at an empty night. */
export function dayAxis(day: { spans: readonly MinuteSpan[]; tickets: ReadonlyArray<{ stretches: readonly MinuteSpan[]; moments: readonly FillMoment[] }> }, logged: readonly MinuteSpan[]): MinuteSpan {
  const points = [
    ...day.spans.flatMap((s) => [s.start, s.end]),
    ...logged.flatMap((l) => [l.start, Math.min(l.end, DAY_END)]),
    ...day.tickets.flatMap((t) => [...t.moments.map((m) => m.at), ...t.stretches.flatMap((s) => [s.start, s.end]).filter((m) => m > 0 && m < DAY_END)]),
  ];
  if (!points.length) return { start: 9 * 60, end: 18 * 60 };
  const start = Math.floor(Math.min(...points) / 60) * 60;
  return { start, end: Math.max(start + 120, Math.ceil(Math.max(...points) / 60) * 60) };
}

/** Where a span sits on the axis. */
export function placeOn(axis: MinuteSpan, span: MinuteSpan): { left: `${number}%`; width: `${number}%` } {
  const at = (minute: number) => (Math.min(Math.max(minute, axis.start), axis.end) - axis.start) / (axis.end - axis.start);
  return { left: `${at(span.start) * 100}%`, width: `${(at(span.end) - at(span.start)) * 100}%` };
}

export const isOnAxis = (axis: MinuteSpan, span: MinuteSpan): boolean => span.end > axis.start && span.start < axis.end;

/** `In Progress until 15:30`, `QA Testing all day, since Fri 18 Dec`. */
export function stretchWords(s: FillStretch & { since: string }, date: string, timeZone: string): string {
  const since = localDate(s.since, timeZone);
  if (s.start === 0 && s.end >= DAY_END) return `${s.status} all day${since < date ? `, since ${formatDateLabel(since)}` : ''}`;
  if (s.start === 0) return `${s.status} until ${clockTime(s.end)}`;
  if (s.end >= DAY_END) return `${s.status} from ${clockTime(s.start)}`;
  return `${s.status} ${clockTime(s.start)}–${clockTime(s.end)}`;
}
