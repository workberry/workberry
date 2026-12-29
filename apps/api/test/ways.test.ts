/** Teams that work in other ways: no sprints, statuses with other names, other working days, points that are not hours. */
import { AtlassianHttpError } from '@workberry/core';
import { teams } from '@workberry/db';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { teamContext } from '../src/services/connections';
import { fullSync, incrementalSync, runSync } from '../src/services/sync';
import { addKanbanProject, createTestApp, OTHER, THIRD } from './helpers';

type TestApp = Awaited<ReturnType<typeof createTestApp>>;

const THIS_WEEK = -20261221;
const caller = (t: () => TestApp) => async (method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) => {
  const response = await t().app.inject({ method, url: `/api/v1${url}`, ...(payload ? { payload } : {}), headers: { origin: 'https://workberry.example.test' } });
  return { status: response.statusCode, body: response.body ? (response.json() as any) : undefined };
};
const keys = (list: Array<{ key: string }>) => list.map((i) => i.key).sort();

describe('a Kanban team on a German site', () => {
  let t: TestApp;
  const call = caller(() => t);

  beforeAll(async () => {
    t = await createTestApp({ env: { JIRA_PROJECT_KEY: undefined } });
    addKanbanProject(t.site);
  });
  afterAll(() => t.close());

  it('is offered its board and the statuses work can start in', async () => {
    expect((await call('GET', '/onboarding/boards?projectKey=kan')).body).toEqual([{ id: 3, name: 'Support board', kind: 'kanban' }]);
    expect((await call('GET', '/onboarding/start-statuses?projectKey=kan')).body).toEqual({ statuses: ['In Prüfung', 'In Arbeit'], suggested: 'In Arbeit' });
    expect((await call('GET', '/onboarding/start-statuses?projectKey=APP')).body.suggested).toBe('In Progress');
  });

  it('sets up without a sprint', async () => {
    const created = await call('POST', '/teams', { name: 'Support', projectKey: 'KAN', timeZone: 'Asia/Kolkata', minutesPerPoint: 240 });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ boardId: 3, usesSprints: false });
    const ctx = await teamContext(t.core, 'support');
    await runSync(ctx, 'full');
    expect((await call('GET', '/sync/status')).body.runs.map((r: { status: string }) => r.status)).toContain('ok');
    expect((await call('GET', '/settings')).body).toMatchObject({ usesSprints: false, startStatus: 'In Arbeit', minutesPerPoint: 240, weekendDays: [0, 6] });
    // Whoever holds or logged on active work is in the team.
    expect((await call('GET', '/team/members')).body.map((m: { accountId: string }) => m.accountId).sort()).toEqual(['me-account', OTHER.accountId, THIRD.accountId].sort());
  });

  it('shows the week where a sprint would be', async () => {
    const { body } = await call('GET', '/sprints');
    expect(body.current).toMatchObject({ id: THIS_WEEK, name: 'Week of 21 Dec', state: 'active' });
    expect(body.sprints.slice(0, 2).map((s: { name: string }) => s.name)).toEqual(['Week of 21 Dec', 'Week of 14 Dec']);
    expect((await call('GET', '/sprints/between')).body).toBeNull();

    // In progress, due this week, or late; not the epic, the backlog or what nobody touched for months.
    const team = await call('GET', '/issues?view=team-sprint');
    expect(keys(team.body.issues)).toEqual(['KAN-1', 'KAN-2', 'KAN-7']);
    expect(team.body.issues.find((i: { key: string }) => i.key === 'KAN-2')).toMatchObject({ storyPoints: 3, pointsMinutes: 720 });
    expect(keys((await call('GET', '/issues?view=my-sprint')).body.issues)).toEqual(['KAN-2']);
    expect(keys((await call('GET', '/issues?view=search&q=KAN-')).body.issues)).not.toContain('KAN-6');
    // Last week: what was finished, worked on or due then.
    expect(keys((await call('GET', '/issues?view=team-sprint&sprintId=-20261214')).body.issues)).toEqual(['KAN-3', 'KAN-7']);
  });

  it('counts the hours of the week, and only those', async () => {
    const grid = (await call('GET', `/sprints/${THIS_WEEK}/grid`)).body;
    expect([grid.grid.days[0].date, grid.grid.days.at(-1).date]).toEqual(['2026-12-21', '2026-12-27']);
    expect(grid.grid.rows.find((r: { accountId: string }) => r.accountId === OTHER.accountId)).toMatchObject({ loggedMinutes: 120, expectedMinutes: 1800, outsideWindowMinutes: 0 });
    const before = (await call('GET', '/reports/sprints/-20261214/tickets')).body;
    expect(before.totals).toEqual({ inWindowMinutes: 240, outsideWindowMinutes: 0 });
    expect((await call('GET', '/me/summary')).body.sprint).toMatchObject({ id: THIS_WEEK, firstDay: '2026-12-21', lastDay: '2026-12-27' });
    expect((await call('GET', '/sprints/-20261222/grid')).status).toBe(404); // a Tuesday
    expect((await call('GET', '/sprints/-1/grid')).status).toBe(404);
  });

  it('plans week by week', async () => {
    const people = (await call('GET', '/team/members')).body as Array<{ accountId: string }>;
    await call('PUT', '/team/core', { members: people.map((p) => ({ accountId: p.accountId, job: 'developer' })) });
    const plan = (await call('GET', '/plan')).body;
    expect(plan).toMatchObject({ usesSprints: false, minutesPerPoint: 240, sprint: { id: THIS_WEEK, startDate: '2026-12-21', endDate: '2026-12-27' } });
    expect(plan.sprints).toHaveLength(10);
    const weeks = Object.fromEntries(plan.issues.map((i: { key: string; sprintIds: number[] }) => [i.key, i.sprintIds]));
    // The chair was due last week and still waits; monitors nobody has are next week's.
    expect(weeks['KAN-7']).toEqual([-20261214, THIS_WEEK]);
    expect(weeks['KAN-2']).toEqual([THIS_WEEK]);
    expect(plan.logged).toEqual([{ accountId: OTHER.accountId, date: '2026-12-24', minutes: 120 }]);
    expect(keys((await call('GET', '/plan?sprintId=-20261228')).body.issues)).toContain('KAN-4');
    expect((await call('PUT', `/sprints/${THIS_WEEK}/dates`, { dates: null })).status).toBe(409);
  });

  it('publishes a report of the week', async () => {
    await call('PUT', '/confluence/settings', { spaceId: '100', parentPageId: '124' });
    const page = await call('POST', `/sprints/${THIS_WEEK}/report`);
    expect(page.body).toMatchObject({ created: true, title: 'Week of 21 Dec 2026 — capacity' });
    expect(t.site.pages.get(page.body.pageId)!.storage).not.toMatch(/sprint/i);
  });

  it('starts work in the status the team chose', async () => {
    const plan = await call('GET', '/issues/KAN-2/start');
    expect(plan.body).toMatchObject({ from: 'Zu erledigen', target: 'In Arbeit', move: 'ready' });
    const started = await call('POST', '/issues/KAN-2/start', { branch: null });
    expect(started.body.move).toMatchObject({ ok: true, to: 'In Arbeit' });
    expect((await call('GET', '/issues/KAN-2/start')).body.move).toBe('already');
    // Another choice, two steps away.
    await call('PUT', '/settings', { startStatus: 'In Prüfung' });
    expect((await call('GET', '/issues/KAN-7/start')).body).toMatchObject({ target: 'In Prüfung' });
    await call('PUT', '/settings', { startStatus: 'In Arbeit' });
  });

  it('forgets a ticket that is gone from Jira', async () => {
    const ctx = await teamContext(t.core, 'support');
    t.site.issues.splice(t.site.issues.findIndex((i) => i.key === 'KAN-5'), 1);
    await fullSync(ctx);
    expect(keys((await call('GET', '/issues?view=search&q=KAN-')).body.issues)).not.toContain('KAN-5');
  });

  it('goes over to sprints when the board gets its first, and back', async () => {
    const ctx = await teamContext(t.core, 'support');
    const sprint = { id: 40, name: 'First sprint', state: 'active', startDate: '2026-12-24T03:30:00.000Z', endDate: '2027-01-06T22:00:00.000Z', originBoardId: 3 };
    let list = [sprint];
    t.site.jira.override('GET', /^\/rest\/agile\/1\.0\/board\/3\/sprint$/, () => ({ values: list, startAt: 0, maxResults: 50, isLast: true }));
    await incrementalSync(ctx);
    expect((await call('GET', '/sprints')).body.current).toMatchObject({ id: 40, name: 'First sprint' });
    expect((await call('GET', '/sprints/-20261221/grid')).status).toBe(404);
    list = [];
    await incrementalSync(ctx);
    expect((await call('GET', '/settings')).body.usesSprints).toBe(false);
  });
});

describe('other kinds of project', () => {
  let t: TestApp;
  const call = caller(() => t);
  afterEach(() => t.close());

  it('takes a project with no board at all, and one without a type called Bug', async () => {
    t = await createTestApp({ env: { JIRA_PROJECT_KEY: undefined } });
    addKanbanProject(t.site);
    t.site.boards.length = 0;
    const ask = t.site.jira.request.bind(t.site.jira);
    t.site.jira.request = (async (method, path, options) => {
      if ((options?.body as { jql?: string } | undefined)?.jql?.includes('issuetype = Bug')) throw new AtlassianHttpError(400, method, path, `{"errorMessages":["The value 'Bug' does not exist for the field 'issuetype'."]}`);
      return ask(method, path, options);
    }) as typeof t.site.jira.request;
    expect((await call('POST', '/teams', { name: 'Support', projectKey: 'KAN' })).body).toMatchObject({ boardId: null, usesSprints: false });
    const ctx = await teamContext(t.core, 'support');
    await expect(fullSync(ctx)).resolves.toMatchObject({ kind: 'full' });
    expect(keys((await call('GET', '/issues?view=team-sprint')).body.issues)).toEqual(['KAN-1', 'KAN-2', 'KAN-7']);
  });

  it('prefers a board that can have sprints', async () => {
    t = await createTestApp({ env: { JIRA_PROJECT_KEY: undefined } });
    t.site.boards.unshift({ id: 9, name: 'APP overview', type: 'kanban', location: { projectKey: 'APP' } }, { id: 8, name: 'APP new', type: 'simple', location: { projectKey: 'APP' } });
    expect((await call('GET', '/onboarding/boards?projectKey=APP')).body.map((b: { id: number }) => b.id)).toEqual([1, 8, 9]);
    expect((await call('POST', '/teams', { name: 'Widgets', projectKey: 'APP' })).body).toMatchObject({ boardId: 1, usesSprints: true });
  });
});

describe('team settings', () => {
  let t: TestApp;
  const call = caller(() => t);

  beforeAll(async () => {
    t = await createTestApp();
    await fullSync(t.ctx);
  });
  afterAll(() => t.close());

  it('leaves a team that never touched them as it was', async () => {
    expect((await call('GET', '/settings')).body).toMatchObject({ weekendDays: [0, 6], minutesPerPoint: 60, startStatus: 'In Progress', usesSprints: true });
    const [team] = await t.db.select().from(teams).where(eq(teams.id, t.ctx.teamId));
    expect(team).toMatchObject({ startStatus: null, usesSprints: true });
  });

  it('refuses what cannot be right', async () => {
    for (const patch of [{ weekendDays: [0, 1, 2, 3, 4, 5, 6] }, { weekendDays: [7] }, { weekendDays: [6, 6] }, { minutesPerPoint: -1 }, { minutesPerPoint: 5000 }, { startStatus: '' }]) {
      expect((await call('PUT', '/settings', patch)).status, JSON.stringify(patch)).toBe(400);
    }
  });

  it('counts the days the team works', async () => {
    expect((await call('PUT', '/settings', { weekendDays: [6, 5] })).body.weekendDays).toEqual([5, 6]);
    const { week } = (await call('GET', '/me/summary')).body;
    // Sunday to Saturday, off on the last two.
    expect(week.map((d: { date: string }) => d.date.slice(8))).toEqual(['20', '21', '22', '23', '24', '25', '26']);
    expect(week.map((d: { weekend: boolean }) => d.weekend)).toEqual([false, false, false, false, false, true, true]);
    expect(week.map((d: { capacityMinutes: number }) => d.capacityMinutes)).toEqual([360, 360, 360, 360, 360, 0, 0]);
    const grid = (await call('GET', '/sprints/16/grid')).body.grid;
    expect(grid.days.filter((d: { kind: string }) => d.kind === 'weekend').map((d: { date: string }) => d.date)).toEqual(['2026-12-25', '2026-12-26', '2027-01-01', '2027-01-02']);
    // Leave over Thu to Sun: Friday and Saturday are off already, Sunday is not.
    const off = await call('PUT', '/team/time-off', { accountId: 'me-account', from: '2026-12-31', to: '2027-01-03', kind: 'leave' });
    expect(off.body.map((d: { date: string }) => d.date)).toEqual(['2026-12-31', '2027-01-03']);
    expect((await call('PUT', '/team/time-off', { accountId: 'me-account', from: '2027-01-08', to: '2027-01-09', kind: 'leave' })).status).toBe(400);
    await call('PUT', '/settings', { weekendDays: [0, 6] });
  });

  it('turns points into time the way the team does', async () => {
    t.site.issues.find((i) => i.key === 'APP-2')!.storyPoints = 2;
    await fullSync(t.ctx);
    const minutes = async () => (await call('GET', '/issues?view=my-sprint')).body.issues.find((i: { key: string }) => i.key === 'APP-2').pointsMinutes;
    expect(await minutes()).toBe(120);
    await call('PUT', '/settings', { minutesPerPoint: 480 });
    expect(await minutes()).toBe(960);
    await call('PUT', '/settings', { minutesPerPoint: 0 });
    expect(await minutes()).toBeNull();
  });
});
