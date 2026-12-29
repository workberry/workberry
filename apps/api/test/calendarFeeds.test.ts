import { calendarDays, calendarFeeds, memberDayOverrides } from '@workberry/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CalendarLinkError, calendarUrl, isInternalAddress } from '../src/calendar/fetch';
import { fullSync } from '../src/services/sync';
import { startScheduler } from '../src/services/scheduler';
import { createTestApp, ME, OTHER } from './helpers';

type TestApp = Awaited<ReturnType<typeof createTestApp>>;

// NOW in the helpers is Thu 24 Dec 2026.
const LINK = 'https://calendar.example.test/me/private-0123.ics';
const TEAM_LINK = 'https://calendar.example.test/holidays.ics';
const day = (date: string, title: string, oof = true) => {
  const next = new Date(Date.parse(date) + 86_400_000).toISOString().slice(0, 10);
  return ['BEGIN:VEVENT', `UID:${date}-${title}`, 'DTSTAMP:20261201T000000Z', `DTSTART;VALUE=DATE:${date.replaceAll('-', '')}`, `DTEND;VALUE=DATE:${next.replaceAll('-', '')}`, `SUMMARY:${title}`, ...(oof ? ['X-MICROSOFT-CDO-BUSYSTATUS:OOF'] : []), 'END:VEVENT'].join('\r\n');
};
const ics = (...events: string[]) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Test//EN', ...events, 'END:VCALENDAR'].join('\r\n');

describe('calendar feeds', () => {
  let t: TestApp;
  /** What each link answers: a file, or the error it fails with. */
  let site: Map<string, string | Error>;
  beforeEach(async () => {
    site = new Map([[LINK, ics(day('2026-12-29', 'Surgery'), day('2026-12-30', 'Half day, surgery follow-up'))]]);
    t = await createTestApp({
      fetchCalendar: async (url) => {
        const answer = site.get(url.href) ?? new CalendarLinkError('The link no longer works.');
        if (answer instanceof Error) throw answer;
        return answer;
      },
    });
  });
  afterEach(() => t.close());

  const call = async (method: 'GET' | 'PUT' | 'POST' | 'DELETE', url: string, payload?: unknown, as?: string) => {
    const response = await t.app.inject({ method, url: `/api/v1${url}`, ...(payload === undefined ? {} : { payload: payload as object }), ...(as ? { headers: { authorization: `Bearer ${as}` } } : {}) });
    return { status: response.statusCode, body: response.json() };
  };
  const signIn = async (email: string) => (await call('POST', '/auth/token', { email, apiToken: 'sandbox-token-000', client: 'mobile' })).body.token as string;
  const connect = (accountId: string | null = ME.accountId, url = LINK, as?: string) => call('PUT', '/team/calendar-feeds', { accountId, url }, as);
  const sync = () => call('POST', '/team/calendar-feeds/sync');
  const leave = async () => ((await call('GET', '/team/time-off')).body as Array<{ date: string; kind: string; source: string }>).map((d) => `${d.date} ${d.kind} ${d.source}`);
  const off = (from: string, kind: string, to = from) => call('PUT', '/team/time-off', { accountId: ME.accountId, from, to, kind });

  it('shows what a link holds before anything is saved', async () => {
    const preview = await call('POST', '/team/calendar-feeds/preview', { accountId: ME.accountId, url: LINK.replace('https', 'webcal') });
    expect(preview).toEqual({ status: 200, body: { host: 'calendar.example.test', days: [{ date: '2026-12-29', kind: 'off', note: null }, { date: '2026-12-30', kind: 'half', note: null }] } });
    expect(await leave()).toEqual([]);
    expect(await t.db.select().from(calendarFeeds)).toHaveLength(0);
  });

  it('brings leave in, follows changes, and lowers capacity', async () => {
    expect((await connect()).body).toMatchObject({ accountId: ME.accountId, host: 'calendar.example.test', error: null, daysAhead: 2 });
    expect(await leave()).toEqual(['2026-12-29 leave calendar', '2026-12-30 half calendar']);

    // Tuesday's leave is cancelled in Workday, Thursday is added.
    site.set(LINK, ics(day('2026-12-30', 'Half day'), day('2026-12-31', 'Annual leave')));
    expect((await sync()).body.feeds[0]).toMatchObject({ error: null, daysAhead: 2 });
    expect(await leave()).toEqual(['2026-12-30 half calendar', '2026-12-31 leave calendar']);

    // Today off: no hours expected, so nothing to be reminded of.
    site.set(LINK, ics(day('2026-12-24', 'Away')));
    await sync();
    expect((await call('GET', '/me/summary')).body.today).toMatchObject({ targetMinutes: 0, status: 'off' });
  });

  it('keeps nothing about why, and the link only encrypted', async () => {
    await connect();
    const stored = JSON.stringify([await t.db.select().from(memberDayOverrides), await t.db.select().from(calendarFeeds)]);
    expect(stored).not.toMatch(/surgery/i);
    expect(stored).not.toContain('private-0123');
    expect(JSON.stringify((await call('GET', '/team/calendar-feeds')).body)).not.toContain('private-0123');
  });

  it('never overrules what was set by hand', async () => {
    await off('2026-12-30', 'leave');
    await off('2026-12-28', 'half');
    await connect();
    expect(await leave()).toEqual(['2026-12-28 half manual', '2026-12-29 leave calendar', '2026-12-30 leave manual']);

    // "At work after all" survives the next checks…
    await off('2026-12-29', 'none', '2026-12-30');
    await sync();
    expect(await leave()).toEqual(['2026-12-28 half manual']);
    // …until the calendar drops the day; leave taken again later counts again.
    site.set(LINK, ics());
    await sync();
    expect(await t.db.select().from(memberDayOverrides)).toHaveLength(1);
    site.set(LINK, ics(day('2026-12-29', 'Leave')));
    await sync();
    expect(await leave()).toEqual(['2026-12-28 half manual', '2026-12-29 leave calendar']);
  });

  it('takes over a day typed in earlier when both say the same, note included', async () => {
    await call('PUT', '/team/time-off', { accountId: ME.accountId, from: '2026-12-29', to: '2026-12-29', kind: 'leave', reason: 'Family visit' });
    await connect();
    await sync();
    expect((await call('GET', '/team/time-off')).body[0]).toMatchObject({ date: '2026-12-29', source: 'calendar', reason: 'Family visit' });
    // So cancelling it in the calendar is enough.
    site.set(LINK, ics());
    await sync();
    expect(await leave()).toEqual([]);
  });

  it('keeps the last known leave when a calendar fails, and recovers', async () => {
    await connect();
    const good = site.get(LINK)!;
    site.set(LINK, new CalendarLinkError('The calendar could not be reached'));
    expect((await sync()).body.feeds[0]).toMatchObject({ error: 'The calendar could not be reached', daysAhead: 2 });
    expect(await leave()).toHaveLength(2);
    site.set(LINK, '<html>Sign in</html>');
    expect((await sync()).body.feeds[0].error).toMatch(/web page/);
    // Our own faults are not shown to people word for word.
    site.set(LINK, new TypeError('x is undefined'));
    expect((await sync()).body.feeds[0].error).toBe('The calendar could not be read');
    site.set(LINK, good);
    expect((await sync()).body.feeds[0].error).toBeNull();
  });

  it('is not saved when the link does not work', async () => {
    for (const url of ['https://calendar.example.test/gone.ics', 'http://calendar.example.test/me.ics', 'https://localhost/me.ics', 'https://192.168.1.5/me.ics', 'nonsense']) {
      expect((await connect(ME.accountId, url)).status).toBe(400);
    }
    expect(await t.db.select().from(calendarFeeds)).toHaveLength(0);
  });

  it('is each person’s own; leads may help, and one link serves one person', async () => {
    await fullSync(t.ctx); // Makes everyone on the board a member.
    const other = await signIn('other@example.test');
    const mine = (await connect()).body;
    expect((await connect(OTHER.accountId)).status).toBe(409);
    site.set('https://calendar.example.test/other.ics', ics(day('2027-01-04', 'Leave')));
    expect((await connect(OTHER.accountId, 'https://calendar.example.test/other.ics', other)).status).toBe(200);
    expect((await connect(ME.accountId, 'https://calendar.example.test/other.ics', other)).status).toBe(403);
    expect((await connect(null, 'https://calendar.example.test/other.ics', other)).status).toBe(403);
    expect((await connect('nobody', TEAM_LINK)).status).toBe(404);
    expect((await call('DELETE', `/team/calendar-feeds/${mine.id}`, undefined, other)).status).toBe(403);
    expect((await call('GET', '/team/calendar-feeds', undefined, other)).body.feeds.map((f: { accountId: string }) => f.accountId)).toEqual([OTHER.accountId]);
    expect((await call('GET', '/team/calendar-feeds')).body.feeds).toHaveLength(2);
  });

  it('takes its days along when disconnected, but not those already past or set by hand', async () => {
    site.set(LINK, ics(day('2026-12-22', 'Leave'), day('2026-12-29', 'Leave')));
    const feed = (await connect()).body;
    await off('2026-12-31', 'leave');
    expect((await call('DELETE', `/team/calendar-feeds/${feed.id}`)).body.feeds).toEqual([]);
    expect(await leave()).toEqual(['2026-12-22 leave calendar', '2026-12-31 leave manual']);
  });

  it('gives the team its holidays by name, which a lead can still change', async () => {
    site.set(TEAM_LINK, ics(day('2026-12-25', 'Christmas', false), day('2027-01-26', 'Republic Day', false)));
    expect((await connect(null, TEAM_LINK)).body).toMatchObject({ accountId: null, daysAhead: 2 });
    // The same link again replaces the first one: a team has one holiday calendar.
    await connect(null, TEAM_LINK);
    expect(await t.db.select().from(calendarFeeds)).toHaveLength(1);
    const days = async () => (await call('GET', '/team/calendar')).body;
    expect(await days()).toEqual([{ date: '2026-12-25', kind: 'holiday', note: 'Christmas' }, { date: '2027-01-26', kind: 'holiday', note: 'Republic Day' }]);

    await call('PUT', '/team/calendar/2026-12-25', { kind: 'holiday' });
    await sync();
    expect(await t.db.select().from(calendarDays)).toHaveLength(2);
    await call('PUT', '/team/calendar/2026-12-25', { kind: 'half' });
    await call('PUT', '/team/calendar/2027-01-26', { kind: 'full' });
    await sync();
    expect(await days()).toEqual([{ date: '2026-12-25', kind: 'half', note: 'Christmas' }]);
    site.set(TEAM_LINK, ics());
    await sync();
    expect(await t.db.select().from(calendarDays)).toHaveLength(1);
  });

  it('is checked by the server on its own', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval'] });
    const scheduler = startScheduler(t.core);
    try {
      await connect();
      site.set(LINK, ics(day('2027-01-05', 'Leave')));
      await scheduler.calendarTick();
      expect(await leave()).toEqual(['2027-01-05 leave calendar']);
    } finally {
      scheduler.stop();
      vi.useRealTimers();
    }
  });

  it('needs APP_SECRET, and says so', async () => {
    const plain = await createTestApp({ env: { APP_SECRET: undefined }, fetchCalendar: async () => ics() });
    const list = await plain.app.inject({ method: 'GET', url: '/api/v1/team/calendar-feeds' });
    expect(list.json()).toEqual({ available: false, feeds: [] });
    const saved = await plain.app.inject({ method: 'PUT', url: '/api/v1/team/calendar-feeds', payload: { accountId: ME.accountId, url: LINK } });
    expect(saved.statusCode).toBe(503);
    await plain.close();
  });

});

describe('which links the server will open', () => {
  it('only public https addresses', () => {
    expect(calendarUrl(' webcal://outlook.office365.com/owa/calendar/x/calendar.ics ').href).toBe('https://outlook.office365.com/owa/calendar/x/calendar.ics');
    for (const link of ['ftp://a.test/x', 'http://a.test/x', 'https://a.test:8443/x', 'https://u:p@a.test/x', 'https://localhost/x', 'https://127.0.0.1/x', 'https://2130706433/x', 'https://[::1]/x', 'https://[fd00::1]/x', 'https://169.254.169.254/latest'])
      expect(() => calendarUrl(link), link).toThrow(CalendarLinkError);
  });

  it('and no address inside a private network, however written', () => {
    for (const address of ['10.1.2.3', '172.20.0.1', '192.168.0.9', '100.100.0.1', '0.0.0.0', '224.0.0.1', '::1', '::ffff:127.0.0.1', 'fe80::1', 'fc00::1', '2002:7f00:1::', 'not-an-address']) expect(isInternalAddress(address), address).toBe(true);
    for (const address of ['8.8.8.8', '52.96.0.1', '172.15.0.1', '2603:1046::1']) expect(isInternalAddress(address), address).toBe(false);
  });
});
