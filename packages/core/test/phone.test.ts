import { describe, expect, it, vi } from 'vitest';
import { createPhoneJira, isRefused, JiraUnreachable, phoneErrorMessage } from '../src/phone';

const LOGIN = { siteUrl: 'https://acme.atlassian.net', email: 'zoë@example.test', apiToken: 'pretend' };
const reply = (status: number, body = '{}') => new Response(body, { status });
const jira = (fetchImpl: typeof fetch, timeoutMs = 1000) => createPhoneJira(LOGIN, { fetchImpl, timeoutMs, sleep: async () => undefined });

describe('Jira from a phone', () => {
  it('says who is asking with the token alone', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => reply(200, '{"ok":true}'));
    expect(await jira(fetchImpl).request('GET', '/x')).toEqual({ ok: true });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('https://acme.atlassian.net/x');
    expect(init).toMatchObject({ credentials: 'omit', cache: 'no-store', headers: { Authorization: `Basic ${Buffer.from('zoë@example.test:pretend').toString('base64')}`, 'X-Atlassian-Token': 'no-check' } });
  });

  it('calls every lost answer unreachable, one that breaks off or never comes too', async () => {
    const broken = { ok: true, status: 200, headers: new Headers(), text: async () => Promise.reject(new Error('socket closed')) } as unknown as Response;
    const never: typeof fetch = (_, init) => new Promise((_resolve, reject) => init!.signal!.addEventListener('abort', () => reject(new Error('aborted'))));
    await expect(jira(async () => Promise.reject(new Error('The Internet connection appears to be offline.'))).request('GET', '/x')).rejects.toBeInstanceOf(JiraUnreachable);
    await expect(jira(async () => broken).request('POST', '/x')).rejects.toBeInstanceOf(JiraUnreachable);
    await expect(jira(never, 10).request('POST', '/x')).rejects.toBeInstanceOf(JiraUnreachable);
  });

  it('sends a new entry once when Jira breaks, and again only when Jira had not started', async () => {
    const breaks = vi.fn<typeof fetch>(async () => reply(503));
    await expect(jira(breaks).request('POST', '/x', { body: {} })).rejects.toMatchObject({ status: 503 });
    expect(breaks).toHaveBeenCalledTimes(1);
    const busy = vi.fn<typeof fetch>().mockResolvedValueOnce(reply(429)).mockResolvedValueOnce(reply(200));
    await jira(busy).request('POST', '/x', { body: {} });
    expect(busy).toHaveBeenCalledTimes(2);
  });

  it('puts errors in words', async () => {
    const error = async (status: number, body = '') => jira(async () => reply(status, body)).request('POST', '/x').catch((e: unknown) => e);
    const refused = await error(401);
    expect(isRefused(refused)).toBe(true);
    expect(phoneErrorMessage(refused)).toContain('does not accept this token');
    expect(phoneErrorMessage(await error(400, '{"errorMessages":["No time tracking here"]}'))).toBe('Jira: No time tracking here');
    expect(phoneErrorMessage(await error(503))).toContain('Try again');
  });
});
