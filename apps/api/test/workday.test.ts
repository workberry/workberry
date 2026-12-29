import { workPunches } from '@workberry/db';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestApp, ME, OTHER, type TestAppOptions } from './helpers';

const ORIGIN = 'https://workberry.example.test';
const DAY = [
  { start: '09:00', end: '13:00' },
  { start: '13:30', end: '16:00' },
  { start: '16:30', end: '18:00' },
];
/** Thursday 10 December 2026 in the team's zone, India. */
const clock = (time: string, date = '2026-12-10') => new Date(`${date}T${time}:00+05:30`);

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
  close = undefined;
});

async function setup(time = '08:30', options: TestAppOptions = {}) {
  const now = clock(time);
  const fetched: string[] = [];
  const t = await createTestApp({
    ...options,
    now,
    fetchImpl: (async (url: string) => {
      fetched.push(String(url));
      throw new Error('nothing here may reach the network');
    }) as unknown as typeof fetch,
  });
  close = t.close;
  const call = async (method: 'GET' | 'PUT' | 'POST' | 'DELETE', url: string, payload?: object, headers: Record<string, string> = {}) => {
    const response = await t.app.inject({ method, url: `/api/v1${url}`, ...(payload ? { payload } : {}), headers: { origin: ORIGIN, ...headers } });
    return { status: response.statusCode, body: response.json() as any };
  };
  return {
    ...t,
    fetched,
    call,
    /** Moves the clock; `now` is shared with the app. */
    at: (next: string, date?: string) => now.setTime(clock(next, date).getTime()),
    get: async () => (await call('GET', '/me/workday')).body,
    usual: (windows: object[] = DAY, notify = true) => call('PUT', '/me/workday/usual', { windows, notify }),
    today: (windows: object[] | null) => call('PUT', '/me/workday/today', { windows }),
    punch: (kind: string, time?: string) => call('POST', '/me/workday/punches', { kind, ...(time ? { time } : {}) }),
    undo: () => call('DELETE', '/me/workday/punches/last'),
  };
}

describe('setting up a day', () => {
  it('starts with nothing to follow or announce', async () => {
    const t = await setup();
    expect(await t.get()).toMatchObject({ date: '2026-12-10', now: '08:30', usual: [], windows: [], own: false, off: null, day: null, lastPunch: null, reminders: [], clockUrl: 'https://clock.example.test' });
  });

  it('saves the usual day in order and follows it', async () => {
    const t = await setup();
    const { status, body } = await t.usual([DAY[2]!, DAY[0]!, DAY[1]!]);
    expect(status).toBe(200);
    expect(body).toMatchObject({ usual: DAY, windows: DAY, notify: true, own: false, day: { due: null, finish: '18:00', targetMinutes: 480 } });
    expect(await t.get()).toEqual(body);
  });

  it('saves short and long days too, and says what is unusual about them', async () => {
    const t = await setup();
    const short = DAY.slice(0, 2);
    expect((await t.usual(short)).body).toMatchObject({ usual: short, day: { targetMinutes: 390, finish: '16:00' } });
    const long = [{ start: '08:00', end: '12:00' }, { start: '14:00', end: '18:00' }];
    expect((await t.usual(long)).body).toMatchObject({ usual: long, day: { targetMinutes: 480, finish: '18:00' } });
  });

  it('refuses windows that cannot be followed, and keeps the saved day', async () => {
    const t = await setup();
    await t.usual();
    const refused = async (windows: object[]) => {
      const { status, body } = await t.usual(windows);
      expect(status).toBe(400);
      return body.message as string;
    };
    expect(await refused([{ start: '09:00', end: '14:00' }, { start: '13:30', end: '16:30' }])).toBe('Overlaps 13:30 to 16:30.');
    expect(await refused([{ start: '25:00', end: '14:00' }])).toMatch(/pattern/);
    expect((await t.get()).usual).toEqual(DAY);
  });

  it('can be turned off', async () => {
    const t = await setup();
    await t.usual();
    expect((await t.usual([])).body).toMatchObject({ usual: [], day: null, reminders: [] });
  });

  it('is off for today too when today had times of its own', async () => {
    const t = await setup();
    await t.usual();
    await t.today([{ start: '10:00', end: '12:00' }]);
    expect((await t.usual([])).body).toMatchObject({ usual: [], windows: [], own: false, day: null, reminders: [] });
  });

  it('takes other times for one day only, short ones included', async () => {
    const t = await setup();
    await t.usual();
    const short = [{ start: '10:00', end: '12:00' }];
    expect((await t.today(short)).body).toMatchObject({ own: true, windows: short, usual: DAY, day: { targetMinutes: 120, finish: '12:00' } });
    expect((await t.today([{ start: '10:00', end: '09:00' }])).status).toBe(400);
    expect((await t.today([])).status).toBe(400);
    t.at('08:30', '2026-12-11');
    expect(await t.get()).toMatchObject({ own: false, windows: DAY });
    t.at('08:30');
    expect((await t.today(null)).body).toMatchObject({ own: false, windows: DAY });
  });

  it('belongs to one person', async () => {
    const t = await setup();
    await t.usual();
    t.at('09:05');
    await t.punch('in');
    const session = await t.call('POST', '/auth/token', { email: 'other@example.test', apiToken: 'other-token-000', client: 'mobile' });
    const theirs = await t.call('GET', '/me/workday', undefined, { authorization: `Bearer ${session.body.token}` });
    if (theirs.status === 200) expect(theirs.body).toMatchObject({ usual: [], day: null, lastPunch: null });
    else expect(theirs.body.details).toMatchObject({ code: 'no_team' });
    expect(OTHER.accountId).not.toBe(ME.accountId);
  });
});

describe('days off', () => {
  it('has nothing due on leave, a holiday or a weekend', async () => {
    const t = await setup('09:30');
    await t.usual();
    await t.call('PUT', '/team/time-off', { accountId: ME.accountId, from: '2026-12-10', to: '2026-12-10', kind: 'leave' });
    expect(await t.get()).toMatchObject({ off: 'leave', windows: [], day: null });
    await t.call('PUT', '/team/calendar/2026-12-11', { kind: 'holiday' });
    t.at('09:30', '2026-12-11');
    expect(await t.get()).toMatchObject({ off: 'holiday', day: null });
    t.at('09:30', '2026-12-12');
    expect(await t.get()).toMatchObject({ off: 'weekend', day: null });
    expect((await t.punch('in')).status).toBe(409);
  });

  it('follows times set for a weekend, but never over leave', async () => {
    const t = await setup('09:30');
    await t.usual();
    t.at('09:30', '2026-12-12');
    expect((await t.today([{ start: '09:00', end: '11:00' }])).body).toMatchObject({ off: null, own: true, day: { due: { kind: 'in' } } });
    t.at('09:30');
    await t.today([{ start: '09:00', end: '11:00' }]);
    await t.call('PUT', '/team/time-off', { accountId: ME.accountId, from: '2026-12-10', to: '2026-12-10', kind: 'leave' });
    expect(await t.get()).toMatchObject({ off: 'leave', own: false, day: null });
  });

  it('flags a half day and keeps announcing', async () => {
    const t = await setup('09:30');
    await t.usual();
    await t.call('PUT', '/team/time-off', { accountId: ME.accountId, from: '2026-12-10', to: '2026-12-10', kind: 'half' });
    expect(await t.get()).toMatchObject({ half: true, off: null, day: { due: { kind: 'in', time: '09:00' } } });
  });

  it('also follows the day of someone with no hours of their own', async () => {
    const t = await setup('09:30');
    await t.usual();
    await t.call('PATCH' as 'PUT', `/team/members/${ME.accountId}`, { dailyTargetMinutes: 0 });
    expect(await t.get()).toMatchObject({ off: null, day: { due: { kind: 'in' } } });
  });
});

describe('marking punches', () => {
  it('follows a whole day, late start included, without touching the network or Jira', async () => {
    const t = await setup();
    await t.usual();
    t.at('09:12');
    expect((await t.get()).day.due).toMatchObject({ kind: 'in', time: '09:00' });
    expect((await t.punch('in')).body).toMatchObject({ day: { working: true, sure: true, since: '09:12', due: null, finish: '18:12' }, lastPunch: { kind: 'in', time: '09:12' } });
    for (const [time, kind] of [['13:00', 'out'], ['13:30', 'in'], ['16:00', 'out'], ['16:30', 'in']] as const) {
      t.at(time);
      expect((await t.get()).day.due).toMatchObject({ kind });
      expect((await t.punch(kind)).status).toBe(200);
    }
    t.at('18:11');
    expect((await t.get()).day.due).toBeNull();
    t.at('18:12');
    expect((await t.punch('out')).body.day).toMatchObject({ over: true, workedMinutes: 480, due: null });
    expect(t.fetched).toEqual([]);
    expect([...t.site.worklogs.values()].flat().filter((w) => w.author?.accountId === ME.accountId && w.started.startsWith('2026-12-10T09:12'))).toEqual([]);
  });

  it('takes a punch made earlier, but not one to come or before the last', async () => {
    const t = await setup('13:20');
    await t.usual();
    expect((await t.punch('in', '09:05')).body.day).toMatchObject({ since: '09:05', due: { kind: 'out', time: '13:00' } });
    expect((await t.punch('out', '13:30')).body).toMatchObject({ statusCode: 400, message: '13:30 is still to come' });
    expect((await t.punch('out', '08:00')).body).toMatchObject({ statusCode: 409, message: 'You already marked a check-in at 09:05' });
    expect((await t.punch('out', '13:00')).status).toBe(200);
  });

  it('counts two taps at once as one', async () => {
    const t = await setup('09:00');
    await t.usual();
    const answers = await Promise.all([t.punch('in'), t.punch('in'), t.punch('in')]);
    expect(answers.map((a) => a.status).sort()).toEqual([200, 409, 409]);
    expect(answers.find((a) => a.status === 409)!.body.message).toBe('You are already checked in, since 09:00');
    expect(await t.db.select().from(workPunches)).toHaveLength(1);
  });

  it('refuses a check-out before any check-in was due', async () => {
    const t = await setup('08:30');
    await t.usual();
    expect((await t.punch('out')).body).toMatchObject({ statusCode: 409, message: 'You are not checked in' });
  });

  it('takes the last punch back', async () => {
    const t = await setup('09:00');
    await t.usual();
    expect((await t.undo()).status).toBe(404);
    await t.punch('in');
    expect((await t.undo()).body).toMatchObject({ lastPunch: null, day: { due: { kind: 'in' }, working: false } });
  });

  it('keeps the punches when the times of the day change', async () => {
    const t = await setup('09:00');
    await t.usual();
    await t.punch('in');
    const { body } = await t.today([{ start: '09:00', end: '12:00' }, { start: '13:00', end: '18:00' }]);
    expect(body.day.steps.map((s: any) => `${s.state} ${s.kind} ${s.time}`)).toEqual(['marked in 09:00', 'planned out 12:00', 'planned in 13:00', 'planned out 18:00']);
  });

  it('refuses another website', async () => {
    const t = await setup('09:00');
    await t.usual();
    expect((await t.call('POST', '/me/workday/punches', { kind: 'in' }, { origin: 'https://evil.example' })).status).toBe(403);
  });
});

describe('what a phone announces', () => {
  it('lists a week ahead without days off, at the right instants', async () => {
    const t = await setup('13:10');
    await t.usual();
    await t.call('PUT', '/team/time-off', { accountId: ME.accountId, from: '2026-12-14', to: '2026-12-14', kind: 'leave' });
    const { reminders } = await t.get();
    expect(reminders[0]).toEqual({ at: '2026-12-10T08:00:00.000Z', date: '2026-12-10', time: '13:30', kind: 'in' });
    // Thursday's rest, Friday, no weekend, no leave on Monday, then Tuesday and Wednesday.
    expect([...new Set(reminders.map((r: any) => r.date))]).toEqual(['2026-12-10', '2026-12-11', '2026-12-15', '2026-12-16']);
    expect(reminders).toHaveLength(4 + 18);
    expect(reminders.every((r: any, i: number) => i === 0 || reminders[i - 1].at < r.at)).toBe(true);
  });

  it('follows the finish as it moves, and goes quiet when turned off', async () => {
    const t = await setup('16:45');
    await t.usual();
    await t.punch('in', '16:40');
    expect((await t.get()).reminders[0]).toMatchObject({ date: '2026-12-10', time: '18:10', kind: 'out' });
    expect((await t.usual(DAY, false)).body).toMatchObject({ notify: false, reminders: [], day: { working: true } });
  });
});
