import { describe, expect, it, vi } from 'vitest';
import { getSpacePages, getTeamSpaces } from '../src/atlassian/confluence';
import { createAtlassianHttp } from '../src/atlassian/http';
import { getUserNames } from '../src/atlassian/jira';

const auth = { kind: 'basic' as const, email: 'dev@example.test', apiToken: 'token' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const client = (answer: (url: URL) => Response) => {
  const fetchImpl = vi.fn(async (url: unknown) => answer(new URL(String(url))));
  return { fetchImpl, http: createAtlassianHttp({ siteUrl: 'https://x.atlassian.net', auth, fetchImpl, maxRetries: 0 }) };
};
const byType: Record<string, { id: string; key: string; name: string }[]> = {
  global: [{ id: '1', key: 'B', name: 'Billing' }],
  collaboration: [{ id: '2', key: 'A', name: 'Apps' }],
  knowledge_base: [{ id: '3', key: 'C', name: 'Care' }],
};

describe('getTeamSpaces', () => {
  it('asks for every kind of team space and sorts them together', async () => {
    const { http } = client((url) => json({ results: byType[url.searchParams.get('type')!], _links: {} }));
    expect((await getTeamSpaces(http)).map((s) => s.name)).toEqual(['Apps', 'Billing', 'Care']);
  });

  it('puts up with a site that does not know the newer types, but not with other failures', async () => {
    const old = client((url) => (url.searchParams.get('type') === 'global' ? json({ results: byType.global, _links: {} }) : json({ message: 'Unknown type' }, 400)));
    expect((await getTeamSpaces(old.http)).map((s) => s.name)).toEqual(['Billing']);
    const refused = client((url) => (url.searchParams.get('type') === 'collaboration' ? json({}, 403) : json({ results: [], _links: {} })));
    await expect(getTeamSpaces(refused.http)).rejects.toThrow();
    const broken = client(() => json({}, 400));
    await expect(getTeamSpaces(broken.http)).rejects.toThrow();
  });
});

describe('getSpacePages', () => {
  const page = (n: number) => ({ id: String(n), title: `Page ${n}` });
  it('follows the cursor to the end', async () => {
    const { http } = client((url) =>
      url.searchParams.get('cursor') === 'two' ? json({ results: [page(2)], _links: {} }) : json({ results: [page(1)], _links: { next: '/wiki/api/v2/spaces/9/pages?cursor=two' } }),
    );
    expect(await getSpacePages(http, '9')).toEqual({ pages: [page(1), page(2)], truncated: false });
  });

  it('stops after 1000 pages and says so', async () => {
    const { http, fetchImpl } = client((url) => {
      const from = Number(url.searchParams.get('cursor') ?? 0);
      return json({ results: Array.from({ length: 250 }, (_, i) => page(from + i)), _links: { next: `/wiki/api/v2/spaces/9/pages?cursor=${from + 250}` } });
    });
    const { pages, truncated } = await getSpacePages(http, '9');
    expect([pages.length, truncated, fetchImpl.mock.calls.length]).toEqual([1000, true, 4]);
  });
});

describe('getUserNames', () => {
  it('asks for 50 people at a time and leaves out the ones the site no longer knows', async () => {
    const { http, fetchImpl } = client((url) => json({ values: url.searchParams.getAll('accountId').filter((id) => id !== 'u7').map((id) => ({ accountId: id, displayName: id.toUpperCase() })) }));
    const names = await getUserNames(http, Array.from({ length: 60 }, (_, i) => `u${i}`));
    expect([names.size, names.get('u59'), names.has('u7'), fetchImpl.mock.calls.length]).toEqual([59, 'U59', false, 2]);
    expect((await getUserNames(http, [])).size).toBe(0);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});
