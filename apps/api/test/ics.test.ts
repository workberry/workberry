import { describe, expect, it } from 'vitest';
import { FeedFormatError, readFeedDays, type FeedOptions } from '../src/calendar/ics';

const calendar = (...events: string[]) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Test//EN', ...events, 'END:VCALENDAR'].join('\r\n');
let uid = 0;
const event = (...lines: string[]) => ['BEGIN:VEVENT', ...(lines.some((l) => l.startsWith('UID')) ? [] : [`UID:event-${uid++}`]), 'DTSTAMP:20261201T000000Z', ...lines, 'END:VEVENT'].join('\r\n');
const allDay = (from: string, to: string) => [`DTSTART;VALUE=DATE:${from}`, `DTEND;VALUE=DATE:${to}`];
const OOF = 'X-MICROSOFT-CDO-BUSYSTATUS:OOF';

const read = (ics: string, patch: Partial<FeedOptions> = {}) => readFeedDays(ics, { of: 'person', timeZone: 'Asia/Kolkata', weekendDays: [0, 6], from: '2026-12-21', to: '2027-03-31', ...patch });
const short = (ics: string, patch?: Partial<FeedOptions>) => read(ics, patch).map((d) => `${d.date} ${d.kind}${d.note ? ` ${d.note}` : ''}`);

describe('leave in a person’s calendar', () => {
  it('is every working day marked out of office, without its title', () => {
    // Thu 24 to Mon 28: the end date is exclusive and the weekend is off anyway.
    const ics = calendar(event(...allDay('20261224', '20261229'), 'SUMMARY:Surgery', OOF));
    expect(read(ics)).toEqual(['2026-12-24', '2026-12-25', '2026-12-28'].map((date) => ({ date, kind: 'off', note: null })));
  });

  it('leaves meetings, tentative holds and other people’s leave alone', () => {
    const ics = calendar(
      event('DTSTART:20261222T040000Z', 'DTEND:20261222T120000Z', 'SUMMARY:Leave policy workshop', 'X-MICROSOFT-CDO-BUSYSTATUS:BUSY'),
      event(...allDay('20261223', '20261224'), 'SUMMARY:Priya on leave', 'X-MICROSOFT-CDO-BUSYSTATUS:FREE'),
      event(...allDay('20261229', '20261230'), 'SUMMARY:Ravi vacation', 'TRANSP:TRANSPARENT'),
      event(...allDay('20261230', '20261231'), 'SUMMARY:Release day', 'X-MICROSOFT-CDO-BUSYSTATUS:BUSY'),
      event(...allDay('20261231', '20270101'), 'SUMMARY:Annual leave', 'STATUS:CANCELLED', OOF),
    );
    expect(short(ics)).toEqual([]);
  });

  it('counts an all-day title that says leave, and half days', () => {
    const ics = calendar(event(...allDay('20261222', '20261223'), 'SUMMARY:Annual leave'), event(...allDay('20261223', '20261224'), 'SUMMARY:Half day leave'));
    expect(short(ics)).toEqual(['2026-12-22 off', '2026-12-23 half']);
  });

  it('counts leave written as midnight to midnight, the way Google does', () => {
    const ics = calendar(event('DTSTART:20261221T183000Z', 'DTEND:20261223T183000Z', 'SUMMARY:Vacation', 'TRANSP:OPAQUE'));
    expect(short(ics)).toEqual(['2026-12-22 off', '2026-12-23 off']);
  });

  it('measures timed absences: 6 hours is a day, 3 is half, less is an appointment', () => {
    const at = (day: string, from: string, to: string) => event(`DTSTART;TZID=Asia/Kolkata:202612${day}T${from}00`, `DTEND;TZID=Asia/Kolkata:202612${day}T${to}00`, OOF);
    const ics = calendar(
      at('21', '0900', '1800'),
      at('22', '1400', '1800'),
      at('23', '1000', '1100'),
      // The same morning entered twice is still half a day.
      at('24', '0900', '1300'),
      at('24', '0900', '1300'),
      // An evening and early morning away is no time off.
      event('DTSTART;TZID=Asia/Kolkata:20261229T190000', 'DTEND;TZID=Asia/Kolkata:20261230T090000', OOF),
    );
    expect(short(ics)).toEqual(['2026-12-21 off', '2026-12-22 half', '2026-12-24 half']);
  });

  it('places times in the team’s day, whatever zone the file uses', () => {
    // 20:30 UTC on the 21st is 02:00 on the 22nd in India.
    expect(short(calendar(event('DTSTART:20261221T203000Z', 'DTEND:20261222T123000Z', OOF)))).toEqual(['2026-12-22 off']);
    // Outlook names zones its own way and defines them in the file.
    const zone = ['BEGIN:VTIMEZONE', 'TZID:Somewhere Standard Time', 'BEGIN:STANDARD', 'DTSTART:16010101T000000', 'TZOFFSETFROM:-0800', 'TZOFFSETTO:-0800', 'END:STANDARD', 'END:VTIMEZONE'].join('\r\n');
    expect(short(calendar(zone, event('DTSTART;TZID=Somewhere Standard Time:20261222T190000', 'DTEND;TZID=Somewhere Standard Time:20261223T040000', OOF)))).toEqual(['2026-12-23 off']);
    // Undefined and unknown: the team's own zone.
    expect(short(calendar(event('DTSTART;TZID=India Standard Time:20261222T090000', 'DTEND;TZID=India Standard Time:20261222T180000', OOF)))).toEqual(['2026-12-22 off']);
  });

  it('reads a calendar that shares busy times only', () => {
    expect(short(calendar(event(...allDay('20261222', '20261223'), 'SUMMARY:Away'), event(...allDay('20261223', '20261224'), 'SUMMARY:Busy')))).toEqual(['2026-12-22 off']);
  });

  it('unrolls repeats, with exceptions and moved occurrences', () => {
    const series = ['UID:fridays', ...allDay('20261204', '20261205'), OOF];
    const ics = calendar(
      event(...series, 'RRULE:FREQ=WEEKLY;UNTIL=20270122', 'EXDATE;VALUE=DATE:20270108'),
      event('UID:fridays', 'RECURRENCE-ID;VALUE=DATE:20270115', ...allDay('20270113', '20270114'), OOF),
    );
    expect(short(ics)).toEqual(['2026-12-25 off', '2027-01-01 off', '2027-01-13 off', '2027-01-22 off']);
  });

  it('stays inside the window, even for an endless series', () => {
    const ics = calendar(event(...allDay('20200101', '20200102'), 'RRULE:FREQ=DAILY', OOF));
    expect(short(ics, { to: '2026-12-23' })).toEqual(['2026-12-21 off', '2026-12-22 off', '2026-12-23 off']);
  });
});

describe('a team calendar', () => {
  it('is holidays by name: all-day events only', () => {
    const ics = calendar(
      event(...allDay('20270126', '20270127'), 'SUMMARY:Republic Day', 'TRANSP:TRANSPARENT'),
      event(...allDay('20261224', '20261225'), 'SUMMARY:Christmas Eve (half day)'),
      event('DTSTART:20261222T040000Z', 'DTEND:20261222T120000Z', 'SUMMARY:Town hall'),
    );
    expect(short(ics, { of: 'team' })).toEqual(['2026-12-24 half Christmas Eve (half day)', '2027-01-26 off Republic Day']);
  });
});

describe('what is not a calendar', () => {
  it('is refused with a reason, but an empty calendar is fine', () => {
    expect(() => read('<!DOCTYPE html><html></html>')).toThrow(/ICS link instead of the HTML/);
    expect(() => read('hello')).toThrow(FeedFormatError);
    expect(() => read('BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nDTSTART:2026')).toThrow(FeedFormatError);
    expect(read(calendar())).toEqual([]);
  });
});
