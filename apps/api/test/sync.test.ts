import { issues, sprints, syncRuns, teamMembers, worklogs } from '@workberry/db';
import type { JiraWorklog } from '@workberry/core';
import { asc, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startScheduler } from '../src/services/scheduler';
import { fullSync, incrementalSync, runSync, scopeSprintIds } from '../src/services/sync';
import { createTestApp, ME, NOW, OTHER, SPRINTS } from './helpers';

type TestApp = Awaited<ReturnType<typeof createTestApp>>;

describe('scopeSprintIds', () => {
  it('keeps active sprints and the most recently completed one', () => {
    expect(scopeSprintIds(SPRINTS)).toEqual([16, 15]);
    expect(scopeSprintIds(SPRINTS.filter((s) => s.state !== 'active'))).toEqual([15]);
    expect(scopeSprintIds([])).toEqual([]);
  });
});

describe('fullSync', () => {
  let t: TestApp;
  beforeEach(async () => {
    t = await createTestApp();
  });
  afterEach(() => t.close());

  it('pulls sprints, every search page, worklogs and members', async () => {
    const result = await fullSync(t.ctx);

    expect(result.issues).toBe(5);
    expect(result.worklogs).toBe(5);
    // 5 issues at 2 per page = 3 search pages, plus one page for the bug history search.
    const searches = t.site.jira.callsTo('POST', '/rest/api/3/search/jql').map((c) => c.body as { jql: string; expand?: string });
    expect(searches).toHaveLength(4);
    expect(searches[0]!.jql).toContain('sprint in (16, 15)');
    expect(searches[0]!.jql).toContain('assignee = currentUser()');
    expect(searches[3]!.jql).toContain('issuetype = Bug');
    expect(searches[3]!.expand).toBe('changelog');

    const sprintRows = await t.db.select().from(sprints).orderBy(asc(sprints.id));
    expect(sprintRows.map((s) => [s.id, s.state])).toEqual([[10, 'closed'], [15, 'closed'], [16, 'active']]);

    const issueRows = await t.db.select().from(issues).orderBy(asc(issues.key));
    expect(issueRows.map((i) => [i.key, i.sprintId, i.statusCategory])).toEqual([
      ['APP-1', 16, 'indeterminate'],
      ['APP-2', 16, 'new'],
      ['APP-3', 15, 'done'],
      ['APP-4', null, 'done'],
      ['APP-5', 16, 'indeterminate'],
    ]);

    const [w5] = await t.db.select().from(worklogs).where(eq(worklogs.id, '5'));
    expect(w5?.startedAt.toISOString()).toBe('2026-12-23T18:00:00.000Z');
    expect(w5?.startedOffset).toBe('+0530');
    expect(w5?.issueKey).toBe('APP-1');
    const [w1] = await t.db.select().from(worklogs).where(eq(worklogs.id, '1'));
    expect(w1?.commentText).toBe('morning');

    const members = await t.db.select().from(teamMembers).orderBy(asc(teamMembers.userId));
    expect(members.map((m) => [m.userId, m.role])).toEqual([
      [ME.accountId, 'lead'],
      [OTHER.accountId, 'developer'],
    ]);

    const [run] = await t.db.select().from(syncRuns);
    expect(run?.status).toBe('ok');
    expect(run?.watermarkMs).toBe(NOW.getTime() - 60_000);
  });

  it('removes cached worklogs that Jira no longer returns', async () => {
    await fullSync(t.ctx);
    t.site.worklogs.get('APP-3')!.splice(0, 1); // worklog 2 vanishes in Jira
    await fullSync(t.ctx);
    const ids = (await t.db.select({ id: worklogs.id }).from(worklogs)).map((r) => r.id).sort();
    expect(ids).toEqual(['1', '3', '4', '5']);
  });

  it('records a failed run and rethrows', async () => {
    t.site.jira.override('GET', /^\/rest\/api\/3\/issue\/APP-1\/worklog$/, () => {
      throw new Error('boom');
    });
    await expect(fullSync(t.ctx)).rejects.toThrow('boom');
    const runs = await t.db.select().from(syncRuns);
    expect(runs.at(-1)?.status).toBe('failed');
  });

  it('forgets a ticket deleted in Jira, and refreshes one that left the sprint', async () => {
    await fullSync(t.ctx);
    t.site.issues.splice(t.site.issues.findIndex((i) => i.key === 'APP-5'), 1);
    t.site.worklogs.delete('APP-5');
    Object.assign(t.site.issues.find((i) => i.key === 'APP-3')!, { sprints: [], summary: 'Old bug, back in the backlog' });
    await fullSync(t.ctx);
    const rows = await t.db.select().from(issues).orderBy(asc(issues.key));
    expect(rows.map((i) => i.key)).toEqual(['APP-1', 'APP-2', 'APP-3', 'APP-4']);
    expect(rows[2]).toMatchObject({ summary: 'Old bug, back in the backlog', sprintId: null, sprintIds: [] });
    expect(await t.db.select().from(worklogs).where(eq(worklogs.issueKey, 'APP-5'))).toEqual([]);
    expect(await t.db.select().from(worklogs).where(eq(worklogs.issueKey, 'APP-3'))).toHaveLength(2);
  });

  it('keeps everything when Jira suddenly shows nothing at all', async () => {
    await fullSync(t.ctx);
    t.site.issues.length = 0;
    await fullSync(t.ctx);
    expect(await t.db.select().from(issues)).toHaveLength(5);
  });

  it('does not ask for the worklogs of a ticket nobody has logged on', async () => {
    await fullSync(t.ctx);
    expect(t.site.jira.callsTo('GET', '/rest/api/3/issue/APP-1/worklog')).toHaveLength(1);
    expect(t.site.jira.callsTo('GET', '/rest/api/3/issue/APP-2/worklog')).toHaveLength(0);
  });
});

describe('work logged while a full sync is reading Jira', () => {
  it('is neither removed, nor undone, nor brought back', async () => {
    const clock = new Date(NOW);
    const t = await createTestApp({ now: clock });
    try {
      await fullSync(t.ctx);
      const write = (method: 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) =>
        t.app.inject({ method, url: `/api/v1/issues/APP-1/worklogs${url}`, ...(payload ? { payload } : {}) });
      const today = { date: '2026-12-24', time: '11:00' };
      const doomed = (await write('POST', '', { duration: '15m', ...today })).json().worklog.id as string;
      let createdId = '';
      let reads = 0;
      t.site.jira.override('GET', /^\/rest\/api\/3\/issue\/APP-1\/worklog$/, async () => {
        // Jira's answer is on its way; meanwhile the person logs, edits and deletes.
        const stale: JiraWorklog[] = structuredClone(t.site.worklogs.get('APP-1')!);
        if (reads++ === 0) {
          clock.setTime(clock.getTime() + 1000);
          createdId = (await write('POST', '', { duration: '45m', ...today })).json().worklog.id;
          expect((await write('PUT', '/1', { duration: '3h' })).statusCode).toBe(200);
          expect((await write('DELETE', `/${doomed}`)).statusCode).toBe(204);
          clock.setTime(clock.getTime() + 1000);
        }
        return { startAt: 0, maxResults: 1000, total: stale.length, worklogs: stale };
      });
      clock.setTime(clock.getTime() + 60_000);
      await fullSync(t.ctx);
      expect(reads).toBe(1);
      const rows = await t.db.select().from(worklogs).where(eq(worklogs.issueKey, 'APP-1'));
      expect(Object.fromEntries(rows.map((w) => [w.id, w.timeSpentSeconds]))).toEqual({ 1: 10800, 5: 1800, [createdId]: 2700 });
    } finally {
      await t.close();
    }
  });

  it('survives a search that has not caught up with it', async () => {
    const t = await createTestApp();
    try {
      await fullSync(t.ctx);
      const logged = await t.app.inject({ method: 'POST', url: '/api/v1/issues/APP-2/worklogs', payload: { duration: '1h', date: '2026-12-24', time: '10:00' } });
      const id = logged.json().worklog.id as string;
      // The search still says nothing was logged on APP-2.
      const list = t.site.worklogs.get('APP-2')!;
      t.site.jira.override('GET', /^\/rest\/api\/3\/issue\/APP-2\/worklog$/, () => ({ startAt: 0, maxResults: 1000, total: 1, worklogs: list }));
      t.site.worklogs.set('APP-2', []);
      await fullSync(t.ctx);
      expect(await t.db.select().from(worklogs).where(eq(worklogs.id, id))).toHaveLength(1);
    } finally {
      await t.close();
    }
  });
});

describe('the daily full sync', () => {
  const at = (time: string) => new Date(`${time}:00.000+05:30`);
  const kinds = async (t: TestApp) => (await t.db.select().from(syncRuns).orderBy(asc(syncRuns.id))).map((r) => `${r.kind} ${r.status}`);

  it('is made up for later in the day when the server was asleep at 2 am', async () => {
    const clock = at('2026-12-24T23:30');
    const t = await createTestApp({ now: clock });
    const scheduler = startScheduler(t.core, { initialDelayMs: 10 * 60_000 });
    const tickAt = async (time: string) => {
      clock.setTime(at(time).getTime());
      await scheduler.tick();
    };
    try {
      await tickAt('2026-12-24T23:30'); // the very first run
      await tickAt('2026-12-25T01:55');
      await tickAt('2026-12-25T10:15');
      await tickAt('2026-12-25T10:20');
      await tickAt('2026-12-26T02:01');
      expect(await kinds(t)).toEqual(['full ok', 'incremental ok', 'full ok', 'incremental ok', 'full ok']);
    } finally {
      scheduler.stop();
      await t.close();
    }
  });

  it('does not keep the quick sync from running when it fails', async () => {
    const clock = at('2026-12-24T23:30');
    const t = await createTestApp({ now: clock });
    const scheduler = startScheduler(t.core, { initialDelayMs: 10 * 60_000 });
    try {
      await scheduler.tick();
      let broken = true;
      t.site.jira.override('GET', /^\/rest\/api\/3\/issue\/APP-1\/worklog$/, () => {
        if (broken) throw new Error('boom');
        return { startAt: 0, maxResults: 1000, total: 2, worklogs: t.site.worklogs.get('APP-1') };
      });
      for (const time of ['2026-12-25T09:00', '2026-12-25T09:05', '2026-12-25T09:55']) {
        clock.setTime(at(time).getTime());
        await scheduler.tick();
      }
      broken = false;
      clock.setTime(at('2026-12-25T10:01').getTime());
      await scheduler.tick();
      expect(await kinds(t)).toEqual(['full ok', 'full failed', 'incremental ok', 'incremental ok', 'full ok']);
    } finally {
      scheduler.stop();
      await t.close();
    }
  });

  it('comes forward when someone joins the core team', async () => {
    const t = await createTestApp();
    try {
      await runSync(t.ctx, 'full');
      const core = (...ids: string[]) => t.app.inject({ method: 'PUT', url: '/api/v1/team/core', payload: { members: ids.map((accountId) => ({ accountId, job: 'developer' })) } });
      expect((await core(ME.accountId, OTHER.accountId)).statusCode).toBe(200);
      expect((await runSync(t.ctx, 'incremental')).kind).toBe('full');
      expect((await runSync(t.ctx, 'incremental')).kind).toBe('incremental');
      await core(ME.accountId); // nobody new, nothing more to fetch
      expect((await runSync(t.ctx, 'incremental')).kind).toBe('incremental');
    } finally {
      await t.close();
    }
  });
});

describe('incrementalSync', () => {
  let t: TestApp;
  beforeEach(async () => {
    t = await createTestApp();
    await fullSync(t.ctx);
  });
  afterEach(() => t.close());

  it('falls back to a full sync when nothing has run yet', async () => {
    const fresh = await createTestApp();
    try {
      const result = await incrementalSync(fresh.ctx);
      expect(result.kind).toBe('full');
    } finally {
      await fresh.close();
    }
  });

  it('applies new, edited and deleted worklogs and issue changes', async () => {
    const later = NOW.getTime() + 5 * 60_000;
    t.site.addWorklog(
      'APP-2',
      { author: OTHER, started: '2026-12-24T11:00:00.000+0530', timeSpentSeconds: 3600 },
      later,
    );
    t.site.deleteWorklog('APP-5', '4', later);
    const app2 = t.site.issues.find((i) => i.key === 'APP-2')!;
    app2.status = 'In Progress';
    app2.statusCategory = 'indeterminate';
    t.site.recentlyUpdatedIssueIds.add(app2.id);

    const result = await incrementalSync(t.ctx);
    expect(result.kind).toBe('incremental');
    expect(result.worklogs).toBe(1);

    const ids = (await t.db.select({ id: worklogs.id }).from(worklogs)).map((r) => r.id).sort();
    expect(ids).toEqual(['1', '100', '2', '3', '5']);
    const [issue] = await t.db.select().from(issues).where(eq(issues.key, 'APP-2'));
    expect(issue?.status).toBe('In Progress');

    const runs = await t.db.select().from(syncRuns).orderBy(asc(syncRuns.id));
    expect(runs.map((r) => [r.kind, r.status])).toEqual([
      ['full', 'ok'],
      ['incremental', 'ok'],
    ]);
    expect(runs[1]?.watermarkMs).toBe(NOW.getTime());
  });

  it('brings the earlier hours of a ticket that moves into the sprint', async () => {
    const before = { author: { accountId: OTHER.accountId, displayName: OTHER.displayName }, created: '2026-12-10T10:00:00.000+0530', updated: '2026-12-10T10:00:00.000+0530' };
    t.site.issues.push({ id: '1006', key: 'APP-6', summary: 'From the backlog', status: 'In Progress', statusCategory: 'indeterminate', type: 'Story', assignee: OTHER, sprints: [{ id: 16, name: 'Orbit-16', state: 'active' }], updated: '2026-12-24T11:00:00.000+0530' });
    t.site.worklogs.set('APP-6', [
      { ...before, id: '60', issueId: '1006', started: '2026-12-10T10:00:00.000+0530', timeSpentSeconds: 7200 },
      { ...before, id: '61', issueId: '1006', started: '2026-12-11T10:00:00.000+0530', timeSpentSeconds: 3600 },
    ]);
    t.site.recentlyUpdatedIssueIds.add('1006');
    await incrementalSync(t.ctx);
    const rows = await t.db.select().from(worklogs).where(eq(worklogs.issueKey, 'APP-6'));
    expect(rows.map((w) => w.id).sort()).toEqual(['60', '61']);
    // Once the hours add up, the ticket's list is not asked for again.
    await incrementalSync(t.ctx);
    expect(t.site.jira.callsTo('GET', '/rest/api/3/issue/APP-6/worklog')).toHaveLength(1);
  });

  it('ignores worklogs on issues outside the sprint and assignee scope', async () => {
    // An issue the fake search never returns for the scope JQL: no sprint, assigned to OTHER.
    t.site.issues.push({
      id: '1999',
      key: 'APP-999',
      summary: 'Unrelated',
      status: 'To Do',
      statusCategory: 'new',
      type: 'Task',
      assignee: OTHER,
      sprints: [],
      updated: '2026-12-24T09:00:00.000+0530',
    });
    t.site.worklogs.set('APP-999', []);
    t.site.addWorklog('APP-999', { author: OTHER, started: '2026-12-24T12:00:00.000+0530', timeSpentSeconds: 600 }, NOW.getTime() + 1000);
    const result = await incrementalSync(t.ctx);
    expect(result.worklogs).toBe(0);
    // The sync asked Jira about the unknown issue once, with the scope clause attached.
    const lookups = t.site.jira.callsTo('POST', '/rest/api/3/search/jql').filter((c) => (c.body as { jql: string }).jql.includes('id in (1999)'));
    expect(lookups).toHaveLength(1);
    expect((lookups[0]!.body as { jql: string }).jql).toContain('assignee = currentUser()');
    const [row] = await t.db.select().from(worklogs).where(eq(worklogs.issueId, '1999'));
    expect(row).toBeUndefined();
  });
});
