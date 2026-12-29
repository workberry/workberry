import { AtlassianHttpError } from '@workberry/core';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestApp, ME, OTHER, type FakeSite } from './helpers';

/** Wednesday 23 December 2026, the day before the tests' now, in the team's zone, India. */
const DATE = '2026-12-23';
const at = (time: string, date = DATE) => `${date}T${time}:00.000+0530`;
const DAY = [
  { start: '09:00', end: '13:00' },
  { start: '14:00', end: '18:00' },
];

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
  close = undefined;
});

async function setup(change: (site: FakeSite) => void = () => {}) {
  const t = await createTestApp();
  close = t.close;
  const { site } = t;
  // Only what a test puts there.
  for (const issue of site.issues) Object.assign(issue, { assignee: OTHER, status: 'To Do', statusCategory: 'new' });
  site.comments.clear();
  change(site);
  const call = async (method: 'GET' | 'PUT' | 'POST', url: string, payload?: object) => {
    const response = await t.app.inject({ method, url: `/api/v1${url}`, ...(payload ? { payload } : {}), headers: { origin: 'https://workberry.example.test' } });
    return { status: response.statusCode, body: response.json() as any };
  };
  return { ...t, call, hints: (date = DATE) => call('GET', `/me/days/${date}/hints`) };
}
const issue = (site: FakeSite, key: string) => site.issues.find((i) => i.key === key)!;

describe('day hints', () => {
  it('reads when a ticket was in hand from its history', async () => {
    const t = await setup((site) => {
      Object.assign(issue(site, 'APP-1'), {
        assignee: ME,
        status: 'Code Integrated',
        statusCategory: 'indeterminate',
        statusChanges: [
          { at: at('10:00'), from: 'To Do', to: 'In Progress', by: ME },
          { at: at('15:30'), from: 'In Progress', to: 'Code Integrated', by: ME },
        ],
      });
    });
    const { status, body } = await t.hints();
    expect(status).toBe(200);
    expect(body).toMatchObject({ date: DATE, targetMinutes: 360, workStatus: 'In Progress', partial: false });
    expect(body.tickets).toEqual([
      {
        key: 'APP-1',
        summary: 'Retry on 429',
        type: 'Story',
        status: 'Code Integrated',
        jiraUrl: 'https://fake.atlassian.net/browse/APP-1',
        stretches: [
          { start: 600, end: 930, status: 'In Progress', working: true, since: '2026-12-23T04:30:00.000Z' },
          { start: 930, end: 1440, status: 'Code Integrated', working: false, since: '2026-12-23T10:00:00.000Z' },
        ],
        moments: [
          { at: 600, kind: 'moved', text: 'To Do → In Progress' },
          { at: 930, kind: 'moved', text: 'In Progress → Code Integrated' },
        ],
      },
    ]);
  });

  it('sees a ticket that has been in progress since before, and one finished since', async () => {
    const t = await setup((site) => {
      Object.assign(issue(site, 'APP-1'), { assignee: ME, status: 'In Progress', statusCategory: 'indeterminate', statusChanges: [{ at: at('11:00', '2026-12-18'), from: 'To Do', to: 'In Progress', by: OTHER }] });
      Object.assign(issue(site, 'APP-2'), {
        assignee: ME,
        status: 'Done',
        statusCategory: 'done',
        statusChanges: [
          { at: at('16:00', '2026-12-22'), from: 'To Do', to: 'In Progress', by: ME },
          { at: at('09:00', '2026-12-24'), from: 'In Progress', to: 'Done', by: ME },
        ],
      });
    });
    const { tickets } = (await t.hints()).body;
    expect(tickets.map((x: any) => [x.key, x.stretches.map((s: any) => [s.start, s.end]), x.moments])).toEqual([
      ['APP-1', [[0, 1440]], []],
      ['APP-2', [[0, 1440]], []],
    ]);
    expect(tickets[0].stretches[0].since).toBe('2026-12-18T05:30:00.000Z');
  });

  it('counts a ticket only while it was theirs', async () => {
    const t = await setup((site) => {
      Object.assign(issue(site, 'APP-1'), { status: 'In Progress', statusCategory: 'indeterminate', assignee: OTHER, created: at('09:00', '2026-12-20'), assigneeChanges: [{ at: at('12:00'), from: ME, to: OTHER }] });
    });
    expect((await t.hints()).body.tickets[0].stretches).toMatchObject([{ start: 0, end: 720 }]);
  });

  it('lists what they wrote on any ticket that day, and nothing of others', async () => {
    const text = (words: string) => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: words }] }] });
    const comment = (id: string, author: typeof ME, created: string, words: string) => ({ id, author, created, updated: created, body: text(words) });
    const t = await setup((site) => {
      issue(site, 'APP-5').updated = at('15:20');
      site.comments.set('APP-5', [comment('1', ME, at('15:20'), 'Looks right to me'), comment('2', OTHER, at('15:30'), 'Thanks'), comment('3', ME, at('10:00', '2026-12-22'), 'Earlier')]);
      issue(site, 'APP-2').updated = at('15:20');
      site.comments.set('APP-2', [comment('4', OTHER, at('12:00'), 'Not mine')]);
    });
    expect((await t.hints()).body.tickets).toMatchObject([{ key: 'APP-5', stretches: [], moments: [{ at: 920, kind: 'commented', text: 'Looks right to me' }] }]);
  });

  it('takes the times of the day from the plan, then from the punches, else guesses', async () => {
    const t = await setup();
    expect((await t.hints()).body).toMatchObject({ spansFrom: 'guess', spans: [{ start: 600, end: 960 }] });
    await t.call('PUT', '/me/workday/usual', { windows: DAY, notify: false });
    expect((await t.hints()).body).toMatchObject({ spansFrom: 'planned', spans: [{ start: 540, end: 780 }, { start: 840, end: 1080 }] });
    await t.call('POST', '/me/workday/punches', { kind: 'in', time: '10:15' });
    // It is 11:30, so today ends there.
    expect((await t.hints('2026-12-24')).body).toMatchObject({ spansFrom: 'marked', spans: [{ start: 615, end: 690 }] });
  });

  it('says so when this Jira will not search the past, and still answers', async () => {
    const t = await setup((site) => {
      Object.assign(issue(site, 'APP-1'), { assignee: ME, status: 'In Progress', statusCategory: 'indeterminate' });
      const request = site.jira.request.bind(site.jira) as typeof site.jira.request;
      site.jira.request = async (method, path, options) => {
        if ((options?.body as { jql?: string } | undefined)?.jql?.includes(' WAS ')) throw new AtlassianHttpError(400, method, path, '{"errorMessages":["No history here"]}');
        return request(method, path, options);
      };
    });
    const { status, body } = await t.hints();
    expect(status).toBe(200);
    expect(body.partial).toBe(true);
    expect(body.tickets.map((x: any) => x.key)).toEqual(['APP-1']);
  });

  it('refuses days that are still to come, or are no days', async () => {
    const t = await setup();
    expect((await t.hints('2026-12-25')).status).toBe(400);
    expect((await t.hints('2026-02-31')).status).toBe(400);
  });

  it('only reads from Jira, and the ticket can then be logged on', async () => {
    const t = await setup((site) => {
      Object.assign(issue(site, 'APP-1'), { assignee: ME, status: 'In Progress', statusCategory: 'indeterminate' });
    });
    const before = t.site.jira.calls.length;
    await t.hints();
    const asked = t.site.jira.calls.slice(before);
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.filter((c) => c.method !== 'GET' && c.path !== '/rest/api/3/search/jql')).toEqual([]);
    const logged = await t.call('POST', '/issues/APP-1/worklogs', { timeSpentSeconds: 3600, date: DATE, time: '10:00' });
    expect(logged.status).toBe(201);
  });
});
