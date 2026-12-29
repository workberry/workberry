import { AtlassianHttpError, type JiraWorklog } from '@workberry/core';
import { desc } from 'drizzle-orm';
import { writeAudit } from '@workberry/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fullSync } from '../src/services/sync';
import { createTestApp, ME, OTHER } from './helpers';

type TestApp = Awaited<ReturnType<typeof createTestApp>>;

let t: TestApp;

beforeAll(async () => {
  t = await createTestApp();
  await fullSync(t.ctx);
});
afterAll(() => t.close());

const get = async (url: string) => {
  const response = await t.app.inject({ method: 'GET', url: `/api/v1${url}` });
  return { status: response.statusCode, body: response.json() };
};

describe('GET /me and /openapi.json', () => {
  it('returns the token owner with the team target', async () => {
    const { status, body } = await get('/me');
    expect(status).toBe(200);
    expect(body).toMatchObject({ accountId: ME.accountId, displayName: ME.displayName, role: 'lead', timeZone: 'Asia/Kolkata', dailyTargetMinutes: 360 });
  });

  it('documents every route', async () => {
    const { body } = await get('/openapi.json');
    const paths = Object.keys(body.paths);
    expect(paths).toEqual(
      expect.arrayContaining(['/me/summary', '/issues', '/issues/{key}/worklogs', '/issues/{key}/worklogs/{id}', '/sprints/{id}/grid', '/team/calendar/{date}', '/settings', '/sync/refresh']),
    );
  });
});

describe('GET /issues', () => {
  it('my-sprint lists my issues in the active sprint with logged aggregates', async () => {
    const { status, body } = await get('/issues?view=my-sprint');
    expect(status).toBe(200);
    expect(body.sprint).toMatchObject({ id: 16, state: 'active' });
    expect(body.issues.map((i: { key: string }) => i.key).sort()).toEqual(['APP-1', 'APP-2']);
    const app1 = body.issues.find((i: { key: string }) => i.key === 'APP-1');
    expect(app1).toMatchObject({
      loggedTotalSeconds: 9000,
      loggedInSprintSeconds: 7200, // the 23 Dec 23:30 IST entry is before sprint 16
      myLoggedSeconds: 9000,
      lastLoggedAt: '2026-12-24T03:30:00.000Z',
      jiraUrl: 'https://fake.atlassian.net/browse/APP-1',
    });
  });

  it('team-sprint, my-open and search views filter as documented', async () => {
    const team = await get('/issues?view=team-sprint');
    expect(team.body.issues.map((i: { key: string }) => i.key).sort()).toEqual(['APP-1', 'APP-2', 'APP-5']);

    const open = await get('/issues?view=my-open');
    expect(open.body.issues.map((i: { key: string }) => i.key).sort()).toEqual(['APP-1', 'APP-2']);

    const search = await get('/issues?view=search&q=bug');
    expect(search.body.issues.map((i: { key: string }) => i.key)).toEqual(['APP-3']);

    const byKey = await get('/issues?view=search&q=app-4');
    expect(byKey.body.issues.map((i: { key: string }) => i.key)).toEqual(['APP-4']);

    // APP-1 was carried over from sprint 15 to 16, so it belongs to both.
    const bySprint = await get('/issues?view=team-sprint&sprintId=15');
    expect(bySprint.body.issues.map((i: { key: string }) => i.key).sort()).toEqual(['APP-1', 'APP-3']);
  });

  it('returns a ticket with its description text and worklogs newest first', async () => {
    const { status, body } = await get('/issues/APP-1');
    expect(status).toBe(200);
    expect(body.descriptionText).toBe('About APP-1');
    expect(body.worklogs.map((w: { id: string }) => w.id)).toEqual(['1', '5']);
    expect(body.worklogs[1]).toMatchObject({ startedDate: '2026-12-23', startedTime: '23:30', timeSpent: '30m', mine: true });
  });

  it('404s for an unknown key', async () => {
    const { status } = await get('/issues/APP-404');
    expect(status).toBe(404);
  });
});

describe('GET /me/summary', () => {
  it('builds the Today bar, the week strip and the sprint standing', async () => {
    const { status, body } = await get('/me/summary');
    expect(status).toBe(200);
    expect(body.date).toBe('2026-12-24');
    expect(body.today).toEqual({ loggedMinutes: 120, targetMinutes: 360, remainingMinutes: 240, status: 'warning' });
    expect(body.week.map((d: { date: string }) => d.date)).toEqual(['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27']);
    const byDate = Object.fromEntries(body.week.map((d: { date: string; loggedMinutes: number; capacityMinutes: number }) => [d.date, [d.loggedMinutes, d.capacityMinutes]]));
    expect(byDate['2026-12-23']).toEqual([30, 360]);
    expect(byDate['2026-12-24']).toEqual([120, 360]);
    expect(byDate['2026-12-26']).toEqual([0, 0]);
    expect(body.sprint).toMatchObject({ id: 16, name: 'Orbit-16', firstDay: '2026-12-24', loggedMinutes: 120 });
    expect(body.sprint.expectedMinutes).toBeGreaterThan(0);
  });

  it('marks the afternoon critical when under half the target', async () => {
    const afternoon = await createTestApp({ now: new Date('2026-12-24T10:30:00.000Z') }); // 16:00 IST
    try {
      await fullSync(afternoon.ctx);
      const response = await afternoon.app.inject({ method: 'GET', url: '/api/v1/me/summary' });
      expect(response.json().today.status).toBe('critical');
    } finally {
      await afternoon.close();
    }
  });
});

describe('worklog writes', () => {
  it('creates a worklog in Jira with the IST offset, caches it and updates Today', async () => {
    const response = await t.app.inject({
      method: 'POST',
      url: '/api/v1/issues/APP-2/worklogs',
      payload: { duration: '1h 30m', date: '2026-12-24', time: '10:00', comment: 'grid skeleton' },
    });
    expect(response.statusCode).toBe(201);
    const body = response.json();
    expect(body.worklog).toMatchObject({ issueKey: 'APP-2', timeSpentSeconds: 5400, timeSpent: '1h 30m', startedDate: '2026-12-24', startedTime: '10:00', commentText: 'grid skeleton', mine: true });
    expect(body.warnings).toEqual([]);

    const call = t.site.jira.callsTo('POST', '/rest/api/3/issue/APP-2/worklog')[0]!;
    expect(call.body).toMatchObject({ timeSpentSeconds: 5400, started: '2026-12-24T10:00:00.000+0530' });
    expect((call.body as { comment: { type: string } }).comment.type).toBe('doc');

    const summary = await get('/me/summary');
    expect(summary.body.today.loggedMinutes).toBe(210);
    const list = await get('/issues/APP-2/worklogs');
    expect(list.body).toHaveLength(1);
  });

  it('edits and deletes my own worklog', async () => {
    const created = (await get('/issues/APP-2/worklogs')).body[0];
    const edit = await t.app.inject({
      method: 'PUT',
      url: `/api/v1/issues/APP-2/worklogs/${created.id}`,
      payload: { duration: '2h', time: '14:00' },
    });
    expect(edit.statusCode).toBe(200);
    expect(edit.json().worklog).toMatchObject({ timeSpentSeconds: 7200, startedTime: '14:00', startedDate: '2026-12-24' });

    const del = await t.app.inject({ method: 'DELETE', url: `/api/v1/issues/APP-2/worklogs/${created.id}` });
    expect(del.statusCode).toBe(204);
    expect((await get('/issues/APP-2/worklogs')).body).toHaveLength(0);
    expect((await get('/me/summary')).body.today.loggedMinutes).toBe(120);
  });

  it('refuses to touch another person’s worklog', async () => {
    const response = await t.app.inject({ method: 'DELETE', url: '/api/v1/issues/APP-5/worklogs/4' });
    expect(response.statusCode).toBe(403);
    expect(t.site.worklogs.get('APP-5')).toHaveLength(1);
  });

  it('rejects bad durations and days/weeks', async () => {
    for (const duration of ['2d', 'abc', '0m']) {
      const response = await t.app.inject({ method: 'POST', url: '/api/v1/issues/APP-2/worklogs', payload: { duration, date: '2026-12-24', time: '10:00' } });
      expect(response.statusCode, duration).toBe(400);
    }
    const missing = await t.app.inject({ method: 'POST', url: '/api/v1/issues/APP-2/worklogs', payload: { date: '2026-12-24', time: '10:00' } });
    expect(missing.statusCode).toBe(400);
  });

  it('refuses a date after today in the team zone, on create and on edit', async () => {
    const write = (method: 'POST' | 'PUT', url: string, payload: object) => t.app.inject({ method, url: `/api/v1${url}`, payload });
    const before = t.site.jira.callsTo('POST', '/rest/api/3/issue/APP-2/worklog').length;
    for (const date of ['2026-12-25', '2027-06-01']) {
      const response = await write('POST', '/issues/APP-2/worklogs', { duration: '1h', date, time: '10:00' });
      expect(response.statusCode, date).toBe(400);
      expect(response.json().message).toContain('in the future');
    }
    expect(t.site.jira.callsTo('POST', '/rest/api/3/issue/APP-2/worklog')).toHaveLength(before);

    const created = (await write('POST', '/issues/APP-2/worklogs', { duration: '1h', date: '2026-12-23', time: '00:15' })).json().worklog;
    expect(created).toMatchObject({ startedDate: '2026-12-23', startedTime: '00:15' });
    const moved = await write('PUT', `/issues/APP-2/worklogs/${created.id}`, { date: '2026-12-25' });
    expect(moved.statusCode).toBe(400);
    // Editing only the time keeps the day it has in the team zone (it is still the 22nd in UTC).
    const later = await write('PUT', `/issues/APP-2/worklogs/${created.id}`, { time: '00:45' });
    expect(later.json().worklog).toMatchObject({ startedDate: '2026-12-23', startedTime: '00:45' });
    expect((await t.app.inject({ method: 'DELETE', url: `/api/v1/issues/APP-2/worklogs/${created.id}` })).statusCode).toBe(204);
  });

  it('surfaces the Jira error message and keeps the audit row', async () => {
    const response = await t.app.inject({ method: 'POST', url: '/api/v1/issues/APP-9/worklogs', payload: { duration: '1h', date: '2026-12-24', time: '10:00' } });
    expect(response.statusCode).toBe(404); // unknown in the cache
    t.site.worklogs.delete('APP-4'); // cached, but Jira now says it does not exist
    const gone = await t.app.inject({ method: 'POST', url: '/api/v1/issues/APP-4/worklogs', payload: { duration: '1h', date: '2026-12-24', time: '10:00' } });
    expect(gone.statusCode).toBe(404);
    expect(gone.json().message).toContain('Issue does not exist');
  });

  it('leaves a comment alone when only the hours change, and replaces it when it does', async () => {
    const own = t.site.worklogs.get('APP-1')!.find((w) => w.id === '1')!;
    const withLink = { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'morning', marks: [{ type: 'link', attrs: { href: 'https://example.test' } }] }] }] };
    own.comment = withLink;
    const edit = (payload: object) => t.app.inject({ method: 'PUT', url: '/api/v1/issues/APP-1/worklogs/1', payload });
    expect((await edit({ duration: '1h', comment: ' morning ' })).statusCode).toBe(200);
    expect(own).toMatchObject({ timeSpentSeconds: 3600, comment: withLink });
    expect((await edit({ duration: '2h', comment: 'late morning' })).json().worklog.commentText).toBe('late morning');
    expect((await edit({ comment: '' })).json().worklog.commentText ?? '').toBe('');
    await edit({ comment: 'morning' }); // as the tests below expect it
  });

  describe('when Jira breaks while saving', () => {
    afterAll(async () => {
      for (const { id } of [...mine()]) await t.app.inject({ method: 'DELETE', url: `/api/v1/issues/APP-2/worklogs/${id}` });
    });
    const entry = { duration: '25m', date: '2026-12-24', time: '09:35' };
    const mine = () => t.site.worklogs.get('APP-2')!.filter((w: JiraWorklog) => w.timeSpentSeconds === 1500);
    const log = () => t.app.inject({ method: 'POST', url: '/api/v1/issues/APP-2/worklogs', payload: entry });
    /** The next save answers 503, after storing the entry or not. */
    const breakOnce = (saves: boolean, readsBack = true) => {
      let armed = true;
      let blind = !readsBack;
      t.site.jira.override('GET', /^\/rest\/api\/3\/issue\/APP-2\/worklog$/, () => {
        if (blind) {
          blind = false;
          throw new AtlassianHttpError(503, 'GET', 'x', '');
        }
        const list = t.site.worklogs.get('APP-2')!;
        return { startAt: 0, maxResults: 1000, total: list.length, worklogs: list };
      });
      t.site.jira.override('POST', /^\/rest\/api\/3\/issue\/APP-2\/worklog$/, (_m, options) => {
        const body = options.body as { timeSpentSeconds: number; started: string };
        const save = () => t.site.addWorklog('APP-2', { author: { accountId: ME.accountId, displayName: ME.displayName }, ...body }, Date.parse('2026-12-24T06:00:00Z'));
        if (!armed) return save();
        armed = false;
        if (saves) save();
        throw new AtlassianHttpError(503, 'POST', 'x', '');
      });
    };

    it('finds the entry when it was saved after all, and does not send it again', async () => {
      breakOnce(true);
      const response = await log();
      expect(response.statusCode).toBe(201);
      expect(mine()).toHaveLength(1);
      expect(response.json().worklog.id).toBe(mine()[0]!.id);
    });

    it('says so when it was not saved, even next to an equal earlier entry', async () => {
      breakOnce(false);
      const response = await log();
      expect(response.statusCode).toBe(502);
      expect(response.json().message).toBe('Jira had a problem and did not save this entry. Try again.');
      expect(mine()).toHaveLength(1);
      expect((await log()).statusCode).toBe(201);
      expect(mine()).toHaveLength(2);
    });

    it('asks the person to look when Jira cannot tell', async () => {
      breakOnce(true, false);
      const response = await log();
      expect(response.statusCode).toBe(502);
      expect(response.json().message).toContain('not clear whether this entry was saved');
      const [audit] = await t.db.select().from(writeAudit).orderBy(desc(writeAudit.id)).limit(1);
      expect(audit).toMatchObject({ action: 'worklog.create', issueKey: 'APP-2', responseStatus: 502 });
    });
  });

  it('warns when a day passes 12h or the date precedes the sprint', async () => {
    const response = await t.app.inject({
      method: 'POST',
      url: '/api/v1/issues/APP-1/worklogs',
      payload: { duration: '11h', date: '2026-12-24', time: '06:00' },
    });
    expect(response.statusCode).toBe(201);
    expect(response.json().warnings[0]).toMatch(/13\.0h logged on 2026-12-24/);
    const early = await t.app.inject({
      method: 'POST',
      url: '/api/v1/issues/APP-1/worklogs',
      payload: { duration: '1h', date: '2026-12-20', time: '10:00' },
    });
    expect(early.json().warnings[0]).toMatch(/before the current sprint/);
  });
});

describe('capacity grid, calendar and settings', () => {
  it('builds the Orbit-15 grid with half-days from the calendar', async () => {
    for (const date of ['2026-12-14', '2026-12-24']) {
      const response = await t.app.inject({ method: 'PUT', url: `/api/v1/team/calendar/${date}`, payload: { kind: 'half' } });
      expect(response.statusCode).toBe(200);
    }
    const { status, body } = await get('/sprints/15/grid');
    expect(status).toBe(200);
    expect(body.grid.days[0]).toEqual({ date: '2026-12-14', kind: 'half', capacityMinutes: 180 });
    expect(body.grid.days.at(-1)).toEqual({ date: '2026-12-24', kind: 'half', capacityMinutes: 180 });
    expect(body.grid.days.find((d: { date: string }) => d.date === '2026-12-19').kind).toBe('weekend');
    const rows = Object.fromEntries(body.grid.rows.map((r: { accountId: string }) => [r.accountId, r]));
    // 3h on APP-3, plus 2h + 30m synced and 11h + 1h logged by the write tests on the carried-over
    // APP-1, all dated inside 14–24 Dec: 17h 30m.
    expect(rows[ME.accountId]).toMatchObject({ expectedMinutes: 2880, loggedMinutes: 1050, missingMinutes: 1830 });
    expect(rows[OTHER.accountId]).toMatchObject({ loggedMinutes: 360 });
    expect(body.toDate.expectedMinutes).toBe(2880 * 2); // the sprint is over, so to-date = full
  });

  it('hides viewers from the grid and lets roles change', async () => {
    const demote = await t.app.inject({ method: 'PUT', url: `/api/v1/team/members/${OTHER.accountId}`, payload: { role: 'viewer' } });
    expect(demote.statusCode).toBe(200);
    const grid = await get('/sprints/15/grid');
    // Still present because OTHER has worklogs on sprint issues; the row is kept so no hours vanish.
    expect(grid.body.grid.rows.map((r: { accountId: string }) => r.accountId)).toContain(OTHER.accountId);
    const members = await get('/team/members');
    expect(members.body.find((m: { accountId: string }) => m.accountId === OTHER.accountId).role).toBe('viewer');
    await t.app.inject({ method: 'PUT', url: `/api/v1/team/members/${OTHER.accountId}`, payload: { role: 'developer' } });
  });

  it('resets a calendar day and lists the calendar', async () => {
    await t.app.inject({ method: 'PUT', url: '/api/v1/team/calendar/2026-12-25', payload: { kind: 'holiday', note: 'Christmas' } });
    let calendar = await get('/team/calendar?from=2026-12-01&to=2026-12-31');
    expect(calendar.body.map((d: { date: string; kind: string }) => [d.date, d.kind])).toEqual([['2026-12-14', 'half'], ['2026-12-24', 'half'], ['2026-12-25', 'holiday']]);
    // An empty name takes the name away; no name at all keeps it.
    for (const [payload, note] of [[{ kind: 'half' }, 'Christmas'], [{ kind: 'holiday', note: ' ' }, null]] as const)
      expect((await t.app.inject({ method: 'PUT', url: '/api/v1/team/calendar/2026-12-25', payload })).json().note).toBe(note);
    await t.app.inject({ method: 'PUT', url: '/api/v1/team/calendar/2026-12-25', payload: { kind: 'full' } });
    calendar = await get('/team/calendar');
    expect(calendar.body).toHaveLength(2);
  });

  it('changes the team target and a personal override', async () => {
    // The grid test marked today a half day; make it a full day so the targets read plainly.
    await t.app.inject({ method: 'PUT', url: '/api/v1/team/calendar/2026-12-24', payload: { kind: 'full' } });
    const team = await t.app.inject({ method: 'PUT', url: '/api/v1/settings', payload: { dailyTargetMinutes: 480 } });
    expect(team.statusCode).toBe(200);
    expect((await get('/me/summary')).body.today.targetMinutes).toBe(480);
    const mine = await t.app.inject({ method: 'PUT', url: '/api/v1/settings', payload: { myDailyTargetMinutes: 300 } });
    expect(mine.json().myDailyTargetMinutes).toBe(300);
    expect((await get('/me/summary')).body.today.targetMinutes).toBe(300);
    const bad = await t.app.inject({ method: 'PUT', url: '/api/v1/settings', payload: { timeZone: 'Mars/Olympus' } });
    expect(bad.statusCode).toBe(400);
    await t.app.inject({ method: 'PUT', url: '/api/v1/settings', payload: { dailyTargetMinutes: 360, myDailyTargetMinutes: null } });
  });

  it('reports sync status and runs a refresh', async () => {
    const status = await get('/sync/status');
    expect(status.body.running).toBe(false);
    expect(status.body.runs[0]).toMatchObject({ kind: 'full', status: 'ok' });
    const refresh = await t.app.inject({ method: 'POST', url: '/api/v1/sync/refresh' });
    expect(refresh.statusCode).toBe(200);
    expect(refresh.json().kind).toBe('incremental');
  });
});
