import { AtlassianHttpError, type AtlassianHttp } from '@workberry/core';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadEnv, readSettings } from '../src/config/env';
import { createSetupCheck, type SetupResult } from '../src/setup/check';
import { envWhenReady } from '../src/setup/wait';
import { restartWhenEnvChanges } from '../src/setup/watch';

const TOKEN = 'a-token-nobody-may-see';
const PASSWORD = 'a-password-nobody-may-see';
const FULL = {
  JIRA_SITE_URL: 'https://acme.atlassian.net',
  JIRA_EMAIL: 'me@example.test',
  JIRA_API_TOKEN: TOKEN,
  DATABASE_URL: `postgres://me:${PASSWORD}@db.example.test:5432/workberry`,
  APP_SECRET: 'sixteen-characters-or-more',
};

let dir: string;
let file: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'workberry-setup-'));
  file = join(dir, '.env');
  // Nothing from the shell that runs the tests may fill a gap.
  for (const name of [...Object.keys(FULL), 'ALLOW_ENV_USER', 'PORT', 'NODE_ENV']) vi.stubEnv(name, undefined);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

const save = (settings: Record<string, string | undefined>) =>
  writeFile(file, Object.entries(settings).map(([name, value]) => `${name}=${value ?? ''}\n`).join(''));

/** Jira and Postgres as they answer when all is well, until told otherwise. */
function outside() {
  const calls = { jira: 0, database: 0 };
  const world = {
    calls,
    jira: (): unknown => ({ accountId: 'me', displayName: 'Me' }),
    connect: async (): Promise<void> => undefined,
  };
  const options = {
    file,
    createJira: (): AtlassianHttp => ({
      siteUrl: '',
      stats: { requests: 0, retries: 0 },
      request: async () => {
        calls.jira += 1;
        return world.jira() as never;
      },
    }),
    connect: async () => {
      calls.database += 1;
      await world.connect();
    },
  };
  return { world, options, check: createSetupCheck(options) };
}

const step = (result: SetupResult, id: string) => result.report.steps.find((s) => s.id === id);
const refuse = (status: number) => () => {
  throw new AtlassianHttpError(status, 'GET', 'https://acme.atlassian.net/rest/api/3/myself', `said something about ${TOKEN}`);
};
const failWith = (code: string) => async () => {
  throw Object.assign(new Error(`could not connect with ${PASSWORD}`), { code });
};

describe('what is still missing', () => {
  it('starts with the file itself', async () => {
    const { check, world } = outside();
    const result = await check();
    expect(result.env).toBeNull();
    expect(result.report.ready).toBe(false);
    expect(result.report.steps.map((s) => s.state)).toEqual(['wrong', 'missing', 'missing']);
    expect(world.calls).toEqual({ jira: 0, database: 0 });
  });

  it('names the settings that are empty, and asks no one before they are there', async () => {
    const { check, world } = outside();
    await save({ ...FULL, JIRA_EMAIL: '', JIRA_API_TOKEN: '  ' });
    const result = await check();
    expect(step(result, 'file')).toMatchObject({ state: 'done' });
    expect(step(result, 'jira')).toEqual({ id: 'jira', state: 'missing', missing: ['JIRA_EMAIL', 'JIRA_API_TOKEN'], problem: null });
    expect(step(result, 'database')).toMatchObject({ state: 'done' });
    expect(world.calls.jira).toBe(0);
  });

  it('is ready once everything is filled in and answers', async () => {
    const { check } = outside();
    await save({ ...FULL, GITHUB_REPO: '' });
    const { report, env } = await check();
    expect(report).toMatchObject({ ready: true });
    expect(env).toMatchObject({ JIRA_SITE_URL: 'https://acme.atlassian.net', PORT: 3000 });
    expect(env).not.toHaveProperty('GITHUB_REPO');
  });

  it('needs no file when the settings come from elsewhere', async () => {
    for (const [name, value] of Object.entries(FULL)) vi.stubEnv(name, value);
    expect((await outside().check()).report.ready).toBe(true);
  });

  it('lets everyone sign in themselves, but only when told so', async () => {
    const { check, world } = outside();
    const own = { ...FULL, JIRA_EMAIL: '', JIRA_API_TOKEN: '' };
    await save(own);
    expect((await check()).report.ready).toBe(false);
    await save({ ...own, ALLOW_ENV_USER: 'false' });
    expect((await check()).report.ready).toBe(true);
    expect(world.calls.jira).toBe(0);
    await save({ ...own, ALLOW_ENV_USER: 'false', APP_SECRET: '' });
    expect(step(await check(), 'jira')).toMatchObject({ missing: ['APP_SECRET'] });
    await save({ ...FULL, JIRA_API_TOKEN: '', ALLOW_ENV_USER: 'false' });
    expect(step(await check(), 'jira')).toMatchObject({ missing: ['JIRA_API_TOKEN'] });
  });

  it('points at another line that is wrong', async () => {
    const { check } = outside();
    await save({ ...FULL, PORT: '99999999' });
    expect(step(await check(), 'other')).toMatchObject({ state: 'wrong', problem: 'PORT must be <= 65535' });
    await save({ ...FULL, GITHUB_REPO: 'https://github.com/a/b' });
    expect(step(await check(), 'other')!.problem).toMatch(/^GITHUB_REPO is not written the way/);
    await save({ ...FULL, GITHUB_API_TOKEN: 'a-token-without-a-repo' });
    expect(step(await check(), 'other')!.problem).toMatch(/^GITHUB_REPO is required/);
  });
});

describe('what Jira and the database say', () => {
  it.each([
    [401, /did not accept this email and token/, false],
    [403, /will not let it in/, false],
    [404, /no Jira at acme\.atlassian\.net/, false],
    [503, /answered with an error \(503\)/, true],
  ])('Jira answering %i', async (status, problem, tryAgain) => {
    const { check, world } = outside();
    await save(FULL);
    world.jira = refuse(status);
    const result = await check();
    expect(step(result, 'jira')).toMatchObject({ state: 'wrong', missing: [], problem: expect.stringMatching(problem) });
    expect(result).toMatchObject({ env: null, tryAgain });
    // The same refusal is not asked for twice; an outage may be over.
    await check();
    expect(world.calls.jira).toBe(tryAgain ? 2 : 1);
  });

  it('a site that is not reached, or is not Jira', async () => {
    const { check, world } = outside();
    await save(FULL);
    world.jira = () => {
      throw new TypeError('fetch failed');
    };
    expect(await check()).toMatchObject({ tryAgain: true });
    world.jira = () => JSON.parse('<html>');
    expect(step(await check(), 'jira')!.problem).toMatch(/not like Jira does/);
  });

  it.each([
    ['acme.atlassian.net', /start with https:\/\//],
    ['http://acme.atlassian.net', /start with https:\/\//],
    ['https://acme.atlassian.net/jira/software/projects/ACME', /end after the name of the site: https:\/\/acme\.atlassian\.net$/],
  ])('an address like %s', async (address, problem) => {
    const { check, world } = outside();
    await save({ ...FULL, JIRA_SITE_URL: address });
    expect(step(await check(), 'jira')!.problem).toMatch(problem);
    expect(world.calls.jira).toBe(0);
  });

  it.each([
    ['ECONNREFUSED', /Nothing answers at db\.example\.test:5432/, true],
    ['ENOTFOUND', /no server called db\.example\.test/, false],
    ['28P01', /did not accept the user name and password/, false],
    ['3D000', /no database called workberry/, true],
    ['XX000', /could not be opened \(XX000\)/, true],
  ])('Postgres failing with %s', async (code, problem, tryAgain) => {
    const { check, world } = outside();
    await save(FULL);
    world.connect = failWith(code);
    const result = await check();
    expect(step(result, 'database')!.problem).toMatch(problem);
    expect(result.tryAgain).toBe(tryAgain);
  });

  it('takes the built-in database as it is, and knows what a database address looks like', async () => {
    const { check, world } = outside();
    await save({ ...FULL, DATABASE_URL: 'pglite:.data' });
    expect((await check()).report.ready).toBe(true);
    expect(world.calls.database).toBe(0);
    await save({ ...FULL, DATABASE_URL: 'mysql://x' });
    expect(step(await check(), 'database')!.problem).toMatch(/should be pglite:\.data, or start with postgres/);
  });

  it('never repeats a secret', async () => {
    const { check, world } = outside();
    for (const status of [401, 403, 404, 500]) {
      await save({ ...FULL, JIRA_EMAIL: `me+${status}@example.test`, DATABASE_URL: `${FULL.DATABASE_URL}${status}` });
      world.jira = refuse(status);
      world.connect = failWith(status === 401 ? '28P01' : 'ECONNREFUSED');
      const said = JSON.stringify((await check()).report);
      for (const secret of [TOKEN, PASSWORD, 'example.test"', 'me+', FULL.APP_SECRET]) expect(said).not.toContain(secret);
    }
  });
});

describe('waiting for it', () => {
  const freePort = () =>
    new Promise<number>((resolve) => {
      const probe = createServer().listen(0, 'localhost', () => {
        const { port } = probe.address() as { port: number };
        probe.close(() => resolve(port));
      });
    });

  it('goes straight on when nothing is missing', async () => {
    await save(FULL);
    const say = vi.fn();
    expect(await envWhenReady({ ...outside().options, say })).toMatchObject({ JIRA_SITE_URL: FULL.JIRA_SITE_URL });
    expect(say).not.toHaveBeenCalled();
  });

  it('answers the web app meanwhile, and starts by itself once the file is saved', async () => {
    const port = await freePort();
    vi.stubEnv('PORT', String(port));
    const said: string[] = [];
    const waiting = envWhenReady({ ...outside().options, say: (line) => said.push(line) });
    await vi.waitFor(() => expect(said).toHaveLength(1));
    expect(said[0]).toMatch(/not set up yet:\n {2}- There is no env file yet\n {2}- Fill in JIRA_SITE_URL, JIRA_EMAIL, JIRA_API_TOKEN\n {2}- Fill in DATABASE_URL\nOpen http/);

    const get = async (path: string) => {
      const response = await fetch(`http://localhost:${port}/api/v1${path}`);
      return { status: response.status, body: (await response.json()) as any };
    };
    expect(await get('/setup')).toMatchObject({ status: 200, body: { ready: false } });
    expect(await get('/me')).toMatchObject({ status: 503, body: { details: { code: 'setup_needed' }, message: expect.stringMatching(/not set up yet/) } });

    await save({ ...FULL, JIRA_API_TOKEN: '' });
    await vi.waitFor(async () => expect((await get('/setup')).body.steps[1]).toMatchObject({ missing: ['JIRA_API_TOKEN'] }), { timeout: 4000, interval: 100 });
    await save(FULL);
    expect(await waiting).toMatchObject({ JIRA_API_TOKEN: TOKEN, PORT: port });
    // The port is free again for Workberry itself.
    await expect(fetch(`http://localhost:${port}/api/v1/setup`)).rejects.toThrow();
  });

  it('does not wait on a deployed server, but says why it stops', async () => {
    await save({ ...FULL, NODE_ENV: 'production', DATABASE_URL: '' });
    await expect(envWhenReady(outside().options)).rejects.toThrow(/cannot start:\n {2}- Fill in DATABASE_URL$/);
  });
});

describe('a change after the start', () => {
  const started = async (settings: Record<string, string>) => {
    await save(settings);
    const restart = vi.fn();
    return { restart, stop: restartWhenEnvChanges(loadEnv({}, file), { file, everyMs: 10, restart }) };
  };
  const aWhile = () => new Promise((resolve) => setTimeout(resolve, 80));

  it('starts again once for a setting that is new, different or gone', async () => {
    for (const next of [{ ...FULL, GITHUB_REPO: 'acme/widgets' }, { ...FULL, JIRA_API_TOKEN: 'another' }, { ...FULL, DATABASE_URL: '' }]) {
      const { restart } = await started(FULL);
      await aWhile();
      expect(restart).not.toHaveBeenCalled();
      await save(next);
      await vi.waitFor(() => expect(restart).toHaveBeenCalled());
      await aWhile();
      expect(restart).toHaveBeenCalledTimes(1);
    }
  });

  it('starts again for a file that is gone, but not for a comment or an empty line', async () => {
    const { restart, stop } = await started(FULL);
    await writeFile(file, `# mine\n${Object.entries(FULL).map(([name, value]) => `${name}=${value}`).join('\n\n')}\nGITHUB_REPO=\n`);
    await aWhile();
    expect(restart).not.toHaveBeenCalled();
    await rm(file);
    await vi.waitFor(() => expect(restart).toHaveBeenCalledTimes(1));
    stop();
  });
});

describe('the env file', () => {
  it('counts an empty line as not set, wherever it is', async () => {
    await save({ ...FULL, JIRA_BOARD_ID: '', TEAM_NAME: '' });
    const env = loadEnv({}, file);
    expect(env).toMatchObject({ TEAM_NAME: 'Team' });
    expect(env).not.toHaveProperty('JIRA_BOARD_ID');
    vi.stubEnv('JIRA_EMAIL', '');
    expect(loadEnv({}, file).JIRA_EMAIL).toBe(FULL.JIRA_EMAIL);
  });

  it.each(['\n', '\r\n'])('does not take the next line for a value that is only a space (%j)', async (end) => {
    await writeFile(file, ['JIRA_API_TOKEN=  ', `DATABASE_URL=${FULL.DATABASE_URL}`, 'JIRA_EMAIL=\t', "TEAM_NAME='a = '", ''].join(end));
    expect(readSettings(file)).toMatchObject({ DATABASE_URL: FULL.DATABASE_URL, TEAM_NAME: 'a = ' });
    expect(readSettings(file)).not.toHaveProperty('JIRA_API_TOKEN');
    expect(readSettings(file)).not.toHaveProperty('JIRA_EMAIL');
  });

  it('needs no project: that is asked on screen', async () => {
    await save(FULL);
    expect(loadEnv({}, file)).not.toHaveProperty('JIRA_PROJECT_KEY');
  });
});
