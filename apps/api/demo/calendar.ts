/** Asha's made-up calendar, as the file Google Calendar exports. */
import { addDays, ownTimeZone, startOfWeek } from '@workberry/core';
import { at, calendarEvent, calendarFile, guests } from '../test/meetingFiles';
import { daysFromToday, DEMO_EMAIL, today } from './site';

const zone = ownTimeZone();
const compact = (date: string) => date.replaceAll('-', '');
const on = (date: string, time: string, minutes: number) => at(`${compact(date)}T${time.replace(':', '')}00`, minutes, zone);
/** Monday four weeks ago, where the repeating meetings begin. */
const monday = addDays(startOfWeek(today), -28);

const event = (uid: string, title: string, when: string[], answer: string, ...more: string[]) =>
  calendarEvent(`${uid}@demo.example.test`, title, `DTSTAMP:${new Date().toISOString().replace(/[-:]|\.\d{3}/g, '')}`, ...when, ...guests(DEMO_EMAIL, answer), ...more);
const meet = (code: string) => `X-GOOGLE-CONFERENCE:https://meet.google.com/${code}`;
const teams = 'LOCATION:https://teams.microsoft.com/l/meetup-join/demo';

export function demoCalendar(): string {
  const last = daysFromToday(-1);
  return calendarFile(
    DEMO_EMAIL,
    event('standup', 'Daily standup', on(monday, '10:00', 25), 'ACCEPTED', 'RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', meet('dem-ostd-aaa')),
    event('one', 'One to one', on(addDays(monday, 1), '15:00', 30), 'ACCEPTED', 'RRULE:FREQ=WEEKLY;BYDAY=TU', teams),
    event('refine', 'Sprint refinement', on(monday, '14:30', 90), 'ACCEPTED', 'RRULE:FREQ=WEEKLY;BYDAY=MO', meet('dem-oref-bbb')),
    event('social', 'Friday social', on(addDays(monday, 4), '17:30', 30), 'TENTATIVE', 'RRULE:FREQ=WEEKLY;BYDAY=FR', meet('dem-osoc-ccc')),
    event('plan', 'Release planning', on(last, '16:30', 30), 'NEEDS-ACTION', meet('dem-orel-ddd')),
    event('review', 'Checkout design review', on(today, '16:00', 30), 'ACCEPTED', meet('dem-orev-eee')),
    event('vendor', 'Vendor presentation', on(last, '11:00', 60), 'DECLINED'),
    calendarEvent('birthday@demo.example.test', 'Ben’s birthday', `DTSTART;VALUE=DATE:${compact(last)}`, `DTEND;VALUE=DATE:${compact(addDays(last, 1))}`),
  );
}
