/**
 * Turns a person's own calendar into their meetings. Pure: no network, no database, no clock.
 *
 * Only the title, the time, their own answer and the link to join are read out. Notes, guests and
 * attachments stay behind; of an event that is left out, only the reason and the days are kept.
 */
import { addDays, joinLinkIn, localDate, type MeetingAnswer } from '@workberry/core';
import { createHash } from 'node:crypto';
import ICAL from 'ical.js';
import { calendarsIn, instant, occurrences, text, zoneNamed } from './ics';

export interface CalendarMeeting {
  /** The same for every occurrence of a repeating meeting. Not the calendar's own id, which can hold an address. */
  series: string;
  title: string;
  startsAt: Date;
  endsAt: Date;
  answer: MeetingAnswer;
  joinUrl: string | null;
  repeats: boolean;
  /** Marked private in the calendar, so its title is not offered as a comment that others read. */
  confidential: boolean;
}

export type LeftOutKind = 'declined' | 'cancelled' | 'allDay';
export interface LeftOut {
  kind: LeftOutKind;
  /** First and last date it is on. */
  from: string;
  to: string;
}

export interface ReadMeetings {
  /** What the calendar calls itself; in Google's export of someone's own calendar, their address. */
  name: string | null;
  /** When the file was made, if it says so. */
  madeAt: Date | null;
  meetings: CalendarMeeting[];
  leftOut: LeftOut[];
}

export interface MeetingOptions {
  timeZone: string;
  /** First and last date wanted, inclusive. */
  from: string;
  to: string;
  /** The person's email addresses, to find their own answer. */
  addresses: readonly string[];
}

const MAX_TITLE = 200;
/** An event this long is a day, not a meeting, however it is written. */
const WHOLE_DAY_MS = 23 * 3600_000;

export function readMeetings(ics: string, options: MeetingOptions): ReadMeetings {
  const calendars = calendarsIn(ics);
  const name = calendars.map((c) => text(c, 'x-wr-calname').trim()).find(Boolean) ?? null;
  const me = new Set([...options.addresses, ...(name?.includes('@') ? [name] : [])].map((a) => a.toLowerCase()));

  const meetings = new Map<string, CalendarMeeting>();
  const leftOut: LeftOut[] = [];
  for (const calendar of calendars) {
    const events = calendar.getAllSubcomponents('vevent');
    for (const { component, start, end } of occurrences(events, options, (event) => event.hasProperty('dtstart'))) {
      const zone = zoneNamed(component) ?? options.timeZone;
      const [startsAt, endsAt] = [instant(start, zone), instant(end, zone)];
      const from = start.isDate ? start.toString().slice(0, 10) : localDate(startsAt, options.timeZone);
      // The end of an all-day event is the first day after it.
      const until = start.isDate ? addDays(end.toString().slice(0, 10), -1) : localDate(new Date(Math.max(startsAt.getTime(), endsAt.getTime() - 1)), options.timeZone);
      const to = until < from ? from : until;
      if (to < options.from || from > options.to) continue;

      const answer = ownAnswer(component, me);
      const kind: LeftOutKind | null = /^cancelled$/i.test(text(component, 'status'))
        ? 'cancelled'
        : answer === 'declined'
          ? 'declined'
          : start.isDate || endsAt.getTime() - startsAt.getTime() >= WHOLE_DAY_MS
            ? 'allDay'
            : null;
      if (kind) {
        leftOut.push({ kind, from, to });
        continue;
      }
      // A meeting belongs to the day it begins on; one without a length is a reminder.
      if (answer === 'declined' || from < options.from || endsAt <= startsAt) continue;
      const uid = text(component, 'uid');
      const series = seriesOf(uid || `${text(component, 'summary')} ${text(component, 'dtstart')}`);
      meetings.set(`${series} ${startsAt.getTime()}`, {
        series,
        title: text(component, 'summary').trim().slice(0, MAX_TITLE) || 'Untitled meeting',
        startsAt,
        endsAt,
        answer,
        joinUrl: joinLinkIn(JOIN_FIELDS.map((field) => text(component, field))),
        repeats: ['rrule', 'rdate', 'recurrence-id'].some((field) => component.hasProperty(field)) || CONTINUED.test(uid),
        confidential: /^(private|confidential)$/i.test(text(component, 'class')),
      });
    }
  }
  return {
    name,
    madeAt: madeAt(calendars),
    meetings: [...meetings.values()].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime()),
    leftOut,
  };
}

/** Where calendars put the link to join, the most certain first. */
const JOIN_FIELDS = ['x-google-conference', 'x-microsoft-skypeteamsmeetingurl', 'location', 'url', 'description'];

/** Google gives a series a new id when "this and following" is changed: `abc_R20261201T043000@google.com`. */
const CONTINUED = /_R\d{8}(T\d{6}Z?)?(?=@|$)/;
const seriesOf = (uid: string) => createHash('sha256').update(uid.replace(CONTINUED, '')).digest('hex').slice(0, 24);

function ownAnswer(event: ICAL.Component, me: ReadonlySet<string>): MeetingAnswer | 'declined' {
  const mine = (property: ICAL.Property | null) => property !== null && me.has(String(property.getFirstValue()).replace(/^mailto:/i, '').toLowerCase());
  // A booked room answers for itself.
  const guests = event.getAllProperties('attendee').filter((a) => !/^(room|resource)$/i.test(String(a.getFirstParameter('cutype') ?? '')));
  const own = guests.find(mine);
  if (guests.length === 0 || (own && guests.length === 1 && mine(event.getFirstProperty('organizer')))) return 'own';
  if (!own) return mine(event.getFirstProperty('organizer')) ? 'accepted' : 'waiting';
  switch (String(own.getFirstParameter('partstat') ?? '').toUpperCase()) {
    case 'ACCEPTED':
      return 'accepted';
    case 'DECLINED':
      return 'declined';
    case 'TENTATIVE':
      return 'tentative';
    default:
      return 'waiting';
  }
}

/** Every event of an export carries the moment it was written. */
function madeAt(calendars: ICAL.Component[]): Date | null {
  let latest = 0;
  for (const event of calendars.flatMap((c) => c.getAllSubcomponents('vevent'))) {
    const stamp = event.getFirstPropertyValue('dtstamp');
    if (stamp instanceof ICAL.Time && !stamp.isDate) latest = Math.max(latest, stamp.toJSDate().getTime());
  }
  return latest ? new Date(latest) : null;
}
