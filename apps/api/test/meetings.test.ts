import { meetingCalendars, meetingMarks, meetingRules, meetings, writeAudit } from '@workberry/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CalendarLinkError } from '../src/calendar/fetch';
import { readMeetings } from '../src/calendar/meetings';
import { calendarsInZip } from '../src/calendar/unzip';
import { startScheduler } from '../src/services/scheduler';
import { fullSync } from '../src/services/sync';
import { createTestApp, NOW } from './helpers';
import { at, calendarEvent as event, calendarFile as ics, guests, zip } from './meetingFiles';

const ME = 'me@example.test';
const read = (text: string, patch = {}) => readMeetings(text, { timeZone: 'Asia/Kolkata', from: '2026-12-21', to: '2027-01-31', addresses: [ME], ...patch });
const short = (text: string, patch = {}) => read(text, patch).meetings.map((m) => `${m.startsAt.toISOString().slice(0, 16)} ${(m.endsAt.getTime() - m.startsAt.getTime()) / 60_000}m ${m.title} ${m.answer}`);

describe('reading a calendar for meetings', () => {
  it('finds their own answer, by the address the calendar is named after or the one in Jira', () => {
    const of = (address: string) => ['ACCEPTED', 'TENTATIVE', 'NEEDS-ACTION'].map((answer, i) => event(`m${i}`, answer, ...at(`20261223T1${i}0000`, 30), ...guests(address, answer)));
    const answers = ['accepted', 'tentative', 'waiting'];
    expect(read(ics(null, ...of('ME@example.test'))).meetings.map((m) => m.answer)).toEqual(answers);
    expect(read(ics('work@example.test', ...of('work@example.test'))).meetings.map((m) => m.answer)).toEqual(answers);
    // Invited through a group: nobody can tell.
    expect(read(ics(null, ...of('team@example.test'))).meetings.map((m) => m.answer)).toEqual(['waiting', 'waiting', 'waiting']);
  });

  it('knows a meeting they called themselves from an entry only they are in', () => {
    const mine = `ORGANIZER:mailto:${ME}`;
    const text = ics(null, event('a', 'Interview', ...at('20261223T100000', 30), mine, 'ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:guest@example.test'), event('b', 'Focus', ...at('20261223T110000', 30)), event('c', 'Focus in a room', ...at('20261223T120000', 30), mine, `ATTENDEE;PARTSTAT=ACCEPTED:mailto:${ME}`, 'ATTENDEE;CUTYPE=RESOURCE;PARTSTAT=ACCEPTED:mailto:room@example.test'));
    expect(read(text).meetings.map((m) => m.answer)).toEqual(['accepted', 'own', 'own']);
  });

  it('leaves out what is declined, cancelled or a whole day, and says only how many', () => {
    const text = ics(
      null,
      event('a', 'Secret declined', ...at('20261223T100000', 30), ...guests(ME, 'DECLINED')),
      event('b', 'Secret cancelled', ...at('20261223T110000', 30), 'STATUS:CANCELLED'),
      event('c', 'Birthday', 'DTSTART;VALUE=DATE:20261223', 'DTEND;VALUE=DATE:20261225'),
      event('d', 'Out of office', 'DTSTART:20261221T183000Z', 'DTEND:20261222T183000Z'),
      event('e', 'Reminder', ...at('20261223T120000', 0)),
    );
    const found = read(text);
    expect(found.meetings).toEqual([]);
    expect(found.leftOut).toEqual([
      { kind: 'declined', from: '2026-12-23', to: '2026-12-23' },
      { kind: 'cancelled', from: '2026-12-23', to: '2026-12-23' },
      { kind: 'allDay', from: '2026-12-23', to: '2026-12-24' },
      { kind: 'allDay', from: '2026-12-22', to: '2026-12-22' },
    ]);
  });

  it('follows a repeating meeting with its moved, declined and dropped days', () => {
    const daily = [...at('20261221T100000', 25), 'RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;UNTIL=20261230T183000Z', 'EXDATE;TZID=Asia/Kolkata:20261225T100000', ...guests(ME, 'ACCEPTED')];
    const moved = [...at('20261223T160000', 45), 'RECURRENCE-ID;TZID=Asia/Kolkata:20261223T100000', ...guests(ME, 'TENTATIVE')];
    const declined = [...at('20261224T100000', 25), 'RECURRENCE-ID;TZID=Asia/Kolkata:20261224T100000', ...guests(ME, 'DECLINED')];
    const found = read(ics(null, event('s@google.com', 'Standup', ...daily), event('s@google.com', 'Standup', ...moved), event('s@google.com', 'Standup', ...declined)));
    expect(found.meetings.map((m) => `${m.startsAt.toISOString().slice(5, 16)} ${m.answer} ${m.repeats}`)).toEqual(['12-21T04:30 accepted true', '12-22T04:30 accepted true', '12-23T10:30 tentative true', '12-28T04:30 accepted true', '12-29T04:30 accepted true', '12-30T04:30 accepted true']);
    expect(new Set(found.meetings.map((m) => m.series)).size).toBe(1);
  });

  it('keeps the series when "this and following" was changed, and never the calendar’s own id', () => {
    const found = read(ics(null, event('abc@google.com', 'Standup', ...at('20261221T100000', 25)), event('abc_R20261228T043000@google.com', 'Standup', ...at('20261228T103000', 25), 'RRULE:FREQ=DAILY;COUNT=2'), event('xyz@google.com', 'Other', ...at('20261221T120000', 25))));
    expect(found.meetings.map((m) => m.series === found.meetings[0]!.series)).toEqual([true, false, true, true]);
    expect(JSON.stringify(found)).not.toContain('google.com');
  });

  it('places times by the calendar’s zone and keeps a meeting on the day it begins', () => {
    expect(short(ics(null, event('a', 'Call', ...at('20261222T143000', 60, 'America/New_York'))))).toEqual(['2026-12-22T19:30 60m Call own']);
    expect(short(ics(null, event('a', 'Late', ...at('20261223T233000', 60))), { from: '2026-12-24' })).toEqual([]);
  });

  it('only offers links that join a meeting on a known site', () => {
    const join = (...lines: string[]) => read(ics(null, event('a', 'x', ...at('20261223T100000', 30), ...lines))).meetings[0]!.joinUrl;
    expect(join('X-GOOGLE-CONFERENCE:https://meet.google.com/abc-defg-hij')).toBe('https://meet.google.com/abc-defg-hij');
    expect(join('DESCRIPTION:Agenda https://evil.example.test/meet.google.com/x\\nJoin: <https://teams.microsoft.com/l/meetup-join/19%3ameeting?context=1>.')).toBe('https://teams.microsoft.com/l/meetup-join/19%3ameeting?context=1');
    expect(join('LOCATION:https://meet.google.com.evil.example.test/abc')).toBeNull();
    expect(join('LOCATION:http://meet.google.com/abc', 'URL:javascript:alert(1)')).toBeNull();
  });

  it('keeps title, time, answer and link, and nothing else of the event', () => {
    const found = read(ics(ME, event('a', 'Review', ...at('20261223T100000', 30), ...guests(ME, 'ACCEPTED'), 'DESCRIPTION:Salary numbers', 'LOCATION:Room 4', 'ATTACH:https://files.example.test/plan', 'CLASS:PRIVATE')));
    expect(Object.keys(found.meetings[0]!).sort()).toEqual(['answer', 'confidential', 'endsAt', 'joinUrl', 'repeats', 'series', 'startsAt', 'title']);
    expect(found.meetings[0]!.confidential).toBe(true);
    expect(JSON.stringify(found.meetings)).not.toMatch(/salary|room 4|files\.example|boss/i);
  });
});

describe('a zipped calendar', () => {
  const text = ics(null, event('a', 'x', ...at('20261223T100000', 30)));
  it('is read whatever folder it is in, and other files are not', () => {
    expect(calendarsInZip(zip({ 'readme.txt': 'hi', 'out/me@example.test.ical.ics': text }), 1e6)).toEqual([{ name: 'me@example.test.ical.ics', text }]);
  });
  it('cannot fill the memory, and says when it is damaged', () => {
    expect(() => calendarsInZip(zip({ 'a.ics': 'x'.repeat(3_000_000) }), 1024 * 1024)).toThrow('larger than 1 MB');
    expect(() => calendarsInZip(zip({ 'a.ics': 'x'.repeat(700_000), 'b.ics': 'x'.repeat(700_000) }), 1024 * 1024)).toThrow('larger than 1 MB');
    const good = zip({ 'a.ics': text });
    for (const cut of [5, 40, good.length - 30, good.length - 3]) expect(() => calendarsInZip(good.subarray(0, cut), 1e6)).toThrow('damaged');
  });
});

/** Wed 23 December 2026, the day before the tests' now. */
const DATE = '2026-12-23';
const standup = (start = '20261221T100000') => event('standup@google.com', 'Daily standup', ...at(start, 25), 'RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', ...guests(ME, 'ACCEPTED'), 'DESCRIPTION:Notes nobody else may see', 'X-GOOGLE-CONFERENCE:https://meet.google.com/abc-defg-hij');
const review = event('review@google.com', 'Design review', ...at('20261223T160000', 30), ...guests(ME, 'NEEDS-ACTION'));
const declined = event('no@google.com', 'Not going', ...at('20261223T170000', 30), ...guests(ME, 'DECLINED'));
const FILE = ics(ME, standup(), review, declined);

describe('someone’s meetings', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  let site: Map<string, string | Error>;
  let clock: Date;
  beforeEach(async () => {
    site = new Map();
    clock = new Date(NOW);
    t = await createTestApp({
      now: clock,
      fetchCalendar: async (url) => {
        const answer = site.get(url.href) ?? new CalendarLinkError('The link no longer works.');
        if (answer instanceof Error) throw answer;
        return answer;
      },
    });
    await fullSync(t.ctx);
  });
  afterEach(() => t.close());

  const call = async (method: 'GET' | 'PUT' | 'POST' | 'DELETE', url: string, payload?: object, as?: string) => {
    const response = await t.app.inject({ method, url: `/api/v1${url}`, ...(payload ? { payload } : {}), ...(as ? { headers: { authorization: `Bearer ${as}` } } : {}) });
    return { status: response.statusCode, body: response.json() as any };
  };
  const file = (text: string | Buffer, name = 'me.ics') => ({ file: { name, data: Buffer.from(text).toString('base64') } });
  const day = async (date = DATE) => (await call('GET', `/me/days/${date}/meetings`)).body;
  const choose = (id: string, choice: object) => call('PUT', `/me/meetings/occurrences/${id}`, choice);
  const log = (key: string, meetingId?: string, time = '10:00') => call('POST', `/issues/${key}/worklogs`, { timeSpentSeconds: 1500, date: DATE, time, comment: 'Daily standup', ...(meetingId ? { meetingId } : {}) });

  it('shows what a file holds and keeps nothing of it', async () => {
    const { status, body } = await call('POST', '/me/meetings/preview', file(zip({ 'me@example.test.ical.ics': FILE }), 'me.ical.zip'));
    expect(status).toBe(200);
    expect(body).toMatchObject({ name: ME, madeAt: '2026-12-24T05:00:00.000Z', from: '2026-11-24', to: '2027-02-22', count: 5, leftOut: { declined: 0, cancelled: 0, allDay: 0 } });
    expect(body.examples).toEqual([{ title: 'Daily standup', when: 'every working day', start: '10:00', end: '10:25' }]);
    for (const table of [meetings, meetingCalendars]) expect(await t.db.select().from(table)).toEqual([]);
  });

  it('says plainly when a file is not a calendar', async () => {
    expect((await call('POST', '/me/meetings/preview', file('%PDF-1.7', 'Expenses.pdf'))).body.message).toBe('“Expenses.pdf” is not a calendar. Choose the .zip or .ics file that Export calendar saved.');
    expect((await call('PUT', '/me/meetings', file(zip({ 'a.txt': 'x' }), 'a.zip'))).status).toBe(400);
    expect((await call('PUT', '/me/meetings', {})).status).toBe(400);
    expect((await call('GET', '/me/meetings')).body.calendar).toBeNull();
    // Two calendars and neither is named after them.
    expect((await call('POST', '/me/meetings/preview', file(zip({ 'a.ics': FILE, 'b.ics': FILE }), 'all.zip'))).body.message).toMatch(/holds 2 calendars/);
  });

  it('starts with logging off, and a newer file keeps what was chosen', async () => {
    expect((await call('PUT', '/me/meetings', file(FILE))).body).toMatchObject({ calendar: { source: 'file', logging: false, remindDays: 7, old: false, asOf: '2026-12-24T05:00:00.000Z' }, rules: [] });
    expect((await call('PUT', '/me/meetings/settings', { logging: true, remindDays: 14 })).body.calendar).toMatchObject({ logging: true, remindDays: 14 });
    const [first] = (await day()).meetings;
    await choose(first.id, { issueKey: 'APP-1', remember: true });
    await choose(first.id, { counted: false });
    expect((await call('PUT', '/me/meetings', file(ics(ME, standup())))).body).toMatchObject({ calendar: { logging: true, remindDays: 14 }, rules: [{ title: 'Daily standup', issueKey: 'APP-1', never: false }] });
    expect((await day()).meetings).toMatchObject([{ title: 'Daily standup', issueKey: 'APP-1', counted: false }]);
  });

  it('gives a day its meetings, and only a count of the rest', async () => {
    await call('PUT', '/me/meetings', file(FILE));
    const body = await day();
    expect(body).toMatchObject({ date: DATE, leftOut: { declined: 1, cancelled: 0, allDay: 0 } });
    expect(body.meetings).toMatchObject([
      { title: 'Daily standup', start: 600, end: 625, answer: 'accepted', join: { url: 'https://meet.google.com/abc-defg-hij', site: 'Google Meet' }, repeats: true, issueKey: null, counted: null, never: false, logged: null },
      { title: 'Design review', start: 960, end: 990, answer: 'waiting', join: null, repeats: false },
    ]);
    expect((await day('2026-12-20')).meetings).toEqual([]);
    const stored = JSON.stringify([await t.db.select().from(meetings), await t.db.select().from(meetingCalendars)]);
    expect(stored).not.toMatch(/notes nobody|not going|boss|google\.com"|@example/i);
  });

  it('remembers a ticket for every occurrence, or uses it once', async () => {
    await call('PUT', '/me/meetings', file(FILE));
    const [first, second] = (await day()).meetings;
    expect((await choose(first.id, { issueKey: 'app-1', remember: true })).body.meetings[0]).toMatchObject({ issueKey: 'APP-1' });
    expect((await day('2026-12-22')).meetings[0].issueKey).toBe('APP-1');
    await choose(first.id, { issueKey: 'APP-2', remember: false });
    expect([(await day()).meetings[0].issueKey, (await day('2026-12-22')).meetings[0].issueKey]).toEqual(['APP-2', 'APP-1']);
    // Nothing to remember for a meeting that is only once.
    await choose(second.id, { issueKey: 'APP-2', remember: true });
    expect((await call('GET', '/me/meetings')).body.rules).toHaveLength(1);
    expect((await choose(first.id, { issueKey: 'APP-999' })).status).toBe(404);
  });

  it('reads a ticket it does not have from Jira, and says when there is none', async () => {
    await call('PUT', '/me/meetings', file(FILE));
    const [first] = (await day()).meetings;
    const outside = t.site.issues.find((i) => i.key === 'APP-1')!;
    t.site.issues.push({ ...outside, id: '7777', key: 'APP-77', summary: 'Team meetings', assignee: null, sprints: [] });
    t.site.worklogs.set('APP-77', []);
    expect((await call('GET', '/issues?view=search&q=APP-77')).body.issues).toEqual([]);
    expect((await choose(first.id, { issueKey: 'APP-77', remember: true })).body.meetings[0]).toMatchObject({ issueKey: 'APP-77', issueSummary: 'Team meetings' });
    expect((await log('APP-77', first.id)).status).toBe(201);
    expect(await choose(first.id, { issueKey: 'APP-998' })).toMatchObject({ status: 404 });
  });

  it('never logs a meeting they ruled out, until they take it back', async () => {
    await call('PUT', '/me/meetings', file(FILE));
    const [first] = (await day()).meetings;
    await choose(first.id, { never: true });
    expect((await day('2026-12-22')).meetings[0].never).toBe(true);
    const { body } = await call('PUT', `/me/meetings/series/${first.series}`, { never: false });
    expect(body.rules).toEqual([]);
    expect((await day()).meetings[0].never).toBe(false);
  });

  it('takes back “don’t log”, which is not the same as saying no', async () => {
    await call('PUT', '/me/meetings', file(FILE));
    const [first] = (await day()).meetings;
    for (const counted of [false, null, true, null]) expect((await choose(first.id, { counted })).body.meetings[0].counted).toBe(counted);
  });

  it('logs a meeting once, and offers it again when the entry is deleted', async () => {
    await call('PUT', '/me/meetings', file(FILE));
    const [first] = (await day()).meetings;
    // Another start than planned, so only the mark can tell.
    const { status, body } = await log('APP-1', first.id, '10:05');
    expect(status).toBe(201);
    expect((await day()).meetings[0].logged).toEqual({ worklogId: body.worklog.id, key: 'APP-1', minutes: 25 });
    const sent = t.site.jira.callsTo('POST', '/rest/api/3/issue/APP-1/worklog').length;
    expect(await log('APP-1', first.id)).toMatchObject({ status: 409, body: { message: 'This meeting is already logged on APP-1' } });
    expect(t.site.jira.callsTo('POST', '/rest/api/3/issue/APP-1/worklog')).toHaveLength(sent);
    await t.app.inject({ method: 'DELETE', url: `/api/v1/issues/APP-1/worklogs/${body.worklog.id}` });
    expect((await day()).meetings[0].logged).toBeNull();
  });

  it('sees a meeting that was logged by hand', async () => {
    await call('PUT', '/me/meetings', file(FILE));
    const [first] = (await day()).meetings;
    await log('APP-1');
    expect((await day()).meetings[0].logged).toBeNull();
    await choose(first.id, { issueKey: 'APP-1', remember: true });
    expect((await day()).meetings[0].logged).toMatchObject({ key: 'APP-1', minutes: 25 });
  });

  it('writes nothing to Jira for anything but a logged meeting', async () => {
    const before = t.site.jira.calls.filter((c) => c.method !== 'GET').length;
    await call('PUT', '/me/meetings', { ...file(FILE), logging: true });
    const [first] = (await day()).meetings;
    await choose(first.id, { issueKey: 'APP-1', remember: true, counted: true });
    await call('DELETE', '/me/meetings');
    expect(t.site.jira.calls.filter((c) => c.method !== 'GET')).toHaveLength(before);
    expect(await t.db.select().from(writeAudit)).toEqual([]);
  });

  it('asks for a newer file once the last one is old enough', async () => {
    const old = FILE.replaceAll('20261224T050000Z', '20261217T050000Z');
    expect((await call('PUT', '/me/meetings', file(old))).body.calendar.old).toBe(true);
    expect((await call('PUT', '/me/meetings/settings', { remindDays: null })).body.calendar.old).toBe(false);
  });

  it('is nobody else’s to see', async () => {
    await call('PUT', '/me/meetings', file(FILE));
    const other = (await call('POST', '/auth/token', { email: 'other@example.test', apiToken: 'sandbox-token-000', client: 'mobile' })).body.token as string;
    expect((await call('GET', '/me/meetings', undefined, other)).body.calendar).toBeNull();
    expect((await call('GET', `/me/days/${DATE}/meetings`, undefined, other)).body.meetings).toEqual([]);
    const [first] = (await day()).meetings;
    expect((await call('PUT', `/me/meetings/occurrences/${first.id}`, { never: true }, other)).status).toBe(404);
  });

  it('forgets everything when removed', async () => {
    await call('PUT', '/me/meetings', file(FILE));
    const [first] = (await day()).meetings;
    await choose(first.id, { issueKey: 'APP-1', remember: true });
    await choose(first.id, { counted: true });
    expect((await call('DELETE', '/me/meetings')).body).toMatchObject({ calendar: null, rules: [] });
    for (const table of [meetings, meetingMarks, meetingRules, meetingCalendars]) expect(await t.db.select().from(table)).toEqual([]);
  });

  it('reads a private link every half hour, keeps the last answer when it fails, and never shows the link', async () => {
    const LINK = 'https://calendar.example.test/private-0123/basic.ics';
    site.set(LINK, FILE);
    expect((await call('PUT', '/me/meetings', { url: LINK, logging: true })).body.calendar).toMatchObject({ source: 'link', host: 'calendar.example.test', old: false, error: null });
    expect(JSON.stringify([await t.db.select().from(meetingCalendars), (await call('GET', '/me/meetings')).body])).not.toContain('private-0123');

    const scheduler = startScheduler(t.core, { initialDelayMs: 1e8 });
    site.set(LINK, ics(ME, standup('20261221T110000')));
    await scheduler.calendarTick();
    expect((await day()).meetings.map((m: { start: number }) => m.start)).toEqual([660]);
    site.set(LINK, '<html>Sign in</html>');
    await scheduler.calendarTick();
    expect((await day())).toMatchObject({ calendar: { logging: true, error: expect.stringMatching(/web page/) }, meetings: [{ start: 660 }] });
    scheduler.stop();
    expect((await call('PUT', '/me/meetings', { url: 'http://calendar.example.test/x' })).status).toBe(400);
  });
});
