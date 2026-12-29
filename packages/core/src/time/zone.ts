/** Calendar-date helpers. Dates are `YYYY-MM-DD` strings; instants are ISO strings or Date. */

const dateFormatters = new Map<string, Intl.DateTimeFormat>();
const partFormatters = new Map<string, Intl.DateTimeFormat>();

function dateFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = dateFormatters.get(timeZone);
  if (!formatter) {
    // en-CA renders as YYYY-MM-DD.
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    dateFormatters.set(timeZone, formatter);
  }
  return formatter;
}

function partFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = partFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    partFormatters.set(timeZone, formatter);
  }
  return formatter;
}

/** Jira writes offsets without a colon (`+0530`); normalise so every engine parses them. */
export function parseAtlassianInstant(value: string): Date {
  const normalised = value.replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
  const date = new Date(normalised);
  if (Number.isNaN(date.getTime())) throw new Error(`Cannot parse Atlassian timestamp: ${value}`);
  return date;
}

function toDate(instant: Date | string): Date {
  return typeof instant === 'string' ? parseAtlassianInstant(instant) : instant;
}

/** The calendar date of an instant in `timeZone`, as `YYYY-MM-DD`. */
export function localDate(instant: Date | string, timeZone: string): string {
  return dateFormatter(timeZone).format(toDate(instant));
}

interface WallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function wallClock(instant: Date, timeZone: string): WallClock {
  const parts = partFormatter(timeZone).formatToParts(instant);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour') % 24,
    minute: get('minute'),
    second: get('second'),
  };
}

/** `HH:mm` of an instant in `timeZone`. */
export function localTime(instant: Date | string, timeZone: string): string {
  const wall = wallClock(toDate(instant), timeZone);
  return `${pad(wall.hour)}:${pad(wall.minute)}`;
}

/** Minutes east of UTC that `timeZone` observes at `instant` (India = 330). */
export function zoneOffsetMinutes(instant: Date, timeZone: string): number {
  const wall = wallClock(instant, timeZone);
  const asUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second);
  return Math.round((asUtc - instant.getTime()) / 60_000);
}

/** The instant at which `date` `time` (`HH:mm` or `HH:mm:ss`) occurs in `timeZone`. */
export function zonedToInstant(date: string, time: string, timeZone: string): Date {
  const [year, month, day] = splitDate(date);
  const [hour = 0, minute = 0, second = 0] = time.split(':').map(Number);
  const guess = Date.UTC(year, month - 1, day, hour, minute, second);
  // Two passes handle a DST transition between the guess and the true offset.
  const first = guess - zoneOffsetMinutes(new Date(guess), timeZone) * 60_000;
  return new Date(guess - zoneOffsetMinutes(new Date(first), timeZone) * 60_000);
}

/** Jira's `started` format: `2026-12-26T10:00:00.000+0530`, in the given zone's offset. */
export function toAtlassianInstant(instant: Date, timeZone: string): string {
  const offset = zoneOffsetMinutes(instant, timeZone);
  const wall = wallClock(instant, timeZone);
  const sign = offset < 0 ? '-' : '+';
  const abs = Math.abs(offset);
  const millis = String(instant.getMilliseconds()).padStart(3, '0');
  return (
    `${wall.year}-${pad(wall.month)}-${pad(wall.day)}T${pad(wall.hour)}:${pad(wall.minute)}:${pad(wall.second)}.${millis}` +
    `${sign}${pad(Math.floor(abs / 60))}${pad(abs % 60)}`
  );
}

/** Today's date in `timeZone`. */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  return localDate(now, timeZone);
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function splitDate(date: string): [number, number, number] {
  const match = DATE_RE.exec(date);
  if (!match) throw new Error(`Expected YYYY-MM-DD, got: ${date}`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function toUtcMs(date: string): number {
  const [year, month, day] = splitDate(date);
  return Date.UTC(year, month - 1, day);
}

function fromUtcMs(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

export function isValidDate(date: string): boolean {
  if (!DATE_RE.test(date)) return false;
  return fromUtcMs(toUtcMs(date)) === date;
}

export function addDays(date: string, days: number): string {
  return fromUtcMs(toUtcMs(date) + days * 86_400_000);
}

/** Every date from `start` to `end` inclusive. */
export function eachDate(start: string, end: string): string[] {
  const out: string[] = [];
  for (let ms = toUtcMs(start), endMs = toUtcMs(end); ms <= endMs; ms += 86_400_000) {
    out.push(fromUtcMs(ms));
  }
  return out;
}

/** 0 = Sunday … 6 = Saturday. */
export function weekday(date: string): number {
  return new Date(toUtcMs(date)).getUTCDay();
}

/** The weekdays nobody works on, unless a team says otherwise: Sunday and Saturday. */
export const WEEKEND_DAYS: readonly number[] = [0, 6];

/** The weekday a team's week begins on: the first one worked after days off, Monday when it is one. */
export function firstWeekday(weekendDays: readonly number[] = WEEKEND_DAYS): number {
  const isOff = (day: number) => weekendDays.includes(day);
  return [1, 2, 3, 4, 5, 6, 0].find((day) => !isOff(day) && isOff((day + 6) % 7)) ?? 1;
}

/** The first day of the week `date` is in; weeks begin on Monday unless told otherwise. */
export function startOfWeek(date: string, first = 1): string {
  return addDays(date, -((weekday(date) - first + 7) % 7));
}

const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

/** A weekday the team never works, whatever its calendar says about the date. */
export function isWeekend(date: string, weekendDays: readonly number[]): boolean {
  return weekendDays.includes(weekday(date));
}

export function weekdayName(date: string): string {
  return WEEKDAY_NAMES[weekday(date)] ?? '';
}

/** `Thu 24 Dec` — every date in the UI shows its weekday so half-days and weekends are obvious. */
export function formatDateLabel(date: string, withYear = false): string {
  const [year, month, day] = splitDate(date);
  const base = `${weekdayName(date)} ${day} ${MONTH_NAMES[month - 1]}`;
  return withYear ? `${base} ${year}` : base;
}

/** `Thu 31 Dec – Tue 5 Jan`, or the one day. */
export function formatRangeLabel(from: string, to: string): string {
  return from === to ? formatDateLabel(from) : `${formatDateLabel(from)} – ${formatDateLabel(to)}`;
}

/** `January 2027` for any date in it. */
export function formatMonthLabel(date: string): string {
  const [year, month] = splitDate(date);
  return `${MONTHS_IN_FULL[month - 1]} ${year}`;
}

const MONTHS_IN_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] as const;

/** The first day of the month `months` away from the one `date` is in. */
export function startOfMonth(date: string, months = 0): string {
  const [year, month] = splitDate(date);
  return fromUtcMs(Date.UTC(year, month - 1 + months, 1));
}

/** A month as calendar rows, Monday first; null where a row reaches into another month. */
export function monthWeeks(date: string): Array<Array<string | null>> {
  const first = startOfMonth(date);
  const last = addDays(startOfMonth(date, 1), -1);
  const weeks: Array<Array<string | null>> = [];
  for (let monday = startOfWeek(first); monday <= last; monday = addDays(monday, 7)) {
    weeks.push(eachDate(monday, addDays(monday, 6)).map((day) => (day >= first && day <= last ? day : null)));
  }
  return weeks;
}

/** This computer's time zone. Some systems still give India its old name, which Jira no longer uses. */
export function ownTimeZone(): string {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  return zone === 'Asia/Calcutta' ? 'Asia/Kolkata' : zone;
}
