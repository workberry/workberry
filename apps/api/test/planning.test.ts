import { AtlassianHttpError } from '@workberry/core';
import { issues, memberDayOverrides, writeAudit } from '@workberry/db';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fullSync, incrementalSync, mirroredSprintIds } from '../src/services/sync';
import { createTestApp, ME, OTHER, POINTS_FIELD, SPRINTS, START_DATE_FIELD, THIRD, type FakeIssue } from './helpers';

type TestApp = Awaited<ReturnType<typeof createTestApp>>;

const FUTURE = [17, 18, 19, 20].map((id) => ({ id, name: `Orbit-${id}`, state: 'future' as const, originBoardId: 1 }));
const s16 = { id: 16, name: 'Orbit-16', state: 'active' };
const s17 = { id: 17, name: 'Orbit-17', state: 'future' };

const issue = (n: number, patch: Partial<FakeIssue>): FakeIssue => ({
  id: String(1000 + n),
  key: `APP-${n}`,
  summary: `Ticket ${n}`,
  status: 'To Do',
  statusCategory: 'new',
  type: 'Story',
  assignee: null,
  sprints: [],
  updated: '2026-12-22T10:00:00.000+0530',
  ...patch,
});

async function planningApp(): Promise<TestApp> {
  const t = await createTestApp();
  t.site.jira.override('GET', /^\/rest\/agile\/1\.0\/board\/1\/sprint$/, () => ({ values: [...SPRINTS, ...FUTURE], startAt: 0, maxResults: 50, isLast: true }));
  const add = (item: FakeIssue) => {
    t.site.issues.push(item);
    t.site.worklogs.set(item.key, []);
  };
  add(issue(50, { type: 'Initiative', summary: 'Platform' }));
  add(issue(40, { type: 'Epic', summary: 'Reliability', parentKey: 'APP-50' }));
  add(issue(20, { type: 'Sub-task', assignee: OTHER, parentKey: 'APP-5', sprints: [s16], storyPoints: 3, dueDate: '2026-12-29' }));
  add(issue(21, { assignee: OTHER, sprints: [s17], pointEstimate: 5, startDate: '2027-01-08' }));
  add(issue(22, { assignee: THIRD, sprints: [], summary: 'Open, in no sprint' }));
  add(issue(23, { assignee: THIRD, sprints: [], status: 'Done', statusCategory: 'done', summary: 'Old and done' }));
  Object.assign(t.site.issues.find((i) => i.key === 'APP-1')!, { parentKey: 'APP-40', storyPoints: 4, estimateSeconds: 7200 });
  Object.assign(t.site.issues.find((i) => i.key === 'APP-5')!, { parentKey: 'APP-40', storyPoints: 8 });
  Object.assign(t.site.issues.find((i) => i.key === 'APP-3')!, { categoryChangedAt: '2026-12-18T22:00:00.000Z' });
  return t;
}

describe('planning', () => {
  let t: TestApp;
  beforeEach(async () => {
    t = await planningApp();
    await fullSync(t.ctx);
  });
  afterEach(() => t.close());

  const call = async (method: 'GET' | 'PUT' | 'POST', url: string, payload?: unknown, as?: string) => {
    const response = await t.app.inject({ method, url: `/api/v1${url}`, ...(payload === undefined ? {} : { payload: payload as object }), ...(as ? { headers: { authorization: `Bearer ${as}` } } : {}) });
    return { status: response.statusCode, body: response.json() };
  };
  const signIn = async (email: string) => (await call('POST', '/auth/token', { email, apiToken: 'sandbox-token-000', client: 'mobile' })).body.token as string;
  const core = (members: unknown[], as?: string) => call('PUT', '/team/core', { members }, as);
  const developers = [
    { accountId: ME.accountId, job: 'developer' },
    { accountId: OTHER.accountId, job: 'developer' },
  ];

  describe('sync', () => {
    it('mirrors points, dates and the date a ticket was finished', async () => {
      const row = async (key: string) => (await t.db.select().from(issues).where(eq(issues.key, key)))[0]!;
      expect(await row('APP-1')).toMatchObject({ storyPoints: 4, originalEstimateSeconds: 7200, hierarchyLevel: 0, parentKey: 'APP-40', doneAt: null });
      expect(await row('APP-20')).toMatchObject({ storyPoints: 3, dueDate: '2026-12-29', hierarchyLevel: -1 });
      // Team-managed points, and Jira's own start date rather than a lookalike field.
      expect(await row('APP-21')).toMatchObject({ storyPoints: 5, startDate: '2027-01-08' });
      expect((await row('APP-3')).doneAt?.toISOString()).toBe('2026-12-18T22:00:00.000Z');
    });

    it('covers the next three sprints and pulls the epics above their tickets', async () => {
      expect(mirroredSprintIds([...SPRINTS, ...FUTURE])).toEqual([16, 15, 17, 18, 19]);
      const cached = (await t.db.select({ key: issues.key, level: issues.hierarchyLevel }).from(issues)).filter((r) => r.level > 0);
      expect(cached.sort((a, b) => a.level - b.level)).toEqual([
        { key: 'APP-40', level: 1 },
        { key: 'APP-50', level: 2 },
      ]);
    });

    it("adds the core team's open tickets, and only those, once the team is chosen", async () => {
      const cached = async () => (await t.db.select({ key: issues.key }).from(issues)).map((r) => r.key);
      expect(await cached()).not.toContain('APP-22');
      await t.ctx.db.insert((await import('@workberry/db')).users).values({ id: THIRD.accountId, displayName: THIRD.displayName }).onConflictDoNothing();
      await t.ctx.db.insert((await import('@workberry/db')).teamMembers).values({ teamId: t.ctx.teamId, userId: THIRD.accountId }).onConflictDoNothing();
      expect((await core([{ accountId: THIRD.accountId, job: 'developer' }])).status).toBe(200);
      await fullSync(t.ctx);
      expect(await cached()).toContain('APP-22');
      expect(await cached()).not.toContain('APP-23');
      // Another team's project stays out even for the same person.
      expect(await cached()).not.toContain('OPS-2');
    });

    it('goes on when a parent cannot be read', async () => {
      t.site.issues.find((i) => i.key === 'APP-2')!.parentKey = 'HIDDEN-1';
      await expect(fullSync(t.ctx)).resolves.toMatchObject({ kind: 'full' });
      const plan = (await call('GET', '/plan')).body;
      expect(plan.issues.find((i: { key: string }) => i.key === 'APP-2').parentKey).toBe('HIDDEN-1');
    });

    it('records when a ticket is finished from Workberry itself', async () => {
      await call('PUT', '/settings', {});
      t.site.issues.find((i) => i.key === 'APP-1')!.status = 'QA Testing';
      t.site.recentlyUpdatedIssueIds.add('1001');
      await incrementalSync(t.ctx);
      const moved = await call('POST', '/transitions/execute', { keys: ['APP-1'], target: 'Done' });
      expect(moved.body[0].ok).toBe(true);
      expect((await t.db.select().from(issues).where(eq(issues.key, 'APP-1')))[0]!.doneAt).not.toBeNull();
    });
  });

  describe('core team', () => {
    it('gives each person a colour and keeps it when the team changes', async () => {
      const first = await core(developers);
      const colors = (body: Array<{ accountId: string; color: string | null; inCore: boolean }>) =>
        Object.fromEntries(body.filter((m) => m.inCore).map((m) => [m.accountId, m.color]));
      expect(colors(first.body)).toEqual({ [ME.accountId]: 'blue', [OTHER.accountId]: 'orange' });
      const second = await core([{ accountId: OTHER.accountId, job: 'lead' }]);
      expect(colors(second.body)).toEqual({ [OTHER.accountId]: 'orange' });
      // Taking someone's colour on purpose moves the other person to a free one.
      const third = await core([{ ...developers[0], color: 'orange' }, developers[1]]);
      expect(colors(third.body)).toEqual({ [ME.accountId]: 'orange', [OTHER.accountId]: 'blue' });
    });

    it('takes data engineers, and lists people by job', async () => {
      const { users, teamMembers } = await import('@workberry/db');
      await t.db.insert(users).values({ id: THIRD.accountId, displayName: THIRD.displayName }).onConflictDoNothing();
      await t.db.insert(teamMembers).values({ teamId: t.ctx.teamId, userId: THIRD.accountId }).onConflictDoNothing();
      const saved = await core([{ accountId: OTHER.accountId, job: 'lead' }, { accountId: ME.accountId, job: 'data_engineer' }, { accountId: THIRD.accountId, job: 'developer' }]);
      expect(saved.status).toBe(200);
      expect(saved.body.find((m: { accountId: string }) => m.accountId === ME.accountId)).toMatchObject({ role: 'lead', job: 'data_engineer' });
      const people = (await call('GET', '/plan')).body.people as Array<{ accountId: string; job: string }>;
      expect(people.map((p) => [p.accountId, p.job])).toEqual([
        [THIRD.accountId, 'developer'],
        [ME.accountId, 'data_engineer'],
        [OTHER.accountId, 'lead'],
      ]);
      expect((await core([{ accountId: ME.accountId, job: 'plumber' }])).status).toBe(400);
    });

    it('keeps a job for anyone, in the core team or not', async () => {
      await core(developers);
      const other = `/team/members/${OTHER.accountId}`;
      expect((await call('PUT', other, { job: 'qa' })).body).toMatchObject({ accountId: OTHER.accountId, job: 'qa', inCore: true, role: 'developer' });
      // The planning screens sort and count by job, so there it cannot be missing.
      expect((await call('PUT', other, { job: null })).status).toBe(409);
      const left = await core([developers[0]]);
      expect(left.body.find((m: { accountId: string }) => m.accountId === OTHER.accountId)).toMatchObject({ job: 'qa', inCore: false });
      expect((await call('GET', '/plan')).body.people).toHaveLength(1);
      expect((await call('PUT', other, { job: null })).body).toMatchObject({ job: null, inCore: false });
      expect((await call('PUT', other, { job: 'plumber' })).status).toBe(400);
      expect((await call('PUT', other, {})).status).toBe(400);
      expect((await call('PUT', '/team/members/nobody', { job: 'qa' })).status).toBe(404);
    });

    it('is separate from who may edit, and only leads choose it', async () => {
      await core(developers);
      const members = (await call('GET', '/team/members')).body as Array<{ accountId: string; role: string; job: string | null }>;
      expect(members.find((m) => m.accountId === ME.accountId)).toMatchObject({ role: 'lead', job: 'developer' });
      expect((await core(developers, await signIn('other@example.test'))).status).toBe(403);
    });

    it('refuses strangers, repeats and unknown colours without changing anything', async () => {
      await core(developers);
      expect((await core([{ accountId: 'nobody', job: 'developer' }])).status).toBe(404);
      expect((await core([developers[0], developers[0]])).status).toBe(400);
      expect((await core([{ ...developers[0], color: 'mauve' }])).status).toBe(400);
      expect((await call('GET', '/plan')).body.people).toHaveLength(2);
    });
  });

  describe('hours a day', () => {
    const minutesOf = async (accountId: string) => {
      const { people } = (await call('GET', '/plan')).body as { people: Array<{ accountId: string; dailyTargetMinutes: number }> };
      const { grid } = (await call('GET', '/sprints/16/grid')).body as { grid: { rows: Array<{ accountId: string; expectedMinutes: number }> } };
      const row = grid.rows.find((r) => r.accountId === accountId)!;
      return { plan: people.find((p) => p.accountId === accountId)!.dailyTargetMinutes, expected: row.expectedMinutes };
    };

    it('can be nothing for one person, on every screen, without touching the others', async () => {
      await core(developers);
      const before = { me: await minutesOf(ME.accountId), other: await minutesOf(OTHER.accountId) };
      expect(before.me.plan).toBe(360);
      const saved = await call('PUT', `/team/members/${ME.accountId}`, { dailyTargetMinutes: 0 });
      expect(saved.body).toMatchObject({ dailyTargetMinutes: 0, role: 'lead', job: 'developer' });
      expect(await minutesOf(ME.accountId)).toEqual({ plan: 0, expected: 0 });
      expect(await minutesOf(OTHER.accountId)).toEqual(before.other);
      expect((await call('GET', '/me')).body.dailyTargetMinutes).toBe(0);
      expect((await call('GET', '/me/summary')).body.today).toMatchObject({ targetMinutes: 0, remainingMinutes: 0, status: 'off' });
      // Nothing is expected, so there is nothing to be reminded of, however late it is.
      await call('PUT', '/me/reminders', { enabled: true, remindAt: '00:01' });
      expect((await call('GET', '/me/reminders/pending')).body).toMatchObject({ due: false, targetMinutes: 0 });
      // Taking it back is the team default again.
      await call('PUT', `/team/members/${ME.accountId}`, { dailyTargetMinutes: null });
      expect(await minutesOf(ME.accountId)).toEqual(before.me);
      expect((await call('GET', '/me/reminders/pending')).body.targetMinutes).toBe(360);
    });

    it('is a lead’s to set for others, and one’s own in Settings', async () => {
      const as = await signIn('other@example.test');
      expect((await call('PUT', `/team/members/${ME.accountId}`, { dailyTargetMinutes: 0 }, as)).status).toBe(403);
      expect((await call('PUT', '/settings', { myDailyTargetMinutes: 0 }, as)).body.myDailyTargetMinutes).toBe(0);
      const members = (await call('GET', '/team/members')).body as Array<{ accountId: string; dailyTargetMinutes: number | null }>;
      expect(members.find((m) => m.accountId === OTHER.accountId)!.dailyTargetMinutes).toBe(0);
      for (const dailyTargetMinutes of [-30, 1441, 7.5]) expect((await call('PUT', `/team/members/${OTHER.accountId}`, { dailyTargetMinutes })).status).toBe(400);
      // The team itself still needs a working day.
      expect((await call('PUT', '/settings', { dailyTargetMinutes: 0 })).status).toBe(400);
    });
  });

  describe('between sprints', () => {
    it('says nothing while a sprint is running', async () => {
      const { status, body } = await call('GET', '/sprints/between');
      expect(status).toBe(200);
      expect(body).toBeNull();
      expect((await call('GET', '/me/summary')).body.sprint).toMatchObject({ id: 16, state: 'active' });
    });

    it('shows what the last sprint left and what the next one holds', async () => {
      const { sprints } = await import('@workberry/db');
      await t.db.update(sprints).set({ state: 'closed' }).where(eq(sprints.id, 16));
      // APP-2 moves on to the next sprint, so it is not left behind.
      await t.db.update(issues).set({ sprintIds: [16, 17] }).where(eq(issues.key, 'APP-2'));
      const { body } = await call('GET', '/sprints/between');
      expect(body.last).toMatchObject({ id: 16, name: 'Orbit-16', state: 'closed', leftOver: 3, myLeftOver: 1 });
      expect(body.next).toMatchObject({ id: 17, name: 'Orbit-17', datesFrom: 'suggested', tickets: 2, mine: 1, unassigned: 0, withoutPoints: 1 });
      expect((await call('GET', '/me/summary')).body.sprint).toMatchObject({ id: 16, state: 'closed' });
    });
  });

  describe('time off', () => {
    const off = (patch: object, as?: string) => call('PUT', '/team/time-off', { accountId: ME.accountId, from: '2026-12-24', to: '2026-12-28', kind: 'leave', ...patch }, as);

    it('covers working days only and lowers that person everywhere', async () => {
      const before = (await call('GET', '/sprints/16/grid')).body;
      const saved = await off({ reason: 'Family trip' });
      expect(saved.body.map((d: { date: string }) => d.date)).toEqual(['2026-12-24', '2026-12-25', '2026-12-28']);
      const after = (await call('GET', '/sprints/16/grid')).body;
      const row = (grid: typeof before, id: string) => grid.grid.rows.find((r: { accountId: string }) => r.accountId === id);
      expect(row(after, ME.accountId).expectedMinutes).toBe(row(before, ME.accountId).expectedMinutes - 3 * 360);
      expect(row(after, ME.accountId).capacityByDay['2026-12-24']).toBe(0);
      expect(row(after, ME.accountId).timeOff).toEqual({ '2026-12-24': 'leave', '2026-12-25': 'leave', '2026-12-28': 'leave' });
      expect(row(after, OTHER.accountId).expectedMinutes).toBe(row(before, OTHER.accountId).expectedMinutes);
      expect(after.toDate.expectedMinutes).toBe(before.toDate.expectedMinutes - 360);
      // Today is one of those days: nothing to log, and no reminder.
      const summary = (await call('GET', '/me/summary')).body;
      expect(summary.today).toMatchObject({ targetMinutes: 0, status: 'off' });
      expect(summary.sprint.expectedMinutes).toBe(row(after, ME.accountId).expectedMinutes);
      expect((await call('GET', '/me/reminders/pending')).body.targetMinutes).toBe(0);
    });

    it('can be a half day, changed, and taken back', async () => {
      await off({ to: '2026-12-24' });
      expect((await off({ to: '2026-12-24', kind: 'half' })).body).toEqual([{ accountId: ME.accountId, date: '2026-12-24', kind: 'half', reason: null, source: 'manual' }]);
      expect((await call('GET', '/me/summary')).body.today.targetMinutes).toBe(180);
      expect((await off({ kind: 'none' })).body).toEqual([]);
      expect(await t.db.select().from(memberDayOverrides)).toHaveLength(0);
    });

    it('is changed as a whole: shorter, moved, or another kind', async () => {
      const days = async () => (await call('GET', '/team/time-off')).body.map((d: { date: string; kind: string }) => `${d.date} ${d.kind}`);
      await off({ from: '2026-12-28', to: '2027-01-01' });
      const whole = { from: '2026-12-28', to: '2027-01-01' };
      expect((await off({ from: '2026-12-29', to: '2026-12-30', replaces: whole })).status).toBe(200);
      expect(await days()).toEqual(['2026-12-29 leave', '2026-12-30 leave']);
      await off({ from: '2027-01-04', to: '2027-01-05', kind: 'half', replaces: { from: '2026-12-29', to: '2026-12-30' } });
      expect(await days()).toEqual(['2027-01-04 half', '2027-01-05 half']);
      // A change that is refused leaves the old days alone.
      expect((await off({ from: '2027-01-09', to: '2027-01-10', replaces: { from: '2027-01-04', to: '2027-01-05' } })).status).toBe(400);
      expect((await off({ replaces: { from: '2027-01-05', to: '2027-01-04' } })).status).toBe(400);
      expect(await days()).toHaveLength(2);
    });

    it('is each person’s own to set; only leads set someone else’s', async () => {
      const other = await signIn('other@example.test');
      expect((await off({ accountId: OTHER.accountId }, other)).status).toBe(200);
      expect((await off({}, other)).status).toBe(403);
      expect((await off({ accountId: OTHER.accountId, kind: 'none' })).status).toBe(200);
      expect((await off({ accountId: 'nobody' })).status).toBe(404);
    });

    it('refuses ranges that make no sense', async () => {
      expect((await off({ to: '2026-12-23' })).status).toBe(400);
      expect((await off({ from: '2026-12-26', to: '2026-12-27' })).status).toBe(400);
      expect((await off({ from: '2026-02-30' })).status).toBe(400);
      expect((await off({ to: '2027-12-24' })).status).toBe(400);
    });
  });

  describe('the plan', () => {
    it('returns the active sprint, its tickets, their epics and the people', async () => {
      await core(developers);
      const { body } = await call('GET', '/plan');
      expect(body).toMatchObject({ today: '2026-12-24', dailyTargetMinutes: 360, sprint: { id: 16, startDate: '2026-12-24', endDate: '2027-01-07', datesFrom: 'jira' } });
      expect(body.people.map((p: { accountId: string }) => p.accountId)).toEqual([ME.accountId, OTHER.accountId]);
      const keys = body.issues.map((i: { key: string }) => i.key);
      expect(keys).toEqual(expect.arrayContaining(['APP-1', 'APP-2', 'APP-5', 'APP-20', 'APP-40', 'APP-50']));
      expect(keys.some((k: string) => k.startsWith('OPS-'))).toBe(false);
      const one = body.issues.find((i: { key: string }) => i.key === 'APP-1');
      expect(one).toMatchObject({ storyPoints: 4, estimateMinutes: 120, loggedMinutes: 150, sprintIds: [15, 16] });
      expect(body.issues.find((i: { key: string }) => i.key === 'APP-3')).toMatchObject({ doneOn: '2026-12-19' });
      // Sprint 16 starts on the 24th: only that day's time on its tickets counts.
      expect(body.logged).toEqual(
        expect.arrayContaining([
          { accountId: ME.accountId, date: '2026-12-24', minutes: 120 },
          { accountId: OTHER.accountId, date: '2026-12-24', minutes: 240 },
        ]),
      );
      expect(body.logged).toHaveLength(2);
    });

    it('works before a core team is chosen', async () => {
      const { status, body } = await call('GET', '/plan?sprintId=15');
      expect(status).toBe(200);
      expect(body.people).toEqual([]);
      expect(body.sprint.id).toBe(15);
      expect(body.issues.map((i: { key: string }) => i.key)).toContain('APP-3');
      expect((await call('GET', '/plan?sprintId=999')).status).toBe(404);
    });

    it('suggests dates for upcoming sprints and lets a lead set them', async () => {
      const sprint = async (id: number) => (await call('GET', '/plan')).body.sprints.find((s: { id: number }) => s.id === id);
      expect(await sprint(17)).toMatchObject({ startDate: '2027-01-11', datesFrom: 'suggested' });
      const saved = await call('PUT', '/sprints/17/dates', { dates: { startDate: '2027-01-08', endDate: '2027-01-20' } });
      expect(saved.body).toMatchObject({ startDate: '2027-01-08', endDate: '2027-01-20', datesFrom: 'planned' });
      expect(await sprint(18)).toMatchObject({ startDate: '2027-01-25', datesFrom: 'suggested' });
      await fullSync(t.ctx); // a sync brings Jira's empty dates again and must not wipe ours
      expect(await sprint(17)).toMatchObject({ startDate: '2027-01-08', datesFrom: 'planned' });
      expect((await call('PUT', '/sprints/17/dates', { dates: null })).body.datesFrom).toBe('suggested');
      expect((await call('PUT', '/sprints/16/dates', { dates: { startDate: '2027-01-08', endDate: '2027-01-20' } })).status).toBe(409);
      expect((await call('PUT', '/sprints/17/dates', { dates: { startDate: '2027-01-08', endDate: '2027-01-07' } })).status).toBe(400);
      expect((await call('PUT', '/sprints/17/dates', { dates: null }, await signIn('other@example.test'))).status).toBe(403);
    });
  });

  describe('ticket dates and points', () => {
    it('writes to Jira first, then the cache, and leaves an audit row', async () => {
      const { status, body } = await call('PUT', '/issues/APP-2/plan', { dueDate: '2026-12-30', storyPoints: 6, startDate: '2026-12-28' });
      expect(status).toBe(200);
      expect(body).toMatchObject({ key: 'APP-2', dueDate: '2026-12-30', storyPoints: 6, startDate: '2026-12-28' });
      expect(t.site.jira.callsTo('PUT', '/rest/api/3/issue/APP-2')[0]!.body).toEqual({ fields: { duedate: '2026-12-30', [POINTS_FIELD]: 6, [START_DATE_FIELD]: '2026-12-28' } });
      const [row] = await t.db.select().from(writeAudit).where(eq(writeAudit.action, 'issue.plan'));
      expect(row).toMatchObject({ issueKey: 'APP-2', responseStatus: 204, userId: ME.accountId });
      // Emptied is emptied: null, not a due date of nothing or 0 points.
      expect((await call('PUT', '/issues/APP-2/plan', { dueDate: null, storyPoints: null })).body).toMatchObject({ dueDate: null, storyPoints: null });
      expect(t.site.jira.callsTo('PUT', '/rest/api/3/issue/APP-2')[1]!.body).toEqual({ fields: { duedate: null, [POINTS_FIELD]: null } });
    });

    it('says which field Jira will not let you set, and writes nothing', async () => {
      t.site.issues.find((i) => i.key === 'APP-2')!.readOnly = [POINTS_FIELD];
      const refused = await call('PUT', '/issues/APP-2/plan', { dueDate: '2026-12-30', storyPoints: 6 });
      expect(refused.status).toBe(403);
      expect(refused.body.message).toBe('Jira does not let you set the story points on APP-2');
      expect(t.site.jira.callsTo('PUT', '/rest/api/3/issue/APP-2')).toHaveLength(0);
    });

    it('keeps the cache as it was when Jira refuses', async () => {
      t.site.jira.override('PUT', /^\/rest\/api\/3\/issue\/APP-2$/, () => {
        throw new AtlassianHttpError(400, 'PUT', '/rest/api/3/issue/APP-2', '{"errors":{"duedate":"Due date is locked"}}');
      });
      const refused = await call('PUT', '/issues/APP-2/plan', { dueDate: '2026-12-30' });
      expect(refused.status).toBe(502);
      expect(refused.body.message).toContain('Due date is locked');
      expect((await t.db.select().from(issues).where(eq(issues.key, 'APP-2')))[0]!.dueDate).toBeNull();
    });

    it('refuses dates the wrong way round and empty changes', async () => {
      expect((await call('PUT', '/issues/APP-2/plan', { startDate: '2026-12-30', dueDate: '2026-12-29' })).status).toBe(400);
      expect((await call('PUT', '/issues/APP-2/plan', { dueDate: '2026-02-30' })).status).toBe(400);
      expect((await call('PUT', '/issues/APP-2/plan', {})).status).toBe(400);
      expect((await call('PUT', '/issues/APP-999/plan', { storyPoints: 1 })).status).toBe(404);
    });
  });
});
