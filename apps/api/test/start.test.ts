import { AtlassianHttpError } from '@workberry/core';
import { writeAudit } from '@workberry/db';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { fullSync } from '../src/services/sync';
import { createTestApp, type TestAppOptions } from './helpers';

const TOKEN = 'github-test-token-value';
const REPO = 'acme/widgets';
const ORIGIN = 'https://workberry.example.test';

/** Answers like api.github.com does for the few calls the client makes. */
class FakeGitHub {
  readonly refs = new Map([['main', 'sha-main'], ['release/1.1', 'sha-release']]);
  readonly calls: Array<{ method: string; path: string; body: any; authorization: string | null }> = [];
  /** Replaces the next answers, whatever is asked. */
  answer: (() => Response) | null = null;
  visible = true;

  readonly fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.origin !== 'https://api.github.com') throw new Error(`unexpected request to ${url.origin}`);
    const path = url.pathname.replace(`/repos/${REPO}`, '');
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    this.calls.push({ method: init?.method ?? 'GET', path, body, authorization: new Headers(init?.headers).get('authorization') });
    if (this.answer) return this.answer();
    if (!this.visible) return Response.json({ message: 'Not Found' }, { status: 404 });
    if (init?.method === 'POST' && path === '/git/refs') {
      const name = body.ref.replace('refs/heads/', '');
      if (this.refs.has(name)) return Response.json({ message: 'Reference already exists' }, { status: 422 });
      this.refs.set(name, body.sha);
      return Response.json({ ref: body.ref, object: { sha: body.sha } }, { status: 201 });
    }
    if (path === '') return Response.json({ full_name: REPO });
    const sha = this.refs.get(path.replace('/git/ref/heads/', ''));
    return sha ? Response.json({ object: { sha } }) : Response.json({ message: 'Not Found' }, { status: 404 });
  }) as typeof fetch;
}

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
  close = undefined;
});

async function setup(options: TestAppOptions & { github?: boolean } = {}) {
  const github = new FakeGitHub();
  const t = await createTestApp({ ...options, fetchImpl: github.fetch, env: { ...(options.github === false ? {} : { GITHUB_REPO: REPO, GITHUB_API_TOKEN: TOKEN }), ...options.env } });
  close = t.close;
  await fullSync(t.ctx);
  const call = async (method: 'GET' | 'POST', url: string, payload?: object, cookie?: string) => {
    const response = await t.app.inject({ method, url: `/api/v1${url}`, ...(payload ? { payload } : {}), headers: { origin: ORIGIN, ...(cookie ? { cookie } : {}) } });
    return { status: response.statusCode, body: response.json() as any, text: response.body, cookies: response.cookies };
  };
  return {
    ...t,
    github,
    call,
    plan: (key: string, cookie?: string) => call('GET', `/issues/${key}/start`, undefined, cookie),
    start: (key: string, branch: { name: string; base: string } | null, cookie?: string) => call('POST', `/issues/${key}/start`, { branch }, cookie),
    audits: () => t.db.select().from(writeAudit).where(eq(writeAudit.action, 'github.branch')),
    inJira: (key: string, patch: object) => Object.assign(t.site.issues.find((i) => i.key === key)!, patch),
  };
}

const NAME = 'feat/APP-2-capacity-grid';

describe('previewing', () => {
  it('shows the move and the branch, and writes nothing', async () => {
    const t = await setup();
    const { status, body } = await t.plan('APP-2');
    expect(status).toBe(200);
    expect(body).toMatchObject({ key: 'APP-2', from: 'To Do', target: 'In Progress', move: 'ready', path: [{ from: 'To Do', to: 'In Progress' }], branch: { name: NAME, base: 'main', repo: REPO, automatic: true } });
    expect(t.site.transitions).toHaveLength(0);
    expect(t.github.calls).toHaveLength(0);
  });

  it('never plans to pull a ticket backwards', async () => {
    const t = await setup();
    expect((await t.plan('APP-1')).body).toMatchObject({ move: 'already', path: [] });
    // Done could be reopened into In Progress, but that is not starting work.
    expect((await t.plan('APP-3')).body).toMatchObject({ move: 'past', path: [], branch: { name: 'fix/APP-3-old-bug' } });
    t.inJira('APP-2', { status: 'QA Testing', statusCategory: 'indeterminate' }); // the cache still says To Do
    expect((await t.plan('APP-2')).body).toMatchObject({ from: 'QA Testing', move: 'past' });
  });

  it('does not know a ticket that is not there', async () => {
    const t = await setup();
    expect((await t.plan('APP-999')).status).toBe(404);
  });

  it('says so when Jira cannot be read', async () => {
    const t = await setup();
    t.site.jira.override('GET', /^\/rest\/api\/3\/issue\/APP-2$/, () => {
      throw new AtlassianHttpError(503, 'GET', 'x', '');
    });
    const { status, body } = await t.plan('APP-2');
    expect(status).toBe(502);
    expect(body.message).toMatch(/^Jira: /);
  });
});

describe('starting', () => {
  it('moves the ticket and creates the branch where the base is', async () => {
    const t = await setup();
    const { status, body } = await t.start('APP-2', { name: NAME, base: 'main' });
    expect(status).toBe(200);
    expect(body).toMatchObject({ key: 'APP-2', move: { ok: true, from: 'To Do', to: 'In Progress' }, branch: { name: NAME, status: 'created', url: `https://github.com/${REPO}/tree/${NAME}`, error: null } });
    expect(t.github.refs.get(NAME)).toBe('sha-main');
    expect(t.github.calls.every((c) => c.authorization === `Bearer ${TOKEN}`)).toBe(true);
    expect(t.site.transitions).toMatchObject([{ key: 'APP-2', to: 'In Progress' }]);
    const [audit, ...more] = await t.audits();
    expect(audit).toMatchObject({ issueKey: 'APP-2', responseStatus: 201, error: null, request: { repo: REPO, name: NAME, base: 'main' } });
    expect(more).toHaveLength(0);
  });

  it('is safe to press twice: nothing is moved or overwritten the second time', async () => {
    const t = await setup();
    await t.start('APP-2', { name: NAME, base: 'main' });
    t.github.refs.set(NAME, 'sha-my-commits');
    const { body } = await t.start('APP-2', { name: NAME, base: 'main' });
    expect(body).toMatchObject({ move: null, branch: { status: 'exists', error: null } });
    expect(t.github.refs.get(NAME)).toBe('sha-my-commits');
    expect(t.site.transitions).toHaveLength(1);
    expect(await t.audits()).toHaveLength(1);
  });

  it('offers the branch it made before, not a second one', async () => {
    const t = await setup();
    await t.start('APP-2', { name: 'feat/APP-2-grid', base: 'release/1.1' });
    expect((await t.plan('APP-2')).body.branch).toMatchObject({ name: 'feat/APP-2-grid', base: 'release/1.1' });
    expect((await t.plan('APP-1')).body.branch).toMatchObject({ name: 'feat/APP-1-retry-on-429', base: 'main' });
    // A name that never became a branch is not remembered.
    await t.start('APP-1', { name: 'feat/APP-1-other', base: 'nowhere' });
    expect((await t.plan('APP-1')).body.branch.name).toBe('feat/APP-1-retry-on-429');
  });

  it('can start from another branch, or only move the ticket', async () => {
    const t = await setup();
    await t.start('APP-1', { name: 'feat/APP-1-x', base: 'release/1.1' });
    expect(t.github.refs.get('feat/APP-1-x')).toBe('sha-release');
    const before = t.github.calls.length;
    expect((await t.start('APP-2', null)).body).toMatchObject({ move: { ok: true }, branch: null });
    expect(t.github.calls).toHaveLength(before);
  });

  it('leaves a ticket alone that moved on after the dialog opened', async () => {
    const t = await setup();
    t.inJira('APP-2', { status: 'Code Integrated', statusCategory: 'indeterminate' });
    expect((await t.start('APP-2', null)).body).toMatchObject({ move: null });
    expect(t.site.transitions).toHaveLength(0);
  });

  it('refuses names that git, a shell or Jira would trip over, before doing anything', async () => {
    const t = await setup();
    for (const [name, base, message] of [
      ['feat/APP-2;rm', 'main', /cannot be used as the branch name/],
      ['feat/APP-2 x', 'main', /cannot be used/],
      [NAME, '../../../user', /cannot be used as the branch to start from/],
      [NAME, 'main?x=1', /cannot be used/],
      ['feat/capacity-grid', 'main', /Keep APP-2 in the branch name/],
      ['feat/APP-21-x', 'main', /Keep APP-2/],
    ] as const) {
      const { status, body } = await t.start('APP-2', { name, base });
      expect(status, name).toBe(400);
      expect(body.message).toMatch(message);
    }
    expect(t.site.transitions).toHaveLength(0);
    expect(t.github.calls).toHaveLength(0);
  });
});

describe('when GitHub says no', () => {
  const refusals: Array<[string, (g: FakeGitHub) => void, string, RegExp]> = [
    ['an expired token', (g) => (g.answer = () => Response.json({ message: 'Bad credentials' }, { status: 401 })), 'main', /did not accept the token/],
    ['a repo the token cannot see', (g) => (g.visible = false), 'main', /cannot see acme\/widgets/],
    ['a base that is not there', () => undefined, 'develop', /no branch “develop”/],
    ['single sign-on', (g) => (g.answer = () => Response.json({ message: 'SAML' }, { status: 403, headers: { 'x-github-sso': 'required; url=https://github.com/x' } })), 'main', /single sign-on/],
    ['a read-only token', (g) => (g.answer = () => Response.json({ message: 'Resource not accessible' }, { status: 403 })), 'main', /Contents: read and write/],
    ['a rate limit', (g) => (g.answer = () => Response.json({}, { status: 403, headers: { 'x-ratelimit-remaining': '0' } })), 'main', /limiting requests/],
    ['an outage', (g) => (g.answer = () => new Response('<html>', { status: 502 })), 'main', /having trouble/],
    ['no answer', (g) => (g.answer = () => { throw new TypeError('fetch failed'); }), 'main', /could not be reached/],
  ];

  it.each(refusals)('%s: the ticket still moves and the reason is given', async (_what, breakIt, base, message) => {
    const t = await setup();
    breakIt(t.github);
    const { status, body, text } = await t.start('APP-2', { name: NAME, base });
    expect(status).toBe(200);
    expect(body).toMatchObject({ move: { ok: true }, branch: { status: 'failed', url: null } });
    expect(body.branch.error).toMatch(message);
    expect(text).not.toContain(TOKEN);
    const audits = await t.audits();
    expect(audits).toHaveLength(1);
    expect(JSON.stringify(audits)).not.toContain(TOKEN);
  });

  it('the branch is made even when Jira refuses the move', async () => {
    const t = await setup();
    t.site.jira.override('POST', /^\/rest\/api\/3\/issue\/APP-2\/transitions$/, () => {
      throw new AtlassianHttpError(403, 'POST', 'x', JSON.stringify({ errorMessages: ['No permission'] }));
    });
    const { body } = await t.start('APP-2', { name: NAME, base: 'main' });
    expect(body).toMatchObject({ move: { ok: false, to: 'To Do' }, branch: { status: 'created' } });
    expect(body.move.error).toBeTruthy();
  });
});

describe('without a usable token', () => {
  it('moves the ticket and leaves the branch to the person', async () => {
    const t = await setup({ github: false });
    expect((await t.plan('APP-2')).body.branch).toEqual({ name: NAME, base: 'main', repo: null, automatic: false });
    const { body } = await t.start('APP-2', { name: NAME, base: 'main' });
    expect(body).toMatchObject({ move: { ok: true }, branch: { name: NAME, base: 'main', status: 'manual', url: null, error: null } });
    expect(t.github.calls).toHaveLength(0);
    expect(await t.audits()).toHaveLength(0);
  });

  it('never uses the owner’s token for someone else', async () => {
    const t = await setup();
    const signIn = await t.call('POST', '/auth/token', { email: 'other@example.test', apiToken: 'token-other' });
    const cookie = signIn.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
    expect(cookie).toContain('workberry_session');
    expect((await t.plan('APP-2', cookie)).body.branch.automatic).toBe(false);
    expect((await t.start('APP-2', { name: NAME, base: 'main' }, cookie)).body.branch.status).toBe('manual');
    expect(t.github.calls).toHaveLength(0);
  });
});
