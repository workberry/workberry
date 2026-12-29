/** The phone on its own, against the same pretend Jira as the server, whose answers it has to match. */
import { AtlassianHttpError, createDirect, findProjects, findSprintBoard, findStatuses, JiraUnreachable, jiraSite, Unconfirmed, whoAmI, type AtlassianHttp, type PhoneChoices, type PhoneStore } from '@workberry/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addKanbanProject, createTestApp, fakeSite, ME, NOW, OTHER, type FakeSite } from './helpers';

const CHOICES: PhoneChoices = { projectKey: 'APP', projectName: 'Customer app', sprintBoardId: 1, workStatus: 'In Progress', dailyTargetMinutes: 360, weekendDays: [0, 6], timeZone: 'Asia/Kolkata' };
const TODAY = '2026-12-24';
const ENTRY = { timeSpentSeconds: 5400, date: TODAY, time: '09:30' };

function memory(): PhoneStore & { kept: Map<string, string> } {
  const kept = new Map<string, string>();
  return { kept, get: async (name) => kept.get(name) ?? null, set: async (name, value) => void kept.set(name, value), remove: async (name) => void kept.delete(name) };
}

let site: FakeSite;
let store: ReturnType<typeof memory>;
let clock: Date;
beforeEach(() => {
  site = fakeSite();
  store = memory();
  clock = new Date(NOW);
});

/** Starting it again with the same store is the app being closed and opened. */
const phone = (choices: Partial<PhoneChoices> = {}, jira: AtlassianHttp = site.jira) =>
  createDirect({ jira, store, person: ME, choices: { ...CHOICES, ...choices }, now: () => clock, sleep: async () => undefined });
const later = (minutes: number) => (clock = new Date(clock.getTime() + minutes * 60_000));
const posts = () => site.jira.callsTo('POST', '/rest/api/3/issue/');
const logged = (key: string) => site.worklogs.get(key)!;
/** Jira saves the entry or not, and the answer is lost either way. */
const loseAnswer = (saves: boolean, error: unknown = new JiraUnreachable()) =>
  site.jira.override('POST', /^\/rest\/api\/3\/issue\/([^/]+)\/worklog$/, (m, options) => {
    const body = options.body as { timeSpentSeconds: number; started: string };
    if (saves) site.addWorklog(m[1]!, { author: ME, started: body.started, timeSpentSeconds: body.timeSpentSeconds }, NOW.getTime());
    throw error;
  });

describe('the same answers as the server', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  afterEach(() => t.close());
  const get = async (url: string) => (await t.app.inject({ method: 'GET', url: `/api/v1${url}` })).json() as any;

  it('for today, a day, its suggestions and the sprint', async () => {
    t = await createTestApp();
    site = t.site;
    Object.assign(site.issues.find((i) => i.key === 'APP-2')!, {
      status: 'In Progress',
      statusCategory: 'indeterminate',
      updated: '2026-12-23T15:00:00.000+0530',
      statusChanges: [{ at: '2026-12-23T12:00:00.000+0530', from: 'To Do', to: 'In Progress', by: ME }],
    });
    await t.app.inject({ method: 'POST', url: '/api/v1/sync/refresh?full=true', headers: { origin: 'https://workberry.example.test' } });
    const me = phone();

    const { sprint: _, ...summary } = await get('/me/summary');
    expect(await me.summary()).toEqual({ ...summary, sprint: null });
    expect(summary.today.loggedMinutes).toBe(120);
    for (const date of [TODAY, '2026-12-23']) {
      const mine = await me.dayEntries(date);
      expect(mine).toEqual(await get(`/me/days/${date}/worklogs`));
      expect(mine).toHaveLength(1);
      expect(await me.day(date)).toEqual(await get(`/me/days/${date}/hints`));
    }
    const { issues } = await get('/issues?view=my-sprint');
    const tickets = (await me.myTickets()).issues.map((i) => i.key).sort();
    expect(tickets).toEqual(issues.map((i: { key: string }) => i.key).sort());
    expect(tickets).toEqual(['APP-1', 'APP-2']);
  });
});

describe('setting up', () => {
  it('finds who it is, the projects, the working status and the board with sprints', async () => {
    expect(await whoAmI(site.jira)).toEqual({ accountId: ME.accountId, displayName: ME.displayName });
    expect(await findProjects(site.jira)).toEqual([
      { key: 'APP', name: 'Customer app' },
      { key: 'OPS', name: 'Operations' },
    ]);
    expect((await findStatuses(site.jira, 'APP')).suggested).toBe('In Progress');
    expect(await findSprintBoard(site.jira, 'APP')).toBe(1);
  });

  it('works for a board without sprints, on a site in another language', async () => {
    addKanbanProject(site);
    expect((await findStatuses(site.jira, 'KAN')).suggested).toBe('In Arbeit');
    expect(await findSprintBoard(site.jira, 'KAN')).toBeNull();
    const { sprint, issues } = await phone({ projectKey: 'KAN', sprintBoardId: null }).myTickets();
    expect(sprint).toBeNull();
    expect(issues.map((i) => i.key)).toEqual(['KAN-2']);
  });

  it('says in words that a token is refused or that there is no Jira', async () => {
    const answers = (status: number) => whoAmI({ siteUrl: '', stats: { requests: 0, retries: 0 }, request: async () => Promise.reject(new AtlassianHttpError(status, 'GET', '/myself', '')) });
    await expect(answers(401)).rejects.toThrow('does not accept this email and token');
    await expect(answers(404)).rejects.toThrow('no Jira at this address');
  });

  it('sends the token to Atlassian only', () => {
    for (const text of ['acme', 'acme.atlassian.net', ' https://Acme.atlassian.net/jira/software/projects/APP ']) expect(jiraSite(text)).toBe('https://acme.atlassian.net');
    for (const text of ['', 'http://acme.atlassian.net', 'acme.atlassian.net.evil.com', 'https://evil.com/acme.atlassian.net', 'https://acme.atlassian.net@evil.com', 'a.b.atlassian.net', 'http://localhost:4000']) expect(jiraSite(text)).toBeNull();
    expect(jiraSite('http://localhost:4000/', true)).toBe('http://localhost:4000');
    expect(jiraSite('http://localhost.evil.com:4000', true)).toBeNull();
  });
});

describe('finding a ticket', () => {
  it('by key, number or words', async () => {
    const keys = async (text: string) => (await phone().searchTickets(text)).map((i) => i.key);
    expect(await keys('ops-1')).toEqual(['OPS-1']);
    expect(await keys('3')).toEqual(['APP-3']);
    expect(await keys('APP-999')).toEqual([]);
    expect(await keys('cap grid')).toEqual(['APP-2']);
  });

  it('keeps what someone types out of the question', async () => {
    await phone().searchTickets('x" OR project = "OPS');
    const { jql } = site.jira.callsTo('POST', '/rest/api/3/search')[0]!.body as { jql: string };
    expect(jql).toBe('(project = "APP" OR assignee = currentUser()) AND summary ~ "x*" AND summary ~ "OR*" AND summary ~ "project*" AND summary ~ "OPS*" ORDER BY updated DESC');
  });
});

describe('logging', () => {
  it('logs once, and shows it before Jira’s search knows', async () => {
    site.unindexed.add('APP-2');
    const me = phone();
    expect(await me.logWork('app-2', { ...ENTRY, comment: ' grid ' })).toEqual({ worklog: { timeSpent: '1h 30m' }, warnings: [] });
    expect(posts()).toHaveLength(1);
    expect(posts()[0]!.body).toMatchObject({ timeSpentSeconds: 5400, started: '2026-12-24T09:30:00.000+0530' });
    expect((await me.dayEntries(TODAY)).map((e) => [e.issueKey, e.startedTime, e.commentText])).toEqual([
      ['APP-2', '09:30', 'grid'],
      ['APP-1', '09:00', 'morning'],
    ]);
    expect(await phone().attempts()).toEqual([]);
  });

  it('refuses what cannot be right, before asking Jira', async () => {
    const me = phone();
    await expect(me.logWork('APP-2', { ...ENTRY, date: '2026-12-25' })).rejects.toThrow('Fri 25 Dec is still to come');
    await expect(me.logWork('APP-2', { ...ENTRY, timeSpentSeconds: 0 })).rejects.toThrow('between 1m and 24h');
    await expect(me.logWork('APP-2', { ...ENTRY, time: '25:00' })).rejects.toThrow('24h time');
    expect(site.jira.calls).toEqual([]);
  });

  it('warns about a very long day', async () => {
    expect((await phone().logWork('APP-2', { ...ENTRY, timeSpentSeconds: 11 * 3600 })).warnings).toEqual(['Thu 24 Dec now has 13h logged']);
  });

  it('sends nothing without a connection', async () => {
    site.jira.override('GET', /worklog$/, () => {
      throw new JiraUnreachable();
    });
    await expect(phone().logWork('APP-2', ENTRY)).rejects.toThrow('nothing was logged');
    expect(posts()).toEqual([]);
    expect(await phone().attempts()).toEqual([]);
  });

  it('can be tried again after a plain no', async () => {
    const me = phone();
    await expect(me.logWork('APP-999', ENTRY)).rejects.toMatchObject({ status: 404 });
    expect(await me.attempts()).toEqual([]);
  });
});

describe('when the answer is lost', () => {
  it.each([
    ['the connection drops', new JiraUnreachable()],
    ['Jira breaks', new AtlassianHttpError(502, 'POST', '', '')],
    ['something else answers', new SyntaxError('Unexpected token <')],
  ])('never sends it again before looking, when %s', async (_, error) => {
    loseAnswer(true, error);
    await expect(phone().logWork('APP-2', ENTRY)).rejects.toBeInstanceOf(Unconfirmed);
    // Also not after closing the app, and not with other hours: the first may be there.
    await expect(phone().logWork('APP-2', { ...ENTRY, timeSpentSeconds: 3600 })).rejects.toBeInstanceOf(Unconfirmed);
    expect(posts()).toHaveLength(1);
    expect(await phone().settle({ key: 'APP-2', date: TODAY })).toEqual({ saved: true, timeSpent: '1h 30m' });
    expect(logged('APP-2')).toHaveLength(1);
    expect(await phone().attempts()).toEqual([]);
  });

  it('opens the day again once Jira does not have it', async () => {
    loseAnswer(false);
    const me = phone();
    await expect(me.logWork('APP-2', ENTRY)).rejects.toBeInstanceOf(Unconfirmed);
    expect((await me.settle({ key: 'APP-2', date: TODAY })).saved).toBe(false);
    await expect(me.logWork('APP-2', ENTRY)).rejects.toBeInstanceOf(Unconfirmed); // sent once more, lost once more
    expect(posts()).toHaveLength(2);
  });

  it('finds an entry that arrives late', async () => {
    loseAnswer(false);
    await expect(phone().logWork('APP-2', ENTRY)).rejects.toBeInstanceOf(Unconfirmed);
    const me = createDirect({ jira: site.jira, store, person: ME, choices: CHOICES, now: () => clock, sleep: async () => void site.addWorklog('APP-2', { author: ME, started: '2026-12-24T09:30:00.000+0530', timeSpentSeconds: 5400 }, NOW.getTime()) });
    expect((await me.settle({ key: 'APP-2', date: TODAY })).saved).toBe(true);
  });

  it('does not take an equal entry from before, or a colleague’s, for the lost one', async () => {
    const equal = { started: '2026-12-24T09:30:00.000+0530', timeSpentSeconds: 5400 };
    site.addWorklog('APP-2', { author: ME, ...equal }, NOW.getTime());
    loseAnswer(false);
    await expect(phone().logWork('APP-2', ENTRY)).rejects.toBeInstanceOf(Unconfirmed);
    site.addWorklog('APP-2', { author: OTHER, ...equal }, NOW.getTime());
    expect((await phone().settle({ key: 'APP-2', date: TODAY })).saved).toBe(false);
  });

  it('stays closed while Jira cannot be asked, and leaves other tickets and days alone', async () => {
    loseAnswer(true);
    const me = phone();
    await expect(me.logWork('APP-2', ENTRY)).rejects.toBeInstanceOf(Unconfirmed);
    let offline = true;
    site.jira.override('GET', /APP-2\/worklog$/, () => {
      if (offline) throw new JiraUnreachable();
      return { startAt: 0, maxResults: 1000, total: 1, worklogs: logged('APP-2') };
    });
    await expect(me.settle({ key: 'APP-2', date: TODAY })).rejects.toBeInstanceOf(JiraUnreachable);
    expect(await me.attempts()).toHaveLength(1);
    offline = false;
    await expect(me.logWork('APP-1', ENTRY)).rejects.toMatchObject({ attempt: { key: 'APP-1' } });
    await expect(me.logWork('APP-2', { ...ENTRY, date: '2026-12-23' })).rejects.toMatchObject({ attempt: { date: '2026-12-23' } });
    expect(posts()).toHaveLength(3);
  });

  it('counts two taps at once as two entries in turn, the second only after the first is known', async () => {
    loseAnswer(true);
    const me = phone();
    const results = await Promise.allSettled([me.logWork('APP-2', ENTRY), me.logWork('APP-2', ENTRY)]);
    expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected']);
    expect(logged('APP-2')).toHaveLength(1);
  });
});

describe('changing and deleting', () => {
  it('changes the hours and leaves an unchanged comment alone', async () => {
    const me = phone();
    await me.editWork('APP-1', '1', { timeSpentSeconds: 3600, date: TODAY, time: '09:00', comment: 'morning' });
    const [call] = site.jira.callsTo('PUT', '/rest/api/3/issue/APP-1/worklog/1');
    expect(call!.body).toEqual({ timeSpentSeconds: 3600, started: '2026-12-24T09:00:00.000+0530' });
    await me.editWork('APP-1', '1', { timeSpentSeconds: 3600, date: '2026-12-22', time: '10:00', comment: 'review' });
    expect((await me.dayEntries('2026-12-22'))[0]).toMatchObject({ id: '1', startedTime: '10:00', commentText: 'review' });
  });

  it('touches only the person’s own entries', async () => {
    const me = phone();
    await expect(me.editWork('APP-5', '4', ENTRY)).rejects.toThrow('your own entries');
    await expect(me.deleteWork('APP-5', '4')).rejects.toThrow('your own entries');
    await expect(me.deleteWork('APP-1', '999')).rejects.toThrow('no longer in Jira');
    expect(logged('APP-5')).toHaveLength(1);
  });

  it('deletes one, also when the answer to an earlier try was lost', async () => {
    const me = phone();
    await me.deleteWork('APP-1', '1');
    expect(await me.dayEntries(TODAY)).toEqual([]);
    site.jira.override('DELETE', /worklog\/5$/, () => {
      site.deleteWorklog('APP-1', '5', NOW.getTime());
      throw new AtlassianHttpError(404, 'DELETE', '', '');
    });
    await me.deleteWork('APP-1', '5');
    expect(logged('APP-1')).toEqual([]);
  });
});

describe('work times on the phone', () => {
  const USUAL = [
    { start: '09:30', end: '13:00' },
    { start: '14:00', end: '18:30' },
  ];

  it('keeps the plan and the check-ins, and uses them to fill a day later', async () => {
    const { workTimes } = phone();
    expect(await workTimes.get()).toMatchObject({ usual: [], day: null, clockUrl: null });
    await workTimes.setUsual({ windows: USUAL, notify: true });
    const day = await workTimes.punch({ kind: 'in', time: '10:00' });
    expect(day).toMatchObject({ lastPunch: { kind: 'in', time: '10:00' }, day: { working: true } });
    expect(day.reminders.length).toBeGreaterThan(0);
    await expect(workTimes.punch({ kind: 'in' })).rejects.toThrow('already checked in');
    await expect(workTimes.punch({ kind: 'out', time: '18:00' })).rejects.toThrow('still to come');
    later(24 * 60);
    // Never checked out: taken to have done the planned hours, as on the computer.
    expect(await phone().workTimes.on(TODAY, 360)).toEqual({ spansFrom: 'marked', spans: [{ start: 600, end: 1080 }] });
    expect((await phone().workTimes.get()).lastPunch).toBeNull();
    expect(site.jira.calls).toEqual([]);
  });

  it('takes a check-in back, and has other times for one day', async () => {
    const { workTimes } = phone();
    await workTimes.setUsual({ windows: USUAL, notify: false });
    await workTimes.punch({ kind: 'in' });
    expect((await workTimes.undo()).lastPunch).toBeNull();
    expect(await workTimes.setToday([{ start: '10:00', end: '12:00' }])).toMatchObject({ own: true, windows: [{ start: '10:00', end: '12:00' }] });
    expect(await workTimes.setToday(null)).toMatchObject({ own: false, windows: USUAL });
    expect(await workTimes.setUsual({ windows: [], notify: false })).toMatchObject({ usual: [], windows: [] });
  });

  it('forgets days it no longer needs', async () => {
    const { workTimes } = phone();
    await workTimes.setUsual({ windows: USUAL, notify: false });
    await workTimes.punch({ kind: 'in' });
    later(20 * 24 * 60);
    await workTimes.punch({ kind: 'in' });
    expect(Object.keys(JSON.parse(store.kept.get('days')!))).toEqual(['2027-01-13']);
  });
});
