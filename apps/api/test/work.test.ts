import { AtlassianHttpError } from '@workberry/core';
import { assigneeHistory, issues, reminders, writeAudit, workflowEdges } from '@workberry/db';
import { eq } from 'drizzle-orm';
import type { InjectOptions } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runReminderTick } from '../src/services/reminders';
import { fullSync } from '../src/services/sync';
import { shortestPath } from '../src/services/workflow';
import { createTestApp, ME, OTHER } from './helpers';

type TestApp = Awaited<ReturnType<typeof createTestApp>>;

let t: TestApp;

beforeAll(async () => {
  t = await createTestApp();
  await fullSync(t.ctx);
});
afterAll(() => t.close());

const call = async (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown) => {
  const options: InjectOptions = { method, url: `/api/v1${url}` };
  if (payload !== undefined) options.payload = payload as NonNullable<InjectOptions['payload']>;
  const response = await t.app.inject(options);
  const text: string = response.body;
  let body: unknown = text;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    // not JSON (CSV, empty)
  }
  return { status: response.statusCode, body: body as any, headers: response.headers, text };
};

describe('workflow learning and path finding', () => {
  it('learns one edge set per type × status during the full sync', async () => {
    const edges = await t.db.select().from(workflowEdges);
    const combos = new Set(edges.map((e) => `${e.issueType}:${e.fromStatus}`));
    // Story: In Progress, To Do; Bug: Done; Task: Done.
    expect(combos).toEqual(new Set(['Story:In Progress', 'Story:To Do', 'Bug:Done', 'Task:Done']));
    expect(edges.find((e) => e.fromStatus === 'In Progress' && e.toStatus === 'Code Integrated')?.transitionId).toBe('21');
  });

  it('finds the shortest path within three hops and refuses longer ones', () => {
    const edges = [
      { from: 'A', to: 'B', transitionId: '1', transitionName: 'ab' },
      { from: 'B', to: 'C', transitionId: '2', transitionName: 'bc' },
      { from: 'C', to: 'D', transitionId: '3', transitionName: 'cd' },
      { from: 'D', to: 'E', transitionId: '4', transitionName: 'de' },
      { from: 'A', to: 'D', transitionId: '5', transitionName: 'ad' },
    ];
    expect(shortestPath(edges, 'A', 'D')?.map((s) => s.transitionId)).toEqual(['5']);
    expect(shortestPath(edges, 'B', 'E')?.map((s) => s.transitionId)).toEqual(['2', '3', '4']);
    expect(shortestPath(edges, 'A', 'A')).toEqual([]);
    expect(shortestPath(edges.filter((e) => e.transitionId !== '5'), 'A', 'E')).toBeNull();
  });
});

describe('transitions', () => {
  it('lists the statuses a lead can pick', async () => {
    const { status, body } = await call('GET', '/transitions/statuses');
    expect(status).toBe(200);
    expect(body).toEqual(expect.arrayContaining(['To Do', 'In Progress', 'Code Integrated', 'Done']));
  });

  it('previews: already there, one hop, a learned multi-hop route, and no route within three hops', async () => {
    const { status, body } = await call('POST', '/transitions/plan', { keys: ['APP-2', 'APP-1'], target: 'In Progress' });
    expect(status).toBe(200);
    expect(body[0]).toMatchObject({ key: 'APP-2', status: 'ready', path: [{ from: 'To Do', to: 'In Progress', transitionId: '11' }] });
    expect(body[1]).toMatchObject({ key: 'APP-1', status: 'already', path: [] });

    // Done → To Do (learned from Bug:Done) then To Do → In Progress (learned from Story:To Do): types share the workflow.
    const reopen = await call('POST', '/transitions/plan', { keys: ['APP-3'], target: 'In Progress' });
    expect(reopen.body[0]).toMatchObject({ key: 'APP-3', status: 'ready', note: '2 hops' });
    expect(reopen.body[0].path.map((s: { to: string }) => s.to)).toEqual(['To Do', 'In Progress']);

    // Done → QA Testing would be four hops.
    const tooFar = await call('POST', '/transitions/plan', { keys: ['APP-3'], target: 'QA Testing' });
    expect(tooFar.body[0]).toMatchObject({ key: 'APP-3', status: 'unknown', path: [] });
    expect(tooFar.body[0].note).toContain('No known route from Done to QA Testing within 3 hops');
    expect(tooFar.body[0].note).toContain('APP-3 can move to: To Do');
    expect(t.site.transitions).toHaveLength(0);
  });

  it('walks one ticket through the workflow and remembers the route', async () => {
    for (const target of ['Code Integrated', 'QA Testing', 'Done']) {
      const { status, body } = await call('POST', '/transitions/execute', { keys: ['APP-1'], target });
      expect(status).toBe(200);
      expect(body[0]).toMatchObject({ key: 'APP-1', ok: true, to: target });
      expect(body[0].hops).toHaveLength(1);
    }
    expect(t.site.transitions.map((x) => x.to)).toEqual(['Code Integrated', 'QA Testing', 'Done']);
    const detail = await call('GET', '/issues/APP-1');
    expect(detail.body.issue).toMatchObject({ status: 'Done', statusCategory: 'done' });

    const plan = await call('POST', '/transitions/plan', { keys: ['APP-5'], target: 'Done' });
    expect(plan.body[0]).toMatchObject({ key: 'APP-5', status: 'ready', note: '3 hops' });
    expect(plan.body[0].path.map((s: { to: string }) => s.to)).toEqual(['Code Integrated', 'QA Testing', 'Done']);
  });

  it('bulk-moves with per-ticket results, three hops each, and audits every hop', async () => {
    const before = t.site.transitions.length;
    const { status, body } = await call('POST', '/transitions/execute', { keys: ['APP-5', 'APP-2', 'APP-4'], target: 'Done' });
    expect(status).toBe(200);
    const byKey = Object.fromEntries(body.map((r: { key: string }) => [r.key, r]));
    expect(byKey['APP-5']).toMatchObject({ ok: true, from: 'In Progress', to: 'Done' });
    expect(byKey['APP-5'].hops.map((h: { to: string }) => h.to)).toEqual(['Code Integrated', 'QA Testing', 'Done']);
    // To Do → Done is four hops: refused before the first move, so the ticket is not left half-way.
    expect(byKey['APP-2']).toMatchObject({ ok: false, from: 'To Do', to: 'To Do', hops: [] });
    expect(byKey['APP-2'].error).toContain('No known route from To Do to Done');
    expect(byKey['APP-4']).toMatchObject({ ok: true, hops: [] });
    expect(t.site.transitions.length - before).toBe(3);

    const audits = await t.db.select().from(writeAudit).where(eq(writeAudit.action, 'transition'));
    expect(audits.filter((a) => a.responseStatus === 204).length).toBe(6);
    expect(audits.some((a) => a.issueKey === 'APP-2' && a.responseStatus === 502)).toBe(true);
  });

  describe('when the ticket has moved in Jira since the last sync', () => {
    let app: TestApp;
    const move = async (path: string, keys: string[], target: string) => (await app.app.inject({ method: 'POST', url: `/api/v1/transitions/${path}`, payload: { keys, target } })).json();
    const inJira = (key: string, status: string, statusCategory: 'new' | 'indeterminate' | 'done') => Object.assign(app.site.issues.find((i) => i.key === key)!, { status, statusCategory });
    beforeAll(async () => {
      app = await createTestApp();
      await fullSync(app.ctx);
    });
    afterAll(() => app.close());

    it('plans and moves from where it really is', async () => {
      inJira('APP-2', 'Code Integrated', 'indeterminate'); // the cache still says To Do
      const [plan] = await move('plan', ['APP-2'], 'QA Testing');
      expect(plan).toMatchObject({ from: 'Code Integrated', status: 'ready', path: [{ to: 'QA Testing' }] });
      const [cached] = await app.db.select().from(issues).where(eq(issues.key, 'APP-2'));
      expect(cached).toMatchObject({ status: 'Code Integrated', statusCategory: 'indeterminate' });
      const [moved] = await move('execute', ['APP-2'], 'QA Testing');
      expect(moved).toMatchObject({ ok: true, from: 'Code Integrated', to: 'QA Testing' });
    });

    it('is fine with a ticket that is already there', async () => {
      inJira('APP-1', 'Done', 'done');
      const before = app.site.transitions.length;
      expect((await move('execute', ['APP-1'], 'Done'))[0]).toMatchObject({ ok: true, from: 'Done', to: 'Done', hops: [], error: null });
      expect(app.site.transitions).toHaveLength(before);
      const [cached] = await app.db.select().from(issues).where(eq(issues.key, 'APP-1'));
      expect(cached!.statusCategory).toBe('done');
      expect(cached!.doneAt).not.toBeNull();
    });

    it('learns no route the workflow does not have', async () => {
      const edges = await app.db.select().from(workflowEdges);
      const real = edges.every((e) => ({ 'To Do': ['In Progress'], 'In Progress': ['Code Integrated', 'To Do'], 'Code Integrated': ['QA Testing'], 'QA Testing': ['Done', 'In Progress'], Done: ['To Do'] })[e.fromStatus]!.includes(e.toStatus));
      expect(real).toBe(true);
    });

    it('carries on when Jira moved the ticket but broke while answering', async () => {
      let broken = true;
      app.site.jira.override('POST', /^\/rest\/api\/3\/issue\/APP-5\/transitions$/, () => {
        const from = app.site.issues.find((i) => i.key === 'APP-5')!.status;
        inJira('APP-5', from === 'In Progress' ? 'Code Integrated' : 'QA Testing', 'indeterminate');
        if (!broken) return undefined;
        broken = false;
        throw new AtlassianHttpError(502, 'POST', 'x', '');
      });
      const [result] = await move('execute', ['APP-5'], 'QA Testing');
      expect(result).toMatchObject({ ok: true, from: 'In Progress', to: 'QA Testing', error: null });
      expect(result.hops).toHaveLength(2);
    });
  });

  it('rejects an empty selection', async () => {
    const { status } = await call('POST', '/transitions/plan', { keys: [], target: 'Done' });
    expect(status).toBe(400);
  });
});

describe('comments', () => {
  it('reads comments live with mention text and flags mine', async () => {
    const { status, body } = await call('GET', '/issues/APP-1/comments');
    expect(status).toBe(200);
    expect(body).toHaveLength(1);
    expect(body[0]).toMatchObject({ authorDisplayName: OTHER.displayName, mine: false });
    expect(body[0].text).toBe('Can you look at the retry budget? @Me Dev');
  });

  it('posts plain text as ADF, turning @Display Name into a mention, and audits it', async () => {
    const { status, body } = await call('POST', '/issues/APP-1/comments', { text: 'Done, @Other Dev — see the PR.\n\n- retries capped\n- jitter added' });
    expect(status).toBe(201);
    expect(body).toMatchObject({ authorDisplayName: ME.displayName, mine: true });
    const posted = t.site.comments.get('APP-1')!.at(-1)!.body as { content: Array<{ type: string; content: Array<{ type: string; attrs?: { id: string } }> }> };
    expect(posted.content[0]!.type).toBe('paragraph');
    const mention = posted.content[0]!.content.find((n) => n.type === 'mention');
    expect(mention?.attrs?.id).toBe(OTHER.accountId);
    expect(posted.content[1]!.type).toBe('bulletList');
    expect(body.text).toContain('@Other Dev');

    const audits = await t.db.select().from(writeAudit).where(eq(writeAudit.action, 'comment'));
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ issueKey: 'APP-1', responseStatus: 201 });
  });

  it('rejects an empty comment and 404s an unknown ticket', async () => {
    expect((await call('POST', '/issues/APP-1/comments', { text: '   ' })).status).toBe(400);
    expect((await call('GET', '/issues/NOPE-1/comments')).status).toBe(404);
  });
});

describe('reports', () => {
  it('mirrors bug assignee history from the changelog', async () => {
    const rows = await t.db.select().from(assigneeHistory).orderBy(assigneeHistory.fromAt);
    expect(rows.map((r) => [r.accountId, r.toAt === null])).toEqual([
      [ME.accountId, false],
      [OTHER.accountId, true],
    ]);
    expect(rows[0]!.fromAt.toISOString()).toBe('2026-12-10T04:35:00.000Z');
  });

  it('answers "which bugs has this person had" for a past assignee', async () => {
    const mine = await call('GET', `/reports/bugs?accountId=${ME.accountId}`);
    expect(mine.status).toBe(200);
    expect(mine.body.bugs.map((b: { key: string }) => b.key)).toEqual(['APP-3']);
    expect(mine.body.bugs[0]).toMatchObject({ currentAssigneeAccountId: OTHER.accountId });
    expect(mine.body.bugs[0].heldBy.map((h: { accountId: string }) => h.accountId)).toEqual([ME.accountId, OTHER.accountId]);
    expect(mine.body.people.map((p: { accountId: string }) => p.accountId).sort()).toEqual([ME.accountId, OTHER.accountId].sort());

    const nobody = await call('GET', '/reports/bugs?accountId=unknown-account');
    expect(nobody.body.bugs).toEqual([]);
  });

  it('splits per-ticket time in a sprint by author, inside and outside the window', async () => {
    const { status, body } = await call('GET', '/reports/sprints/15/tickets');
    expect(status).toBe(200);
    expect(body.sprint.id).toBe(15);
    expect(body.window).toEqual({ firstDay: '2026-12-14', lastDay: '2026-12-24' });
    const app3 = body.tickets.find((x: { key: string }) => x.key === 'APP-3');
    expect(app3.inWindowMinutes).toBe(540);
    expect(app3.byAuthor).toEqual([
      { accountId: OTHER.accountId, displayName: OTHER.displayName, minutes: 360 },
      { accountId: ME.accountId, displayName: ME.displayName, minutes: 180 },
    ]);
    expect(body.authors.map((a: { accountId: string }) => a.accountId).sort()).toEqual([ME.accountId, OTHER.accountId].sort());
    expect(body.totals.inWindowMinutes).toBeGreaterThanOrEqual(540);
  });
});

describe('CSV export', () => {
  it('serves the grid as a CSV attachment with a Team row', async () => {
    const { status, headers, text } = await call('GET', '/sprints/15/grid.csv');
    expect(status).toBe(200);
    expect(headers['content-type']).toContain('text/csv');
    expect(headers['content-disposition']).toContain('Orbit-15-capacity.csv');
    const lines = text.trim().split('\n');
    expect(lines[0]).toMatch(/^Person,2026-12-14 \(/);
    expect(lines[0]).toContain('Outside window h');
    expect(lines.at(-1)!.startsWith('Team,')).toBe(true);
    expect(lines.some((l) => l.startsWith(`${ME.displayName},`))).toBe(true);
  });
});

describe('reminders', () => {
  it('starts disabled and validates the time and Slack URL', async () => {
    expect((await call('GET', '/me/reminders')).body).toMatchObject({ enabled: false, time: '17:30', inApp: true, slackWebhookUrl: null });
    expect((await call('PUT', '/me/reminders', { time: '25:00' })).status).toBe(400);
    expect((await call('PUT', '/me/reminders', { slackWebhookUrl: 'https://example.test/hook' })).status).toBe(400);
  });

  it('is due after the chosen time when below target, until acknowledged', async () => {
    // NOW is 11:30 IST on 24 Dec; ME has 2h logged that day (worklog 1) against a 6h target.
    const saved = await call('PUT', '/me/reminders', { enabled: true, time: '11:00', slackWebhookUrl: 'https://hooks.slack.com/services/T/B/x' });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ enabled: true, time: '11:00' });

    const pending = await call('GET', '/me/reminders/pending');
    expect(pending.body).toMatchObject({ date: '2026-12-24', due: true, acknowledged: false, targetMinutes: 360 });
    expect(pending.body.loggedMinutes).toBeGreaterThan(0);
    expect(pending.body.message).toMatch(/still to log/);

    expect((await call('POST', '/me/reminders/ack')).status).toBe(204);
    expect((await call('GET', '/me/reminders/pending')).body).toMatchObject({ due: false, acknowledged: true });

    await call('PUT', '/me/reminders', { time: '18:00' });
    expect((await call('GET', '/me/reminders/pending')).body.due).toBe(false);
    await call('PUT', '/me/reminders', { time: '11:00' });
  });

  it('sends one Slack message per day from the server tick', async () => {
    const sent: Array<{ url: string; body: string }> = [];
    const fetchImpl = async (url: string, init: { body: string }) => {
      sent.push({ url, body: init.body });
      return { ok: true, status: 200 };
    };
    expect(await runReminderTick(t.ctx, fetchImpl)).toBe(1);
    expect(sent[0]!.url).toBe('https://hooks.slack.com/services/T/B/x');
    expect(JSON.parse(sent[0]!.body).text).toContain(ME.displayName);
    expect(await runReminderTick(t.ctx, fetchImpl)).toBe(0);
    const [row] = await t.db.select().from(reminders).where(eq(reminders.userId, ME.accountId));
    expect(row?.lastSentOn).toBe('2026-12-24');
  });
});

describe('Confluence', () => {
  it('lists spaces and saves the space and parent page', async () => {
    const spaces = await call('GET', '/confluence/spaces');
    expect(spaces.status).toBe(200);
    // Both kinds of team space, by name; the type this site does not know is skipped.
    expect(spaces.body).toEqual([
      { id: '100', key: 'ENG', name: 'Engineering', url: 'https://fake.atlassian.net/wiki/spaces/ENG' },
      { id: '200', key: 'PLAT', name: 'Platform docs', url: 'https://fake.atlassian.net/wiki/spaces/PLAT' },
    ]);

    expect((await call('GET', '/confluence/settings')).body).toMatchObject({ configured: false, spaceId: null });
    expect((await call('PUT', '/confluence/settings', { spaceId: '999' })).status).toBe(404);
    const saved = await call('PUT', '/confluence/settings', { spaceId: '100', parentPageId: '124' });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ configured: true, spaceId: '100', spaceKey: 'ENG', spaceName: 'Engineering', parentPageId: '124' });
  });

  it('lists what is in a space as a tree, folders included', async () => {
    const { status, body } = await call('GET', '/confluence/spaces/200/pages');
    expect(status).toBe(200);
    expect(body).toMatchObject({ space: { id: '200', key: 'PLAT', name: 'Platform docs' }, homePageId: '201', truncated: false });
    const line = (e: { depth: number; kind: string; title: string }) => `${'  '.repeat(e.depth)}${e.kind}: ${e.title}`;
    expect(body.entries.map(line)).toEqual([
      'page: Platform home',
      '  page: Glossary',
      '  folder: Releases',
      '    folder: Old releases',
      '      page: Release 0.9',
      '  page: Runbook',
      'page: Under a whiteboard',
    ]);
    const by = (title: string) => body.entries.find((e: { title: string }) => e.title === title);
    expect(by('Release 0.9')).toEqual({
      id: '203',
      kind: 'page',
      title: 'Release 0.9',
      parentId: '301',
      depth: 3,
      url: 'https://fake.atlassian.net/wiki/spaces/PLAT/pages/203/Release%200.9',
      updatedAt: '2026-12-20T10:00:00.000Z',
      updatedBy: OTHER.displayName,
    });
    expect(by('Runbook').updatedBy).toBeNull();
    expect(by('Releases').url).toBe('https://fake.atlassian.net/wiki/spaces/PLAT/folder/300');
    expect((await call('GET', '/confluence/spaces/999/pages')).status).toBe(404);
    expect((await call('GET', '/confluence/spaces/nope/pages')).status).toBe(400);
  });

  it('keeps the parent page inside the chosen space', async () => {
    const elsewhere = await call('PUT', '/confluence/settings', { parentPageId: '202' });
    expect(elsewhere.status).toBe(400);
    expect(elsewhere.body.message).toContain('is not a page in the chosen Confluence space');
    expect((await call('GET', '/confluence/settings')).body).toMatchObject({ spaceId: '100', parentPageId: '124' });

    // Moving to another space drops a parent page that is not in it.
    expect((await call('PUT', '/confluence/settings', { spaceId: '200' })).body).toMatchObject({ spaceKey: 'PLAT', parentPageId: null });
    expect((await call('PUT', '/confluence/settings', { parentPageId: '202' })).body).toMatchObject({ spaceKey: 'PLAT', parentPageId: '202' });
    expect((await call('PUT', '/confluence/settings', { spaceId: null })).body).toEqual({ spaceId: null, spaceKey: null, spaceName: null, parentPageId: null, configured: false });
    expect((await call('PUT', '/confluence/settings', { spaceId: '100', parentPageId: '124' })).status).toBe(200);
  });

  it('publishes the sprint report once, then updates it in place', async () => {
    const before = t.site.pages.size;
    expect((await call('GET', '/sprints/15/report')).body).toBeNull();

    const first = await call('POST', '/sprints/15/report');
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ created: true, version: 1, title: 'Sprint Orbit-15 — capacity' });
    const page = t.site.pages.get(first.body.pageId)!;
    expect(page.parentId).toBe('124');
    expect(page.storage).toContain('<table>');
    expect(page.storage).toContain(ME.displayName);
    expect(page.storage).toContain('Generated by Workberry');

    const second = await call('POST', '/sprints/15/report');
    expect(second.body).toMatchObject({ created: false, version: 2, pageId: first.body.pageId });
    expect(t.site.pages.size).toBe(before + 1);

    const status = await call('GET', '/sprints/15/report');
    expect(status.body).toMatchObject({ pageId: first.body.pageId, version: 2 });
    expect(status.body.url).toContain('/wiki/spaces/ENG/pages/');
  });

  it('lists pages linked to a ticket from remote links and CQL search without duplicates', async () => {
    const { status, body } = await call('GET', '/issues/APP-1/pages');
    expect(status).toBe(200);
    const titles = body.map((p: { title: string; source: string }) => `${p.source}:${p.title}`);
    expect(titles).toContain('link:Retry design (APP-1)');
    expect(body.filter((p: { title: string }) => p.title === 'Retry design (APP-1)')).toHaveLength(1);
    const other = await call('GET', '/issues/APP-2/pages');
    expect(other.body).toEqual([expect.objectContaining({ source: 'search', title: 'Retry design (APP-1)', space: 'Engineering' })]);
  });

  it('searches the team’s space, whatever is typed', async () => {
    const asked: string[] = [];
    t.site.jira.override('GET', /^\/wiki\/rest\/api\/search$/, (_m, options) => {
      asked.push(String(options.query?.cql));
      return { results: [{ content: { id: '7', type: 'page', title: 'Release plan', _links: { webui: '/spaces/ENG/pages/7' } }, title: '@@@hl@@@Release@@@endhl@@@ plan', url: '/spaces/ENG/pages/7', lastModified: '2026-12-20T10:00:00.000Z' }] };
    });
    const { status, body } = await call('GET', `/confluence/search?q=${encodeURIComponent('Release APP-1')}`);
    expect(status).toBe(200);
    expect(body).toEqual([{ id: '7', title: 'Release plan', url: expect.stringMatching(/\/wiki\/spaces\/ENG\/pages\/7$/), lastUpdated: '2026-12-20T10:00:00.000Z' }]);
    // Quotes, wildcards and operators stay words.
    await call('GET', `/confluence/search?q=${encodeURIComponent('a" OR space = "HR" *b* -c')}`);
    expect(asked).toEqual([
      'space = "ENG" AND type = page AND (title ~ "release app-1*" OR text ~ "release app-1")',
      'space = "ENG" AND type = page AND (title ~ "a or space hr b c*" OR text ~ "a or space hr b c")',
    ]);
    expect((await call('GET', `/confluence/search?q=${encodeURIComponent('"*-')}`)).body).toEqual([]);
    expect((await call('GET', '/confluence/search?q=')).status).toBe(400);
    expect(asked).toHaveLength(2);
  });
});

describe('Jira webhooks', () => {
  it('describes the registration URL without leaking the secret', async () => {
    const { body } = await call('GET', '/webhooks/jira');
    expect(body.configured).toBe(true);
    expect(body.url).toBe('https://workberry.example.test/api/v1/webhooks/jira?team=default&secret=<JIRA_WEBHOOK_SECRET>');
    expect(body.events).toContain('worklog_created');
  });

  it('refuses a missing or wrong secret', async () => {
    expect((await call('POST', '/webhooks/jira', { webhookEvent: 'worklog_created' })).status).toBe(403);
    expect((await call('POST', '/webhooks/jira?secret=nope', { webhookEvent: 'worklog_created' })).status).toBe(403);
  });

  const hook = (payload: unknown) => call('POST', '/webhooks/jira?secret=test-webhook-secret-0123456789', payload);

  it('applies worklog created, updated and deleted events to the cache', async () => {
    const created = await hook({
      webhookEvent: 'worklog_created',
      worklog: { id: '777', issueId: '1002', author: { accountId: ME.accountId, displayName: ME.displayName }, started: '2026-12-24T10:30:00.000+0530', timeSpentSeconds: 3600, created: '2026-12-24T05:00:00.000Z', updated: '2026-12-24T05:00:00.000Z' },
    });
    expect(created.body).toEqual({ event: 'worklog_created', applied: true, reason: null });
    let detail = await call('GET', '/issues/APP-2/worklogs');
    expect(detail.body.some((w: { id: string }) => w.id === '777')).toBe(true);

    const updated = await hook({
      webhookEvent: 'worklog_updated',
      worklog: { id: '777', issueId: '1002', author: { accountId: ME.accountId, displayName: ME.displayName }, started: '2026-12-24T10:30:00.000+0530', timeSpentSeconds: 5400, created: '2026-12-24T05:00:00.000Z', updated: '2026-12-24T05:10:00.000Z' },
    });
    expect(updated.body.applied).toBe(true);
    detail = await call('GET', '/issues/APP-2/worklogs');
    expect(detail.body.find((w: { id: string }) => w.id === '777').timeSpentSeconds).toBe(5400);

    const deleted = await hook({ webhookEvent: 'worklog_deleted', worklog: { id: '777', issueId: '1002' } });
    expect(deleted.body.applied).toBe(true);
    detail = await call('GET', '/issues/APP-2/worklogs');
    expect(detail.body.some((w: { id: string }) => w.id === '777')).toBe(false);

    const again = await hook({ webhookEvent: 'worklog_deleted', worklog: { id: '777', issueId: '1002' } });
    expect(again.body).toMatchObject({ applied: false, reason: 'worklog was not cached' });
  });

  it('refreshes an issue on jira:issue_updated and ignores events outside scope', async () => {
    t.site.issues.find((i) => i.key === 'APP-5')!.summary = 'Teammate story (renamed)';
    const updated = await hook({ webhookEvent: 'jira:issue_updated', issue: { id: '1005', key: 'APP-5' } });
    expect(updated.body.applied).toBe(true);
    expect((await call('GET', '/issues/APP-5')).body.issue.summary).toBe('Teammate story (renamed)');

    const outside = await hook({ webhookEvent: 'jira:issue_updated', issue: { id: '4242', key: 'APP-4242' } });
    expect(outside.body).toMatchObject({ applied: false, reason: 'issue is outside the synced scope' });

    const unknown = await hook({ webhookEvent: 'sprint_started' });
    expect(unknown.body).toMatchObject({ applied: false });

    const info = await call('GET', '/webhooks/jira');
    expect(info.body.eventsLast24h).toBeGreaterThanOrEqual(4);
    expect(info.body.lastEventAt).toBeTruthy();
  });
});
