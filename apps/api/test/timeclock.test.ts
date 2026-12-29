/**
 * The time clock's own API. Every request the "clock" sees here goes to a scripted fake handed in
 * as `fetchImpl`: nothing in these tests may reach a network, and nothing is sent unless a route
 * behind a button was called.
 */
import { workPunches } from '@workberry/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resetClockTokens } from '../src/services/timeclock';
import { fullSync } from '../src/services/sync';
import { createTestApp, ME } from './helpers';

const DAY = [{ start: '09:00', end: '18:00' }];
const SECRET_NAME = 'TIME_CLOCK_TEST_SECRET';

type Sent = { url: string; method: string; headers: Record<string, string>; body: string | null };

const config = (over: object = {}) => ({
  mode: 'direct',
  auth: { kind: 'apiKey', header: 'X-API-KEY', envKey: SECRET_NAME },
  checkIn: {
    method: 'POST',
    url: 'https://clock.example.test/punch',
    headers: [{ name: 'Content-Type', value: 'application/json' }],
    body: '{"type":"{{kind}}","day":"{{date}}","at":"{{time}}"}',
  },
  checkOut: { method: 'POST', url: 'https://clock.example.test/punch', headers: [], body: '{"type":"{{kind}}"}' },
  ...over,
});

describe('the time clock’s own API', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  let sent: Sent[];
  /** What the fake clock answers next, by URL. */
  let answers: Map<string, { status: number; body: string }>;

  beforeEach(async () => {
    resetClockTokens();
    process.env[SECRET_NAME] = 'shh-key-42';
    sent = [];
    answers = new Map([
      ['https://clock.example.test/punch', { status: 200, body: '{"ok":true}' }],
      ['https://auth.example.test/login', { status: 200, body: '{"access_token":"jwt-1"}' }],
    ]);
    t = await createTestApp({
      fetchImpl: (async (input: string | URL, init?: RequestInit) => {
        const url = String(input);
        sent.push({ url, method: init?.method ?? 'GET', headers: { ...(init?.headers as Record<string, string>) }, body: (init?.body as string | undefined) ?? null });
        const answer = answers.get(url);
        if (!answer) throw new TypeError(`fetch failed: nothing at ${url}`);
        return new Response(answer.body, { status: answer.status });
      }) as typeof fetch,
    });
  });
  afterEach(async () => {
    delete process.env[SECRET_NAME];
    await t.close();
  });

  const call = async (method: 'GET' | 'PUT' | 'POST', url: string, payload?: unknown, as?: string) => {
    const response = await t.app.inject({ method, url: `/api/v1${url}`, ...(payload === undefined ? {} : { payload: payload as object }), ...(as ? { headers: { authorization: `Bearer ${as}` } } : {}) });
    return { status: response.statusCode, body: response.json() };
  };
  const signIn = async (email: string) => (await call('POST', '/auth/token', { email, apiToken: 'sandbox-token-000', client: 'mobile' })).body.token as string;
  const save = (body: object | null = config()) => call('PUT', '/team/timeclock', { config: body });

  it('starts off, and a direct punch says so', async () => {
    expect((await call('GET', '/team/timeclock')).body).toEqual({ config: null, envKeys: [] });
    expect((await call('GET', '/me/workday')).body.clockDirect).toBeNull();
    expect((await call('POST', '/me/workday/clock', { kind: 'in' })).status).toBe(409);
    expect(sent).toHaveLength(0);
  });

  it('is saved by a lead, not by a member, and only when it holds together', async () => {
    const saved = await save();
    expect(saved.status).toBe(200);
    expect(saved.body.config.mode).toBe('direct');
    expect(saved.body.envKeys).toEqual([{ key: SECRET_NAME, set: true }]);
    delete process.env[SECRET_NAME];
    expect((await call('GET', '/team/timeclock')).body.envKeys).toEqual([{ key: SECRET_NAME, set: false }]);
    expect((await call('GET', '/me/workday')).body.clockDirect).toEqual({ in: true, out: true });

    expect((await save(config({ checkIn: null, checkOut: null }))).status).toBe(400);
    await fullSync(t.ctx);
    const other = await signIn('other@example.test');
    expect((await call('PUT', '/team/timeclock', { config: null }, other)).status).toBe(403);
    expect((await call('POST', '/team/timeclock/test', { kind: 'in' }, other)).status).toBe(403);
    expect(sent).toHaveLength(0);
  });

  it('previews with the secret masked, sending nothing', async () => {
    await save();
    const { status, body } = await call('GET', '/team/timeclock/preview?kind=in');
    expect(status).toBe(200);
    expect(body.url).toBe('https://clock.example.test/punch');
    expect(body.headers).toContainEqual({ name: 'X-API-KEY', value: '••••••' });
    expect(body.body).toContain('"day":"2026-12-24"');
    expect(body.missing).toEqual([]);
    expect(JSON.stringify(body)).not.toContain('shh-key-42');
    delete process.env[SECRET_NAME];
    expect((await call('GET', '/team/timeclock/preview?kind=in')).body.missing).toEqual([SECRET_NAME]);
    expect(sent).toHaveLength(0);
  });

  it('sends a real test punch for a lead, marking nothing here', async () => {
    await save();
    const { status, body } = await call('POST', '/team/timeclock/test', { kind: 'in' });
    expect(status).toBe(200);
    expect(body).toMatchObject({ ok: true, status: 200, reason: null, body: '{"ok":true}' });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ url: 'https://clock.example.test/punch', method: 'POST', headers: { 'X-API-KEY': 'shh-key-42', 'Content-Type': 'application/json' } });
    expect(JSON.parse(sent[0]!.body!)).toEqual({ type: 'in', day: '2026-12-24', at: '11:30' });
    expect((await call('GET', '/me/workday')).body.lastPunch).toBeNull();
  });

  it('refuses to send while a secret is missing, naming it', async () => {
    await save();
    delete process.env[SECRET_NAME];
    const { status, body } = await call('POST', '/team/timeclock/test', { kind: 'in' });
    expect(status).toBe(400);
    expect(body.message).toContain(SECRET_NAME);
    expect(sent).toHaveLength(0);
  });

  it('direct punch: sends, then marks here; a refused punch marks nothing', async () => {
    await save();
    await call('PUT', '/me/workday/usual', { windows: DAY, notify: false });
    const punched = await call('POST', '/me/workday/clock', { kind: 'in' });
    expect(punched.status).toBe(200);
    expect(punched.body.attempt).toMatchObject({ ok: true, status: 200 });
    expect(punched.body.workday.lastPunch).toEqual({ kind: 'in', time: '11:30' });

    answers.set('https://clock.example.test/punch', { status: 503, body: 'down for maintenance' });
    const refused = await call('POST', '/me/workday/clock', { kind: 'out' });
    expect(refused.status).toBe(200);
    expect(refused.body.attempt).toMatchObject({ ok: false, status: 503, reason: 'The clock answered HTTP 503', body: 'down for maintenance' });
    expect(refused.body.workday.lastPunch).toEqual({ kind: 'in', time: '11:30' });
    expect(await t.db.select().from(workPunches)).toHaveLength(1);

    answers.delete('https://clock.example.test/punch');
    const gone = await call('POST', '/me/workday/clock', { kind: 'out' });
    expect(gone.body.attempt).toMatchObject({ ok: false, status: 0 });
    expect(gone.body.attempt.reason).toContain('could not be reached');
  });

  it('with the page mode the buttons stay links, even with requests saved', async () => {
    await save(config({ mode: 'open' }));
    expect((await call('GET', '/me/workday')).body.clockDirect).toBeNull();
    expect((await call('POST', '/me/workday/clock', { kind: 'in' })).status).toBe(409);
    expect(sent).toHaveLength(0);
  });

  it('fetches a short-lived token once and reuses it while it is good', async () => {
    await save(
      config({
        auth: {
          kind: 'token',
          request: { method: 'POST', url: 'https://auth.example.test/login', headers: [], body: '{"key":"{{env:TIME_CLOCK_TEST_SECRET}}"}' },
          tokenPath: 'access_token',
          lifetimeMinutes: 30,
        },
      }),
    );
    await call('PUT', '/me/workday/usual', { windows: DAY, notify: false });
    await call('POST', '/me/workday/clock', { kind: 'in' });
    const test = await call('POST', '/team/timeclock/test', { kind: 'out' });
    expect(test.body.ok).toBe(true);
    const logins = sent.filter((s) => s.url.includes('auth.example.test'));
    expect(logins).toHaveLength(1);
    expect(logins[0]!.body).toContain('shh-key-42');
    const punches = sent.filter((s) => s.url.includes('clock.example.test'));
    expect(punches).toHaveLength(2);
    for (const punch of punches) expect(punch.headers.Authorization).toBe('Bearer jwt-1');
  });

  it('says what is wrong when the token answer holds no token', async () => {
    answers.set('https://auth.example.test/login', { status: 200, body: '{"error":"locked"}' });
    await save(config({ auth: { kind: 'token', request: { method: 'POST', url: 'https://auth.example.test/login', headers: [], body: null }, tokenPath: 'access_token', lifetimeMinutes: 30 } }));
    const { status, body } = await call('POST', '/team/timeclock/test', { kind: 'in' });
    expect(status).toBe(400);
    expect(body.message).toContain('access_token');
  });
});
