/**
 * Turns a calendar's ICS text into days off. Pure: no network, no database, no clock.
 *
 * A person's calendar holds everything they do, so only two things count as leave: time marked
 * "Out of office", and a whole-day event that says leave in its title and is not marked free (a
 * colleague's "Priya on leave" pinned as a free event must not count). Titles are only looked at,
 * never returned for a person: why someone is off is their business.
 *
 * A team calendar holds the team's holidays, so there every all-day event counts, name included.
 */
import { addDays, eachDate, isWeekend, localDate, localTime, zonedToInstant } from '@workberry/core';
import ICAL from 'ical.js';

export interface FeedDay {
  date: string;
  /** `off` is the whole day. */
  kind: 'off' | 'half';
  /** The holiday's name; always null for a person. */
  note: string | null;
}

export interface FeedOptions {
  of: 'person' | 'team';
  timeZone: string;
  /** Weekdays that are off anyway. */
  weekendDays: readonly number[];
  /** First and last date wanted, inclusive. */
  from: string;
  to: string;
}

export class FeedFormatError extends Error {
  override name = 'FeedFormatError';
}

const LEAVE_TITLE = /\b(leave|vacation|time[ -]?off|pto|out of office|ooo|sick|day off|holidays?)\b/i;
const HALF_TITLE = /\b(half|0\.5)\b/i;
/** Published with busy times only, Outlook gives no title but one of these. */
const AWAY_TITLE = /^(away|out of office)$/i;

/** Timed absences count only between these hours, so "out until 08:00 tomorrow" is not a day off. */
const DAY_START = 8 * 60;
const DAY_END = 20 * 60;
const FULL_DAY_MINUTES = 6 * 60;
const HALF_DAY_MINUTES = 3 * 60;
/** A daily event from many years back still ends. */
const MAX_OCCURRENCES = 5000;

type Span = [start: number, end: number];

export function readFeedDays(ics: string, options: FeedOptions): FeedDay[] {
  const events = eventsIn(ics);
  const allDay = new Map<string, { half: boolean; note: string | null }>();
  const timed = new Map<string, Span[]>();

  for (const { component, start, end } of occurrences(events, options, (event) => isAbsence(event, options))) {
    if (start.isDate) {
      const title = text(component, 'summary');
      const half = HALF_TITLE.test(title);
      // The end date is the first day after the event; some calendars leave it equal to the start.
      const first = start.toString().slice(0, 10);
      const last = addDays(end.toString().slice(0, 10), -1);
      for (const date of eachDate(max(first, options.from), min(last < first ? first : last, options.to))) {
        const known = allDay.get(date);
        allDay.set(date, { half: half && (known?.half ?? true), note: known?.note ?? (options.of === 'team' ? title.slice(0, 200) || null : null) });
      }
    } else if (options.of === 'person') {
      const zone = zoneNamed(component) ?? options.timeZone;
      const [from, to] = [instant(start, zone), instant(end, zone)];
      const [first, last] = [localDate(from, options.timeZone), localDate(to, options.timeZone)];
      for (const date of eachDate(max(first, options.from), min(last, options.to))) {
        const span: Span = [
          Math.max(DAY_START, date === first ? minuteOf(from, options.timeZone) : 0),
          Math.min(DAY_END, date === last ? minuteOf(to, options.timeZone) : 24 * 60),
        ];
        if (span[1] > span[0]) timed.set(date, [...(timed.get(date) ?? []), span]);
      }
    }
  }

  const days = new Map<string, FeedDay>();
  for (const [date, spans] of timed) {
    const minutes = covered(spans);
    if (minutes >= HALF_DAY_MINUTES) days.set(date, { date, kind: minutes >= FULL_DAY_MINUTES ? 'off' : 'half', note: null });
  }
  for (const [date, { half, note }] of allDay) if (!half || !days.has(date)) days.set(date, { date, kind: half ? 'half' : 'off', note });
  return [...days.values()].filter((d) => !isWeekend(d.date, options.weekendDays)).sort((a, b) => (a.date < b.date ? -1 : 1));
}

const eventsIn = (ics: string): ICAL.Component[] => calendarsIn(ics).flatMap((calendar) => calendar.getAllSubcomponents('vevent'));

/** The calendars in an ICS text: one, or several in one file. */
export function calendarsIn(ics: string): ICAL.Component[] {
  const body = ics.replace(/^\uFEFF/, '').trimStart();
  if (/^</.test(body)) throw new FeedFormatError('That link opens a web page. Copy the ICS link instead of the HTML one.');
  if (!/^BEGIN:VCALENDAR/i.test(body)) throw new FeedFormatError('That link does not lead to a calendar (ICS) file.');
  try {
    const parsed = ICAL.parse(body) as unknown[];
    return (Array.isArray(parsed[0]) ? parsed : [parsed]).map((jcal) => new ICAL.Component(jcal as never));
  } catch {
    throw new FeedFormatError('The calendar file is damaged or incomplete.');
  }
}

/** Every occurrence, in range, of an event that counts. Repeating events are only unrolled if one can. */
export function* occurrences(events: ICAL.Component[], range: { from: string; to: string }, counts: (event: ICAL.Component) => boolean): Generator<{ component: ICAL.Component; start: ICAL.Time; end: ICAL.Time }> {
  const byUid = new Map<string, { master: ICAL.Component[]; changed: ICAL.Component[] }>();
  events.forEach((event, index) => {
    const uid = text(event, 'uid') || `no-uid-${index}`;
    const group = byUid.get(uid) ?? { master: [], changed: [] };
    (event.hasProperty('recurrence-id') ? group.changed : group.master).push(event);
    byUid.set(uid, group);
  });

  for (const { master, changed } of byUid.values()) {
    if (![...master, ...changed].some(counts)) continue;
    // A changed occurrence can arrive without the series it belongs to.
    if (master.length === 0) {
      for (const event of changed.filter(counts)) yield single(event);
    }
    for (const component of master) {
      const event = new ICAL.Event(component, { exceptions: changed });
      if (!event.isRecurring()) {
        if (counts(component)) yield single(component);
        continue;
      }
      const iterator = event.iterator();
      for (let n = 0, next = iterator.next(); next && n < MAX_OCCURRENCES; n++, next = iterator.next()) {
        // A day of slack: the date in the event's own zone may differ from the team's.
        const date = next.toString().slice(0, 10);
        if (date > addDays(range.to, 1)) break;
        const found = event.getOccurrenceDetails(next);
        if (found.endDate.toString().slice(0, 10) < addDays(range.from, -1)) continue;
        if (counts(found.item.component)) yield { component: found.item.component, start: found.startDate, end: found.endDate };
      }
    }
  }
}

function single(component: ICAL.Component) {
  const event = new ICAL.Event(component);
  return { component, start: event.startDate, end: event.endDate };
}

function isAbsence(event: ICAL.Component, { of }: FeedOptions): boolean {
  if (!event.hasProperty('dtstart') || /^cancelled$/i.test(text(event, 'status'))) return false;
  const allDay = (event.getFirstPropertyValue('dtstart') as ICAL.Time).isDate;
  if (of === 'team') return allDay;
  const status = text(event, 'x-microsoft-cdo-busystatus').toUpperCase();
  if (status === 'OOF') return true;
  const title = text(event, 'summary').trim();
  if (status === '' && AWAY_TITLE.test(title)) return true;
  const free = status === 'FREE' || /^transparent$/i.test(text(event, 'transp'));
  // Google writes a day out of office as a timed event, midnight to midnight.
  const wholeDay = allDay || new ICAL.Event(event).duration.toSeconds() >= 23 * 3600;
  return wholeDay && !free && LEAVE_TITLE.test(title);
}

export function text(component: ICAL.Component, name: string): string {
  const value = component.getFirstPropertyValue(name);
  return value === null || value === undefined ? '' : String(value);
}

/** The zone an event names, if this runtime knows it (Outlook's own zone names it does not). */
export function zoneNamed(event: ICAL.Component): string | null {
  const name = event.getFirstProperty('dtstart')?.getFirstParameter('tzid');
  try {
    return name ? new Intl.DateTimeFormat('en', { timeZone: name }).resolvedOptions().timeZone : null;
  } catch {
    return null;
  }
}

/** `zone` is only used when the file itself does not define the event's zone. */
export function instant(time: ICAL.Time, zone: string): Date {
  if (time.zone && time.zone.tzid !== 'floating') return time.toJSDate();
  const [date, clock = '00:00'] = time.toString().split('T') as [string, string | undefined];
  return zonedToInstant(date, clock.slice(0, 5), zone);
}

function minuteOf(at: Date, timeZone: string): number {
  const [hour, minute] = localTime(at, timeZone).split(':').map(Number) as [number, number];
  return hour * 60 + minute;
}

/** Minutes covered by at least one span, so the same absence entered twice counts once. */
function covered(spans: Span[]): number {
  let total = 0;
  let reached = 0;
  for (const [start, end] of [...spans].sort((a, b) => a[0] - b[0])) {
    total += Math.max(0, end - Math.max(start, reached));
    reached = Math.max(reached, end);
  }
  return total;
}

const max = (a: string, b: string) => (a > b ? a : b);
const min = (a: string, b: string) => (a < b ? a : b);
