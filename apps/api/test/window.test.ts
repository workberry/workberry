/** Workberry as a program with its own window: what it hands out, and to whom. */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { KEY_HEADER, type OwnWindow } from '../src/ownWindow';
import { envWhenReady } from '../src/setup/wait';
import { createTestApp } from './helpers';

const HTML = { accept: 'text/html,application/xhtml+xml' };
const PAGE = '<!doctype html><title>Workberry</title>';
let own: OwnWindow;
let mine: Record<string, string>;
let dir: string;

const freePort = () =>
  new Promise<number>((resolve) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'workberry-window-'));
  await mkdir(join(dir, 'web/assets'), { recursive: true });
  await writeFile(join(dir, 'web/index.html'), PAGE);
  await writeFile(join(dir, 'web/assets/app.js'), 'export {}');
  await writeFile(join(dir, 'secret.txt'), 'not for the page');
  own = { webDir: join(dir, 'web'), key: 'the-key-of-this-start', port: await freePort() };
  mine = { [KEY_HEADER]: own.key };
});
afterAll(() => rm(dir, { recursive: true, force: true }));

describe('with its own window', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  beforeAll(async () => {
    t = await createTestApp({ own });
  });
  afterAll(() => t.close());

  it('answers nobody without the key, whatever they ask for', async () => {
    for (const url of ['/', '/assets/app.js', '/plan', '/api/v1/me', '/api/v1/health', '/api/v1/nothing']) {
      expect((await t.app.inject({ url, headers: HTML })).statusCode, url).toBe(403);
      expect((await t.app.inject({ url, headers: { ...HTML, [KEY_HEADER]: 'a guess' } })).statusCode, url).toBe(403);
    }
    const write = await t.app.inject({ method: 'POST', url: '/api/v1/issues/APP-1/worklogs', payload: { duration: '1h', date: '2026-12-21' } });
    expect(write.statusCode).toBe(403);
    expect(write.json().message).toBe('Workberry only answers its own window');
  });

  it('hands out the web app, and the same page for every address in it', async () => {
    for (const url of ['/', '/plan', '/team?sprint=3', '/welcome']) {
      const page = await t.app.inject({ url, headers: { ...HTML, ...mine } });
      expect(page.statusCode, url).toBe(200);
      expect(page.body, url).toBe(PAGE);
      expect(page.headers['content-security-policy'], url).toContain("default-src 'self'");
    }
    expect((await t.app.inject({ url: '/assets/app.js', headers: mine })).body).toBe('export {}');
  });

  it('does not answer with a page where a file or data was meant', async () => {
    expect((await t.app.inject({ url: '/assets/old.js', headers: { ...mine, accept: '*/*' } })).statusCode).toBe(404);
    expect((await t.app.inject({ url: '/api/v1/nothing', headers: { ...mine, ...HTML } })).statusCode).toBe(404);
    for (const url of ['/../secret.txt', '/%2e%2e/secret.txt', '/..%5csecret.txt', '/assets/..%2f..%2fsecret.txt']) {
      expect((await t.app.inject({ url, headers: mine })).body, url).not.toContain('not for the page');
    }
  });

  it('works as before behind that: data, and writes from its own page only', async () => {
    expect((await t.app.inject({ url: '/api/v1/me', headers: mine })).statusCode).toBe(200);
    const put = (origin: string) =>
      t.app.inject({ method: 'PUT', url: '/api/v1/settings', headers: { ...mine, origin, host: `127.0.0.1:${own.port}` }, payload: { myDailyTargetMinutes: 300 } });
    expect((await put('https://elsewhere.example')).statusCode).toBe(403);
    expect((await put(`http://127.0.0.1:${own.port}`)).statusCode).toBe(200);
  });
});

it('shows the setup guide in that window while the env file is incomplete', async () => {
  const file = join(dir, '.env');
  await writeFile(file, 'DATABASE_URL=pglite:\nJIRA_SITE_URL=\n');
  let waiting: ReturnType<typeof envWhenReady>;
  await new Promise<void>((onListening) => {
    waiting = envWhenReady({ file, own, onListening, say: () => undefined, createJira: () => ({ request: async () => ({ accountId: 'me' }) }) as never });
  });
  const at = `http://127.0.0.1:${own.port}`;
  expect((await fetch(`${at}/api/v1/setup`)).status).toBe(403);
  const report = await fetch(`${at}/api/v1/setup`, { headers: mine });
  expect(await report.json()).toMatchObject({ ready: false, steps: [{ id: 'file', state: 'done' }, { id: 'jira', state: 'missing' }, { id: 'database', state: 'done' }] });
  expect(await (await fetch(`${at}/welcome`, { headers: { ...mine, ...HTML } })).text()).toBe(PAGE);
  expect((await fetch(`${at}/api/v1/me`, { headers: mine })).status).toBe(503);
  await writeFile(file, 'DATABASE_URL=pglite:\nJIRA_SITE_URL=https://team.example.com\nJIRA_EMAIL=me@example.com\nJIRA_API_TOKEN=0123456789\n');
  expect(await waiting!).toMatchObject({ JIRA_SITE_URL: 'https://team.example.com' });
});
