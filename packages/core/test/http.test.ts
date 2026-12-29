import { describe, expect, it, vi } from 'vitest';
import { AtlassianHttpError, createAtlassianHttp, createLimiter, isOutcomeUnknown } from '../src/atlassian/http';
import { createWorklog, getWorklogsByIds, searchIssues, collect } from '../src/atlassian/jira';

const auth = { kind: 'basic' as const, email: 'dev@example.test', apiToken: 'token' };

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

describe('createAtlassianHttp', () => {
  it('sends Basic auth and parses JSON', async () => {
    const fetchImpl = vi.fn(async (input: URL | Request | string, init?: RequestInit) => {
      expect(String(input)).toBe('https://x.atlassian.net/rest/api/3/myself?expand=groups');
      expect((init?.headers as Record<string, string>).Authorization).toBe(
        'Basic ' + Buffer.from('dev@example.test:token').toString('base64'),
      );
      return jsonResponse(200, { accountId: '1' });
    });
    const http = createAtlassianHttp({ siteUrl: 'https://x.atlassian.net/', auth, fetchImpl });
    await expect(
      http.request('GET', '/rest/api/3/myself', { query: { expand: 'groups' } }),
    ).resolves.toEqual({ accountId: '1' });
    expect(http.stats).toEqual({ requests: 1, retries: 0 });
  });

  it('retries on 429 honouring Retry-After, then succeeds', async () => {
    const sleeps: number[] = [];
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(429, { msg: 'slow down' }, { 'retry-after': '2' }))
      .mockResolvedValueOnce(jsonResponse(503, { msg: 'blip' }))
      .mockResolvedValueOnce(jsonResponse(200, { ok: true }));
    const http = createAtlassianHttp({
      siteUrl: 'https://x.atlassian.net',
      auth,
      fetchImpl,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    await expect(http.request('GET', '/x')).resolves.toEqual({ ok: true });
    expect(sleeps).toEqual([2000, 1000]);
    expect(http.stats).toEqual({ requests: 3, retries: 2 });
  });

  it('gives up after maxRetries and throws AtlassianHttpError', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(500, { boom: true }));
    const http = createAtlassianHttp({
      siteUrl: 'https://x.atlassian.net',
      auth,
      fetchImpl,
      maxRetries: 2,
      sleep: async () => {},
    });
    await expect(http.request('GET', '/x')).rejects.toBeInstanceOf(AtlassianHttpError);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  describe('writes', () => {
    const client = (...responses: Response[]) => {
      const fetchImpl = vi.fn(async () => responses.shift()!);
      return { fetchImpl, http: createAtlassianHttp({ siteUrl: 'https://x.atlassian.net', auth, fetchImpl, sleep: async () => {} }) };
    };
    const entry = { timeSpentSeconds: 3600, started: '2026-12-24T10:00:00.000+0530' };

    it('sends a new worklog once when Jira breaks, since it may have been saved', async () => {
      const { http, fetchImpl } = client(jsonResponse(503, { msg: 'blip' }), jsonResponse(201, { id: '2' }));
      const error = await createWorklog(http, 'APP-1', entry).catch((e: unknown) => e);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(isOutcomeUnknown(error)).toBe(true);
    });

    it('still waits out a rate limit, which Jira answers before doing anything', async () => {
      const { http, fetchImpl } = client(jsonResponse(429, {}), jsonResponse(201, { id: '1' }));
      await expect(createWorklog(http, 'APP-1', entry)).resolves.toEqual({ id: '1' });
      expect(fetchImpl).toHaveBeenCalledTimes(2);
    });

    it('repeats the lookups Jira happens to serve over POST', async () => {
      const lookup = client(jsonResponse(502, {}), jsonResponse(200, []));
      await expect(getWorklogsByIds(lookup.http, [1])).resolves.toEqual([]);
      const search = client(jsonResponse(500, {}), jsonResponse(200, { issues: [], isLast: true }));
      await expect(collect(searchIssues(search.http, { jql: 'x', fields: [] }))).resolves.toEqual([]);
    });

    it('knows a refusal from an unclear outcome', () => {
      expect(isOutcomeUnknown(new AtlassianHttpError(400, 'POST', '/x', ''))).toBe(false);
      expect(isOutcomeUnknown(new TypeError('fetch failed'))).toBe(true);
      expect(isOutcomeUnknown(new Error('anything else'))).toBe(false);
    });
  });

  it('does not retry 4xx other than 429', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(404, { errorMessages: ['nope'] }));
    const http = createAtlassianHttp({ siteUrl: 'https://x.atlassian.net', auth, fetchImpl });
    const error = await http.request('GET', '/missing').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AtlassianHttpError);
    expect((error as AtlassianHttpError).status).toBe(404);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('returns undefined for 204', async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 204 }));
    const http = createAtlassianHttp({ siteUrl: 'https://x.atlassian.net', auth, fetchImpl });
    await expect(http.request('POST', '/transitions', { body: { id: '3' } })).resolves.toBeUndefined();
  });
});

describe('createLimiter', () => {
  it('never runs more than max tasks at once', async () => {
    const limit = createLimiter(2);
    let active = 0;
    let peak = 0;
    const task = () =>
      limit(async () => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((resolve) => setTimeout(resolve, 5));
        active -= 1;
        return active;
      });
    await Promise.all([task(), task(), task(), task(), task()]);
    expect(peak).toBe(2);
  });

  it('keeps going after a rejected task', async () => {
    const limit = createLimiter(1);
    await expect(limit(async () => Promise.reject(new Error('x')))).rejects.toThrow('x');
    await expect(limit(async () => 'ok')).resolves.toBe('ok');
  });
});
