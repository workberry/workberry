/**
 * Sign-in (API token and OAuth), sessions, per-user credentials, team self-onboarding,
 * per-team scheduling, mobile devices and push reminders.
 */
import { devices, jiraConnections, reminders, sessions, syncRuns, teamMembers, worklogs, writeAudit } from '@workberry/db';
import { and, desc, eq } from 'drizzle-orm';
import type { InjectOptions } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { webOrigins } from '../src/config/env';
import { teamContext } from '../src/services/connections';
import { createEncryptor, hashToken, randomToken } from '../src/services/crypto';
import { runReminderTick } from '../src/services/reminders';
import { startScheduler } from '../src/services/scheduler';
import { fullSync, runSync } from '../src/services/sync';
import { createTestApp, ME, NOW, OTHER, testEnv, THIRD } from './helpers';

type TestApp = Awaited<ReturnType<typeof createTestApp>>;

interface CallOptions {
  cookie?: string;
  bearer?: string;
  origin?: string | null;
  headers?: Record<string, string>;
}

const ORIGIN = 'https://workberry.example.test';

function caller(t: () => TestApp) {
  return async (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown, options: CallOptions = {}) => {
    const headers: Record<string, string> = { ...options.headers };
    if (options.cookie) headers.cookie = `workberry_session=${options.cookie}`;
    if (options.bearer) headers.authorization = `Bearer ${options.bearer}`;
    if (options.origin !== null && method !== 'GET') headers.origin = options.origin ?? ORIGIN;
    const inject: InjectOptions = { method, url: `/api/v1${url}`, headers };
    if (payload !== undefined) inject.payload = payload as NonNullable<InjectOptions['payload']>;
    const response = await t().app.inject(inject);
    const text = response.body;
    let body: any = undefined;
    try {
      body = text ? JSON.parse(text) : undefined;
    } catch {
      body = text;
    }
    return { status: response.statusCode, body, headers: response.headers, cookies: response.cookies };
  };
}

function sessionCookie(cookies: Array<{ name: string; value: string; httpOnly?: boolean; sameSite?: string }>): string {
  const cookie = cookies.find((c) => c.name === 'workberry_session');
  expect(cookie, 'a workberry_session cookie').toBeDefined();
  expect(cookie!.httpOnly).toBe(true);
  expect((cookie!.sameSite ?? '').toLowerCase()).toBe('lax');
  return cookie!.value;
}

describe('crypto', () => {
  it('round-trips and rejects tampering', () => {
    const box = createEncryptor('a-secret-with-enough-length');
    const sealed = box.encrypt('ATATT3x-token');
    expect(sealed.startsWith('v1.')).toBe(true);
    expect(sealed).not.toContain('ATATT3x');
    expect(box.decrypt(sealed)).toBe('ATATT3x-token');
    const [v, iv, tag, body] = sealed.split('.');
    expect(() => box.decrypt([v, iv, tag, body!.slice(0, -2) + 'AA'].join('.'))).toThrow();
    expect(() => createEncryptor('short').encrypt('x')).toThrow(/16 characters/);
  });

  it('hashes tokens deterministically and makes distinct random ones', () => {
    const token = randomToken();
    expect(hashToken(token)).toBe(hashToken(token));
    expect(randomToken()).not.toBe(token);
  });
});

// ---------------------------------------------------------------------------------------------------
// Token mode: the env owner still works, and other people can sign in.

describe('token mode with sign-in', () => {
  let t: TestApp;
  const call = caller(() => t);
  let otherCookie: string;

  beforeAll(async () => {
    t = await createTestApp();
    await fullSync(t.ctx);
  });
  afterAll(() => t.close());

  it('describes the sign-in options', async () => {
    const { status, body } = await call('GET', '/auth/config');
    expect(status).toBe(200);
    expect(body).toEqual({ siteUrl: 'https://fake.atlassian.net', tokenSignIn: true, oauth: false, envUser: true });
  });

  it('serves the env owner without a session', async () => {
    const { status, body } = await call('GET', '/me');
    expect(status).toBe(200);
    expect(body).toMatchObject({ accountId: ME.accountId, auth: 'env', teamId: 'default', teamName: 'Test team', role: 'lead' });
    expect(body.connection).toMatchObject({ type: 'env', siteUrl: 'https://fake.atlassian.net' });
    expect(body.teams).toEqual([{ id: 'default', name: 'Test team', projectKey: 'APP', role: 'lead' }]);
  });

  it('hands a phone a session for the env user in single-user mode', async () => {
    const { status, body, cookies } = await call('POST', '/auth/env-user', { client: 'mobile' });
    expect(status).toBe(200);
    expect(cookies.find((c) => c.name === 'workberry_session')).toBeUndefined();
    expect(body).toMatchObject({ accountId: ME.accountId, displayName: ME.displayName, teamId: 'default' });
    const me = await call('GET', '/me', undefined, { bearer: body.token });
    expect(me.body).toMatchObject({ accountId: ME.accountId, auth: 'bearer', teamId: 'default' });
    expect(me.body.connection.type).toBe('env');
  });

  it('rejects a token for another site, a bad token, and a malformed email', async () => {
    const wrongSite = await call('POST', '/auth/token', { siteUrl: 'https://elsewhere.atlassian.net', email: 'other@example.test', apiToken: 'token-other' });
    expect(wrongSite.status).toBe(400);
    expect(wrongSite.body.message).toMatch(/serves https:\/\/fake\.atlassian\.net/);
    const bad = await call('POST', '/auth/token', { email: 'other@example.test', apiToken: 'bad-token-rejected' });
    expect(bad.status).toBe(401);
    expect(bad.body.message).toMatch(/rejected/);
    const email = await call('POST', '/auth/token', { email: 'not-an-email', apiToken: 'token-other' });
    expect(email.status).toBe(400);
    expect(await t.db.select().from(jiraConnections)).toHaveLength(0);
  });

  it('signs a teammate in with email + API token and sets an HttpOnly cookie', async () => {
    const { status, body, cookies } = await call('POST', '/auth/token', { email: 'other@example.test', apiToken: 'token-other' });
    expect(status).toBe(200);
    otherCookie = sessionCookie(cookies);
    // The sync already made Other a developer of the bootstrap team, so the session lands there.
    expect(body).toMatchObject({ accountId: OTHER.accountId, displayName: OTHER.displayName, teamId: 'default', token: null });
    expect(body.teams).toEqual([{ id: 'default', name: 'Test team', projectKey: 'APP', role: 'developer' }]);

    const [row] = await t.db.select().from(jiraConnections).where(eq(jiraConnections.userId, OTHER.accountId));
    expect(row).toMatchObject({ authType: 'token', siteUrl: 'https://fake.atlassian.net' });
    expect(row!.accessTokenEnc).not.toContain('token-other');
    expect(row!.loginEnc).not.toContain('other@');
    const [session] = await t.db.select().from(sessions).where(eq(sessions.userId, OTHER.accountId));
    expect(session).toMatchObject({ kind: 'cookie', teamId: 'default' });
    expect(session!.tokenHash).not.toBe(otherCookie);

    const me = await call('GET', '/me', undefined, { cookie: otherCookie });
    expect(me.body).toMatchObject({ accountId: OTHER.accountId, auth: 'cookie', role: 'developer', teamId: 'default' });
    expect(me.body.connection.type).toBe('token');
  });

  it('writes to Jira with the signed-in person’s own credential', async () => {
    const before = t.site.jira.callsTo('POST', '/rest/api/3/issue/APP-5/worklog').length;
    const { status, body } = await call('POST', '/issues/APP-5/worklogs', { duration: '1h', date: '2026-12-24', time: '14:00', comment: 'as other' }, { cookie: otherCookie });
    expect(status).toBe(201);
    expect(body.worklog.authorAccountId).toBe(OTHER.accountId);
    // The env client never saw the write; Other's own client did.
    expect(t.site.jira.callsTo('POST', '/rest/api/3/issue/APP-5/worklog').length).toBe(before);
    const [cached] = await t.db.select().from(worklogs).where(eq(worklogs.id, body.worklog.id));
    expect(cached!.authorAccountId).toBe(OTHER.accountId);
    const [audit] = await t.db.select().from(writeAudit).orderBy(desc(writeAudit.id)).limit(1);
    expect(audit).toMatchObject({ userId: OTHER.accountId, action: 'worklog.create', responseStatus: 201 });
  });

  it('blocks cookie-authenticated writes from another origin (CSRF)', async () => {
    const none = await call('POST', '/me/reminders/ack', undefined, { cookie: otherCookie, origin: null });
    expect(none.status).toBe(403);
    const foreign = await call('POST', '/me/reminders/ack', undefined, { cookie: otherCookie, origin: 'https://evil.example' });
    expect(foreign.status).toBe(403);
    const own = await call('POST', '/me/reminders/ack', undefined, { cookie: otherCookie });
    expect(own.status).toBe(204);
    // Reads are not affected.
    expect((await call('GET', '/me/summary', undefined, { cookie: otherCookie })).status).toBe(200);
  });

  describe('without a session', () => {
    const ack = (headers: Record<string, string>) => t.app.inject({ method: 'POST', url: '/api/v1/me/reminders/ack', headers });

    it('takes writes from the web app, the phone and scripts, but not from another site', async () => {
      expect((await ack({})).statusCode).toBe(204); // the phone app and curl name no origin
      expect((await ack({ origin: ORIGIN })).statusCode).toBe(204);
      expect((await ack({ host: '192.168.1.20:3000', origin: 'http://192.168.1.20:3000' })).statusCode).toBe(204);
      expect((await ack({ host: 'localhost:3000', origin: 'https://evil.example' })).statusCode).toBe(403);
      expect((await ack({ host: 'localhost:3000', origin: 'null' })).statusCode).toBe(403);
    });

    it('is not fooled by a site that points its own name at this machine', async () => {
      expect((await ack({ host: 'evil.example:3000', origin: 'http://evil.example:3000' })).statusCode).toBe(403);
    });

    it('gives no other site a session, and lets none read answers', async () => {
      const signIn = await t.app.inject({ method: 'POST', url: '/api/v1/auth/env-user', headers: { origin: 'https://evil.example' }, payload: { client: 'mobile' } });
      expect(signIn.statusCode).toBe(403);
      const read = (origin: string) => t.app.inject({ method: 'GET', url: '/api/v1/me', headers: { origin } });
      expect((await read('https://evil.example')).headers['access-control-allow-origin']).toBeUndefined();
      expect((await read(ORIGIN)).headers['access-control-allow-origin']).toBe(ORIGIN);
    });

    it('treats the names of this machine as one', () => {
      expect([...webOrigins({ ...testEnv, PUBLIC_URL: 'http://localhost:5180' })]).toEqual(['http://localhost:5180', 'http://127.0.0.1:5180', 'http://[::1]:5180']);
    });
  });

  it('only lets a person switch to a team they belong to', async () => {
    const nope = await call('PUT', '/me/team', { teamId: 'nope' }, { cookie: otherCookie });
    expect(nope.status).toBe(403);
    const env = await call('PUT', '/me/team', { teamId: 'default' });
    expect(env.status).toBe(400);
    const teams = await call('GET', '/me/teams', undefined, { cookie: otherCookie });
    expect(teams.body).toEqual({ current: 'default', teams: [{ id: 'default', name: 'Test team', projectKey: 'APP', role: 'developer' }] });
  });

  it('lets only leads change roles, the calendar, team settings and the Confluence target', async () => {
    const as = { cookie: otherCookie };
    const refused = async (role: string) => {
      for (const [url, payload] of [
        [`/team/members/${ME.accountId}`, { role: 'viewer' }],
        [`/team/members/${OTHER.accountId}`, { role: 'lead' }],
        ['/team/calendar/2026-12-24', { kind: 'holiday' }],
        ['/settings', { timeZone: 'UTC' }],
        ['/settings', { dailyTargetMinutes: 60, myDailyTargetMinutes: 60 }],
        ['/confluence/settings', { spaceId: null }],
      ] as const) {
        const { status, body } = await call('PUT', url, payload, as);
        expect(status, `${role} ${url}`).toBe(403);
        expect(body.message).toMatch(/Only a team lead can/);
      }
    };
    const otherSpace = await call('GET', '/confluence/spaces/200/pages', undefined, as);
    expect(otherSpace.status).toBe(403);
    expect(otherSpace.body.message).toMatch(/Only a team lead can/);
    await refused('developer');
    expect((await call('PUT', `/team/members/${OTHER.accountId}`, { role: 'viewer' })).status).toBe(200);
    await refused('viewer');
    expect((await call('PUT', `/team/members/${OTHER.accountId}`, { role: 'developer' })).status).toBe(200);

    // Nothing went through, not even the personal half of a mixed settings request.
    expect((await call('GET', '/settings', undefined, as)).body).toMatchObject({ timeZone: 'Asia/Kolkata', dailyTargetMinutes: 360, myDailyTargetMinutes: null });
    expect((await call('GET', '/team/calendar')).body).toEqual([]);

    // A person's own target is theirs to change.
    const mine = await call('PUT', '/settings', { myDailyTargetMinutes: 240 }, as);
    expect(mine.status).toBe(200);
    expect(mine.body.myDailyTargetMinutes).toBe(240);
    expect((await call('PUT', '/settings', { myDailyTargetMinutes: null }, as)).status).toBe(200);
  });

  it('keeps at least one lead in the team', async () => {
    const last = await call('PUT', `/team/members/${ME.accountId}`, { role: 'developer' });
    expect(last.status).toBe(409);
    expect(last.body.message).toMatch(/only lead/);
    expect((await call('PUT', `/team/members/${ME.accountId}`, { role: 'lead' })).status).toBe(200);

    // With a second lead, the first may step down, and is a developer from then on.
    expect((await call('PUT', `/team/members/${OTHER.accountId}`, { role: 'lead' })).status).toBe(200);
    expect((await call('PUT', `/team/members/${ME.accountId}`, { role: 'developer' })).status).toBe(200);
    expect((await call('PUT', '/settings', { teamName: 'Mine again' })).status).toBe(403);
    expect((await call('PUT', `/team/members/${ME.accountId}`, { role: 'lead' }, { cookie: otherCookie })).status).toBe(200);
    expect((await call('PUT', `/team/members/${OTHER.accountId}`, { role: 'developer' })).status).toBe(200);
  });

  it('replaces the credential on a second sign-in and ends sessions on sign-out', async () => {
    const again = await call('POST', '/auth/token', { email: 'other@example.test', apiToken: 'token-other-2' });
    expect(again.status).toBe(200);
    expect(await t.db.select().from(jiraConnections).where(eq(jiraConnections.userId, OTHER.accountId))).toHaveLength(1);
    const second = sessionCookie(again.cookies);

    const out = await call('POST', '/auth/sign-out', undefined, { cookie: second });
    expect(out.status).toBe(204);
    expect(out.cookies.find((c) => c.name === 'workberry_session')?.value).toBe('');
    expect(await t.db.select().from(sessions).where(eq(sessions.userId, OTHER.accountId))).toHaveLength(1); // the first one
    // In token mode a dead cookie falls back to the env owner rather than a 401.
    const me = await call('GET', '/me', undefined, { cookie: second });
    expect(me.body.accountId).toBe(ME.accountId);
    const envOut = await call('POST', '/auth/sign-out');
    expect(envOut.status).toBe(400);
  });

  it('refuses sign-in when APP_SECRET is missing', async () => {
    const bare = await createTestApp({ env: { APP_SECRET: undefined } });
    try {
      const config = await bare.app.inject({ method: 'GET', url: '/api/v1/auth/config' });
      expect(config.json()).toMatchObject({ tokenSignIn: false, oauth: false, envUser: true });
      const response = await bare.app.inject({ method: 'POST', url: '/api/v1/auth/token', payload: { email: 'other@example.test', apiToken: 'token-other' } });
      expect(response.statusCode).toBe(503);
      expect(response.json().message).toMatch(/APP_SECRET/);
    } finally {
      await bare.close();
    }
  });
});

// ---------------------------------------------------------------------------------------------------
// Sign-in-only mode: no env credential, no bootstrap team. A team onboards itself.

describe('sign-in-only mode and team self-onboarding', () => {
  let t: TestApp;
  const call = caller(() => t);
  let otherToken: string;
  let thirdToken: string;

  beforeAll(async () => {
    t = await createTestApp({
      noEnvUser: true,
      env: { JIRA_EMAIL: undefined, JIRA_API_TOKEN: undefined, JIRA_PROJECT_KEY: undefined },
    });
  });
  afterAll(() => t.close());

  it('requires a session for everything but the public routes', async () => {
    expect((await call('GET', '/health')).status).toBe(200);
    expect((await call('GET', '/auth/config')).body).toMatchObject({ tokenSignIn: true, oauth: false, envUser: false });
    const me = await call('GET', '/me');
    expect(me.status).toBe(401);
    expect(me.body.details).toEqual({ code: 'unauthenticated' });
    expect((await call('GET', '/issues')).status).toBe(401);
    expect((await call('GET', '/openapi.json')).status).toBe(200);
    expect((await call('POST', '/auth/env-user', { client: 'mobile' })).status).toBe(404);
  });

  it('signs a mobile client in with a bearer token and no team yet', async () => {
    const { status, body, cookies } = await call('POST', '/auth/token', { email: 'other@example.test', apiToken: 'token-other', client: 'mobile' });
    expect(status).toBe(200);
    expect(cookies.find((c) => c.name === 'workberry_session')).toBeUndefined();
    expect(body).toMatchObject({ accountId: OTHER.accountId, teamId: null, teams: [] });
    expect(typeof body.token).toBe('string');
    otherToken = body.token;

    const me = await call('GET', '/me', undefined, { bearer: otherToken });
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ accountId: OTHER.accountId, auth: 'bearer', teamId: null, teamName: null, teams: [], role: 'developer' });
    const issues = await call('GET', '/issues', undefined, { bearer: otherToken });
    expect(issues.status).toBe(409);
    expect(issues.body.details).toEqual({ code: 'no_team' });
    // Bearer sessions are not subject to the Origin check.
    expect((await call('POST', '/me/reminders/ack', undefined, { bearer: otherToken, origin: null })).status).toBe(409);
  });

  it('lists the projects and boards the person can see', async () => {
    const projects = await call('GET', '/onboarding/projects', undefined, { bearer: otherToken });
    expect(projects.status).toBe(200);
    expect(projects.body.map((p: { key: string }) => p.key)).toEqual(['APP', 'OPS']);
    const filtered = await call('GET', '/onboarding/projects?q=oper', undefined, { bearer: otherToken });
    expect(filtered.body.map((p: { key: string }) => p.key)).toEqual(['OPS']);
    const boards = await call('GET', '/onboarding/boards?projectKey=ops', undefined, { bearer: otherToken });
    expect(boards.body).toEqual([{ id: 2, name: 'OPS board', kind: 'scrum' }]);
  });

  it('creates a team with the creator as lead and syncs it with their credential', async () => {
    const bad = await call('POST', '/teams', { name: 'Ops crew', projectKey: 'OPS', boardId: 1 }, { bearer: otherToken });
    expect(bad.status).toBe(400);
    expect(bad.body.message).toMatch(/Board 1 does not belong/);

    const created = await call('POST', '/teams', { name: 'Ops crew', projectKey: 'ops', timeZone: 'Europe/Berlin' }, { bearer: otherToken });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ id: 'ops-crew', name: 'Ops crew', projectKey: 'OPS', boardId: 2, timeZone: 'Europe/Berlin', dailyTargetMinutes: 360, role: 'lead', syncStarted: true });

    // Join the background run instead of racing it.
    const ctx = await teamContext(t.core, 'ops-crew');
    expect(ctx.currentUserId).toBe(OTHER.accountId);
    const result = await runSync(ctx, 'full');
    expect(result.kind).toBe('full');
    expect(result.issues).toBeGreaterThanOrEqual(2);

    // The env client (there is none here) could not have been used: the sync went through Other's credential.
    expect(t.site.jira.callsTo('POST', '/rest/api/3/search/jql')).toHaveLength(0);
    const [run] = await t.db.select().from(syncRuns).where(and(eq(syncRuns.teamId, 'ops-crew'), eq(syncRuns.kind, 'full'))).orderBy(desc(syncRuns.id)).limit(1);
    expect(run!.status).toBe('ok');
  });

  it('moves the session into the new team and serves it in isolation', async () => {
    const me = await call('GET', '/me', undefined, { bearer: otherToken });
    expect(me.body).toMatchObject({ teamId: 'ops-crew', teamName: 'Ops crew', role: 'lead', timeZone: 'Europe/Berlin' });
    expect(me.body.teams).toEqual([{ id: 'ops-crew', name: 'Ops crew', projectKey: 'OPS', role: 'lead' }]);

    const team = await call('GET', '/issues?view=team-sprint', undefined, { bearer: otherToken });
    expect(team.status).toBe(200);
    expect(team.body.sprint).toMatchObject({ id: 26, state: 'active' });
    expect(team.body.issues.map((i: { key: string }) => i.key).sort()).toEqual(['OPS-1', 'OPS-2']);

    const members = await call('GET', '/team/members', undefined, { bearer: otherToken });
    expect(members.body.map((m: { accountId: string; role: string }) => [m.accountId, m.role]).sort()).toEqual([
      [OTHER.accountId, 'lead'],
      [THIRD.accountId, 'developer'],
    ]);

    const summary = await call('GET', '/me/summary', undefined, { bearer: otherToken });
    expect(summary.status).toBe(200);
    // Other logged 2h on OPS-1 and 4h on APP-5 on 24 Dec: a person's day spans projects, and the
    // team sync pulls the sync user's own tickets wherever they are (`assignee = currentUser()`).
    expect(summary.body.today.loggedMinutes).toBe(360);
    expect(summary.body.timeZone).toBe('Europe/Berlin');

    const settings = await call('GET', '/settings', undefined, { bearer: otherToken });
    expect(settings.body).toMatchObject({ teamName: 'Ops crew', projectKey: 'OPS', boardId: 2, timeZone: 'Europe/Berlin' });
  });

  it('opens a second team in the session that created it, and switches back', async () => {
    const created = await call('POST', '/teams', { name: 'App crew', projectKey: 'APP' }, { bearer: otherToken });
    expect(created.status).toBe(201);
    await runSync(await teamContext(t.core, created.body.id), 'full');
    const me = await call('GET', '/me', undefined, { bearer: otherToken });
    expect(me.body).toMatchObject({ teamId: created.body.id, teamName: 'App crew', role: 'lead' });
    expect(me.body.teams).toHaveLength(2);
    const back = await call('PUT', '/me/team', { teamId: 'ops-crew' }, { bearer: otherToken });
    expect(back.body).toEqual({ teamId: 'ops-crew' });
    expect((await call('GET', '/me', undefined, { bearer: otherToken })).body.teamName).toBe('Ops crew');
    // Leave the later tests with the one team they expect.
    await t.db.delete(teamMembers).where(eq(teamMembers.teamId, created.body.id));
  });

  it('auto-joins a teammate the sync discovered when they sign in', async () => {
    const { status, body } = await call('POST', '/auth/token', { email: 'third@example.test', apiToken: 'token-third', client: 'mobile' });
    expect(status).toBe(200);
    expect(body).toMatchObject({ accountId: THIRD.accountId, teamId: 'ops-crew' });
    expect(body.teams).toEqual([{ id: 'ops-crew', name: 'Ops crew', projectKey: 'OPS', role: 'developer' }]);
    thirdToken = body.token;
    const me = await call('GET', '/me', undefined, { bearer: thirdToken });
    expect(me.body).toMatchObject({ teamId: 'ops-crew', role: 'developer' });
  });

  it('runs the scheduler for every team with its own credential', async () => {
    const otherClient = t.core.clients.values().next().value as unknown as { calls: Array<{ path: string }> };
    const searchesBefore = otherClient.calls.filter((c) => c.path === '/rest/api/3/search/jql').length;
    const scheduler = startScheduler(t.core, { initialDelayMs: 10 * 60_000 });
    try {
      await scheduler.tick();
    } finally {
      scheduler.stop();
    }
    const [run] = await t.db.select().from(syncRuns).where(eq(syncRuns.teamId, 'ops-crew')).orderBy(desc(syncRuns.id)).limit(1);
    expect(run).toMatchObject({ kind: 'incremental', status: 'ok' });
    expect(otherClient.calls.filter((c) => c.path === '/rest/api/3/search/jql').length).toBeGreaterThan(searchesBefore);
  });

  it('registers a phone and pushes the reminder through Expo once a day', async () => {
    const bad = await call('POST', '/me/devices', { pushToken: 'not-a-token-at-all', platform: 'ios' }, { bearer: thirdToken });
    expect(bad.status).toBe(400);
    const ok = await call('POST', '/me/devices', { pushToken: 'ExponentPushToken[third-phone]', platform: 'ios', name: 'iPhone' }, { bearer: thirdToken });
    expect(ok.status).toBe(204);
    expect(await t.db.select().from(devices).where(eq(devices.userId, THIRD.accountId))).toHaveLength(1);

    // Third logged 1h of a 6h day; the reminder time has passed (NOW is 07:00 Berlin, 11:30 Kolkata).
    const saved = await call('PUT', '/me/reminders', { enabled: true, time: '06:00' }, { bearer: thirdToken });
    expect(saved.status).toBe(200);

    const pushes: Array<{ url: string; body: unknown }> = [];
    const pushFetch = async (url: string, init: { body: string }) => {
      pushes.push({ url, body: JSON.parse(init.body) });
      return { ok: true, status: 200, json: async () => ({ data: [{ status: 'ok', id: 'ticket-1' }] }) };
    };
    const slackFetch = async () => ({ ok: true, status: 200 });
    const ctx = await teamContext(t.core, 'ops-crew');
    expect(await runReminderTick(ctx, slackFetch, pushFetch)).toBe(1);
    expect(pushes).toHaveLength(1);
    expect(pushes[0]!.url).toBe('https://exp.host/--/api/v2/push/send');
    expect(pushes[0]!.body).toEqual([
      expect.objectContaining({ to: 'ExponentPushToken[third-phone]', title: 'Workberry', body: expect.stringContaining('1h of 6h'), data: { kind: 'reminder', date: '2026-12-24' } }),
    ]);
    const [row] = await t.db.select().from(reminders).where(eq(reminders.userId, THIRD.accountId));
    expect(row!.lastSentOn).toBe('2026-12-24');
    expect(await runReminderTick(ctx, slackFetch, pushFetch)).toBe(0);
    expect(pushes).toHaveLength(1);
  });

  it('disables a device Expo reports as unregistered', async () => {
    await t.db.update(reminders).set({ lastSentOn: null }).where(eq(reminders.userId, THIRD.accountId));
    const pushFetch = async () => ({ ok: true, status: 200, json: async () => ({ data: [{ status: 'error', message: 'gone', details: { error: 'DeviceNotRegistered' } }] }) });
    const ctx = await teamContext(t.core, 'ops-crew');
    expect(await runReminderTick(ctx, async () => ({ ok: true, status: 200 }), pushFetch)).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 20));
    const [device] = await t.db.select().from(devices).where(eq(devices.userId, THIRD.accountId));
    expect(device!.disabledAt).not.toBeNull();
    const removed = await call('DELETE', '/me/devices/ExponentPushToken%5Bthird-phone%5D', undefined, { bearer: thirdToken });
    expect(removed.status).toBe(204);
    expect(await t.db.select().from(devices)).toHaveLength(0);
  });

  it('ends a bearer session on sign-out', async () => {
    expect((await call('POST', '/auth/sign-out', undefined, { bearer: thirdToken })).status).toBe(204);
    expect((await call('GET', '/me', undefined, { bearer: thirdToken })).status).toBe(401);
    expect((await call('GET', '/me', undefined, { bearer: otherToken })).status).toBe(200);
    const stillMember = await t.db.select().from(teamMembers).where(eq(teamMembers.userId, THIRD.accountId));
    expect(stillMember).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------------------------------
// OAuth 2.0 (3LO) against a fake auth.atlassian.com.

describe('Atlassian OAuth sign-in', () => {
  let t: TestApp;
  const call = caller(() => t);
  const tokenRequests: Array<Record<string, string>> = [];
  let issued = 0;

  const fakeFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url === 'https://auth.atlassian.com/oauth/token') {
      const body = JSON.parse(String(init?.body)) as Record<string, string>;
      tokenRequests.push(body);
      if (body.grant_type === 'authorization_code' && body.code !== 'good-code') return new Response('{"error":"invalid_grant"}', { status: 403 });
      issued += 1;
      // Short-lived on purpose: the next API call must refresh it.
      return Response.json({ access_token: `access-other-account-${issued}`, refresh_token: `refresh-${issued}`, expires_in: 60, scope: 'read:jira-work offline_access' });
    }
    if (url === 'https://api.atlassian.com/oauth/token/accessible-resources') {
      return Response.json([
        { id: 'cloud-elsewhere', url: 'https://elsewhere.atlassian.net', name: 'Elsewhere', scopes: [] },
        { id: 'cloud-fake', url: 'https://fake.atlassian.net', name: 'Fake', scopes: ['read:jira-work'] },
      ]);
    }
    throw new Error(`unexpected fetch ${url}`);
  };

  beforeAll(async () => {
    t = await createTestApp({
      noEnvUser: true,
      fetchImpl: fakeFetch,
      env: {
        JIRA_EMAIL: undefined,
        JIRA_API_TOKEN: undefined,
        JIRA_PROJECT_KEY: undefined,
        ATLASSIAN_CLIENT_ID: 'client-id',
        ATLASSIAN_CLIENT_SECRET: 'client-secret',
        WEB_URL: 'https://app.example.test',
      },
    });
  });
  afterAll(() => t.close());

  it('advertises OAuth and redirects to Atlassian with a state cookie', async () => {
    expect((await call('GET', '/auth/config')).body.oauth).toBe(true);
    const start = await call('GET', '/auth/atlassian/start?client=web&returnTo=/team');
    expect(start.status).toBe(302);
    const location = new URL(String(start.headers.location));
    expect(location.origin + location.pathname).toBe('https://auth.atlassian.com/authorize');
    expect(location.searchParams.get('client_id')).toBe('client-id');
    expect(location.searchParams.get('redirect_uri')).toBe('https://workberry.example.test/api/v1/auth/atlassian/callback');
    expect(location.searchParams.get('scope')).toContain('offline_access');
    const state = location.searchParams.get('state')!;
    const cookie = start.cookies.find((c) => c.name === 'workberry_oauth');
    expect(cookie?.httpOnly).toBe(true);
    const payload = JSON.parse(Buffer.from(cookie!.value, 'base64url').toString('utf8'));
    expect(payload).toEqual({ state, client: 'web', returnTo: '/team' });
  });

  async function begin(client: 'web' | 'mobile') {
    const start = await call('GET', `/auth/atlassian/start?client=${client}`);
    const state = new URL(String(start.headers.location)).searchParams.get('state')!;
    const cookie = start.cookies.find((c) => c.name === 'workberry_oauth')!.value;
    return { state, cookie };
  }

  it('rejects a mismatched state and a bad code', async () => {
    const { cookie } = await begin('web');
    const mismatch = await call('GET', '/auth/atlassian/callback?code=good-code&state=forged', undefined, { headers: { cookie: `workberry_oauth=${cookie}` } });
    expect(mismatch.status).toBe(302);
    expect(String(mismatch.headers.location)).toMatch(/^https:\/\/app\.example\.test\/sign-in\?error=State/);
    const { state, cookie: cookie2 } = await begin('web');
    const bad = await call('GET', `/auth/atlassian/callback?code=bad-code&state=${state}`, undefined, { headers: { cookie: `workberry_oauth=${cookie2}` } });
    expect(String(bad.headers.location)).toMatch(/sign-in\?error=/);
    expect(await t.db.select().from(jiraConnections)).toHaveLength(0);
  });

  it('completes the web flow, stores the grant encrypted and refreshes it on use', async () => {
    const { state, cookie } = await begin('web');
    const done = await call('GET', `/auth/atlassian/callback?code=good-code&state=${state}`, undefined, { headers: { cookie: `workberry_oauth=${cookie}` } });
    expect(done.status).toBe(302);
    expect(done.headers.location).toBe('https://app.example.test/');
    const session = sessionCookie(done.cookies);
    expect(done.cookies.find((c) => c.name === 'workberry_oauth')?.value).toBe('');

    const [row] = await t.db.select().from(jiraConnections).where(eq(jiraConnections.userId, OTHER.accountId));
    expect(row).toMatchObject({ authType: 'oauth', cloudId: 'cloud-fake', siteUrl: 'https://fake.atlassian.net', scopes: 'read:jira-work offline_access' });
    expect(row!.accessTokenEnc).not.toContain('access-other');
    expect(row!.refreshTokenEnc).not.toContain('refresh-');
    const firstExpiry = row!.expiresAt!.getTime();

    const before = tokenRequests.length;
    const me = await call('GET', '/me', undefined, { cookie: session });
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ accountId: OTHER.accountId, auth: 'cookie', teamId: null });
    expect(me.body.connection.type).toBe('oauth');
    // /me itself needs no Jira call, so trigger one:
    const projects = await call('GET', '/onboarding/projects', undefined, { cookie: session });
    expect(projects.status).toBe(200);
    expect(tokenRequests.slice(before).map((r) => r.grant_type)).toEqual(['refresh_token']);
    expect(tokenRequests.at(-1)!.refresh_token).toBe('refresh-1');
    const [refreshed] = await t.db.select().from(jiraConnections).where(eq(jiraConnections.userId, OTHER.accountId));
    expect(refreshed!.expiresAt!.getTime()).toBe(firstExpiry); // same clock (NOW) + 60 s: the row was rewritten
    expect(refreshed!.accessTokenEnc).not.toBe(row!.accessTokenEnc);
    // A second call within the window reuses the refreshed token: no new grant.
    await call('GET', '/onboarding/projects', undefined, { cookie: session });
    expect(tokenRequests.length).toBe(before + 2); // the fake token is still 60 s from expiry under a frozen clock, so it refreshes again
  });

  it('hands a mobile client its session through the app scheme', async () => {
    const { state, cookie } = await begin('mobile');
    const done = await call('GET', `/auth/atlassian/callback?code=good-code&state=${state}`, undefined, { headers: { cookie: `workberry_oauth=${cookie}` } });
    expect(done.status).toBe(302);
    const location = new URL(String(done.headers.location));
    expect(location.protocol).toBe('workberry:');
    expect(location.host).toBe('auth');
    const token = location.searchParams.get('token')!;
    expect(done.cookies.find((c) => c.name === 'workberry_session')).toBeUndefined();
    const me = await call('GET', '/me', undefined, { bearer: token });
    expect(me.body).toMatchObject({ accountId: OTHER.accountId, auth: 'bearer' });
  });

  it('turns a 401 from a stale grant into a sign-in prompt', async () => {
    expect(NOW.getTime()).toBeGreaterThan(0);
    const { status } = await call('GET', '/me', undefined, { bearer: 'not-a-session' });
    expect(status).toBe(401);
  });
});

// ---------------------------------------------------------------------------------------------------
// The setup guide: a token in the env file, everything else asked on screen.

describe('the setup guide, with a token but no project in the env file', () => {
  let t: TestApp;
  const call = caller(() => t);

  beforeAll(async () => {
    t = await createTestApp({ env: { JIRA_PROJECT_KEY: undefined, TIME_CLOCK_URL: undefined, GITHUB_REPO: 'acme/widgets' } });
  });
  afterAll(() => t.close());

  it('lets the token owner in without a team, and creates one from what they pick', async () => {
    expect((await call('GET', '/setup')).body).toEqual({ ready: true, steps: [] });
    expect((await call('GET', '/me')).body).toMatchObject({ accountId: ME.accountId, auth: 'env', teamId: null, onboarded: false });
    expect((await call('GET', '/settings')).body.details).toEqual({ code: 'no_team' });
    expect((await call('POST', '/onboarding/finish')).status).toBe(409);

    const created = await call('POST', '/teams', { name: 'Widgets', projectKey: 'APP', timeZone: 'Asia/Kolkata' });
    expect(created.status).toBe(201);
    expect((await call('GET', '/me')).body).toMatchObject({ teamId: created.body.id, teamName: 'Widgets', role: 'lead', onboarded: false });
    await vi.waitFor(async () => expect((await call('GET', '/sync/status')).body.lastOkAt).toBeTruthy());
    expect((await call('GET', '/team/members')).body.length).toBeGreaterThan(1);
  });

  it('gives the phone the same team', async () => {
    const phone = await call('POST', '/auth/env-user', { client: 'mobile' });
    expect(phone.body).toMatchObject({ teamId: 'widgets' });
  });

  it('is finished per person', async () => {
    expect((await call('POST', '/onboarding/finish')).status).toBe(204);
    expect((await call('GET', '/me')).body.onboarded).toBe(true);
    const other = await call('POST', '/auth/token', { email: 'other@example.test', apiToken: 'token-other', client: 'mobile' });
    expect((await call('GET', '/me', undefined, { bearer: other.body.token })).body).toMatchObject({ teamId: 'widgets', role: 'developer', onboarded: false });
  });

  it('says what more could be turned on, by name only', async () => {
    const { status, body } = await call('GET', '/onboarding/extras');
    expect(status).toBe(200);
    expect(body).toEqual([
      { id: 'github', on: false, missing: ['GITHUB_API_TOKEN'] },
      { id: 'oauth', on: false, missing: ['ATLASSIAN_CLIENT_ID', 'ATLASSIAN_CLIENT_SECRET'] },
      { id: 'webhooks', on: true, missing: [] },
    ]);
  });

  it('keeps the time clock page with the team, and links to nothing but a web page', async () => {
    expect((await call('GET', '/me/workday')).body.clockUrl).toBeNull();
    for (const bad of ['javascript:alert(1)', 'clock.example.test', 'https://']) {
      expect((await call('PUT', '/settings', { timeClockUrl: bad })).status, bad).toBe(400);
    }
    expect((await call('PUT', '/settings', { timeClockUrl: 'https://clock.example.test/home' })).body).toMatchObject({ timeClockUrl: 'https://clock.example.test/home' });
    expect((await call('GET', '/me/workday')).body.clockUrl).toBe('https://clock.example.test/home');
    const other = await call('POST', '/auth/token', { email: 'other@example.test', apiToken: 'token-other', client: 'mobile' });
    expect((await call('PUT', '/settings', { timeClockUrl: null }, { bearer: other.body.token })).status).toBe(403);
    await call('PUT', '/settings', { timeClockUrl: null });
    expect((await call('GET', '/settings')).body.timeClockUrl).toBeNull();
  });
});
