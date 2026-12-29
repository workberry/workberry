import { describe, expect, it, vi } from 'vitest';
import { createAtlassianHttp } from '../src/atlassian/http';
import {
  collect,
  getIssueWorklogs,
  getWorklogIdsUpdatedSince,
  searchIssues,
} from '../src/atlassian/jira';

const auth = { kind: 'basic' as const, email: 'dev@example.test', apiToken: 'token' };

function json(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

describe('searchIssues', () => {
  it('follows nextPageToken until isLast and ignores maxResults being capped', async () => {
    const bodies: unknown[] = [];
    const fetchImpl = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { nextPageToken?: string };
      bodies.push(body);
      if (!body.nextPageToken) return json({ issues: [{ id: '1', key: 'A-1', fields: {} }], nextPageToken: 't1' });
      if (body.nextPageToken === 't1') return json({ issues: [{ id: '2', key: 'A-2', fields: {} }], nextPageToken: 't2', isLast: false });
      return json({ issues: [{ id: '3', key: 'A-3', fields: {} }], isLast: true });
    });
    const http = createAtlassianHttp({ siteUrl: 'https://x.atlassian.net', auth, fetchImpl });

    const issues = await collect(searchIssues(http, { jql: 'sprint = 1', fields: ['summary'] }));

    expect(issues.map((issue) => issue.key)).toEqual(['A-1', 'A-2', 'A-3']);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(bodies[0]).toEqual({ jql: 'sprint = 1', fields: ['summary'], maxResults: 100 });
    expect(bodies[2]).toMatchObject({ nextPageToken: 't2' });
  });

  it('aborts on a repeated token instead of looping forever', async () => {
    const fetchImpl = vi.fn(async () => json({ issues: [], nextPageToken: 'same' }));
    const http = createAtlassianHttp({ siteUrl: 'https://x.atlassian.net', auth, fetchImpl });
    await expect(collect(searchIssues(http, { jql: 'x', fields: [] }))).rejects.toThrow(/repeated/);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});

describe('getIssueWorklogs', () => {
  it('pages with startAt until total is reached', async () => {
    const fetchImpl = vi.fn(async (url: unknown) => {
      const startAt = Number(new URL(String(url)).searchParams.get('startAt'));
      if (startAt === 0) return json({ startAt: 0, maxResults: 2, total: 3, worklogs: [{ id: 'w1' }, { id: 'w2' }] });
      return json({ startAt: 2, maxResults: 2, total: 3, worklogs: [{ id: 'w3' }] });
    });
    const http = createAtlassianHttp({ siteUrl: 'https://x.atlassian.net', auth, fetchImpl });
    const worklogs = await getIssueWorklogs(http, 'A-1', 2);
    expect(worklogs.map((w) => w.id)).toEqual(['w1', 'w2', 'w3']);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});

describe('getWorklogIdsUpdatedSince', () => {
  it('walks pages by advancing since to until', async () => {
    const sinces: string[] = [];
    const fetchImpl = vi.fn(async (url: unknown) => {
      const since = new URL(String(url)).searchParams.get('since') ?? '';
      sinces.push(since);
      if (since === '100') return json({ values: [{ worklogId: 1, updatedTime: 150 }], since: 100, until: 200, lastPage: false });
      return json({ values: [{ worklogId: 2, updatedTime: 250 }], since: 200, until: 300, lastPage: true });
    });
    const http = createAtlassianHttp({ siteUrl: 'https://x.atlassian.net', auth, fetchImpl });
    await expect(getWorklogIdsUpdatedSince(http, 100)).resolves.toEqual({ ids: [1, 2], until: 300 });
    expect(sinces).toEqual(['100', '200']);
  });
});
