/** Real git, on throwaway repositories: one "on the server" and a copy of it. */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { branchOf, createGit, makeBranch, readProject } from '../src/main/git';
import { findGit } from '../src/main/programs';

const git = createGit(findGit());
let dir: string;
let copy: string;

const sh = (folder: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.test', '-c', 'init.defaultBranch=main', ...args], { cwd: folder, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const commit = (folder: string, file: string, text: string) => {
  writeFileSync(join(folder, file), text);
  sh(folder, 'add', '.');
  sh(folder, 'commit', '-qm', `Change ${file}`);
};
/** Someone else's work, on the server. */
const elsewhere = (name: string, act: (folder: string) => void) => {
  sh(dir, 'clone', '-q', 'server.git', name);
  act(join(dir, name));
};

beforeEach(() => {
  // `native`, because Windows may name the temporary folder in its short form (RUNNER~1), and git never does.
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'workberry-git-')));
  sh(dir, 'init', '-q', '--bare', 'server.git');
  elsewhere('first', (folder) => {
    commit(folder, 'readme.txt', 'one');
    sh(folder, 'push', '-q', 'origin', 'HEAD:main');
  });
  sh(dir, 'clone', '-q', 'server.git', 'my shop');
  copy = join(dir, 'my shop');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it('reads where a project stands, from any folder inside it', async () => {
  mkdirSync(join(copy, 'src'));
  writeFileSync(join(copy, 'readme.txt'), 'two');
  writeFileSync(join(copy, 'new.txt'), 'new');
  expect(await readProject(git, join(copy, 'src'))).toEqual({ folder: copy, name: 'my shop', branch: 'main', changes: 2, base: 'main' });
});

it('copes with a project without commits, without a server and without a branch', async () => {
  mkdirSync(join(dir, 'empty'));
  sh(join(dir, 'empty'), 'init', '-q');
  expect(await readProject(git, join(dir, 'empty'))).toMatchObject({ branch: 'main', base: null });
  sh(copy, 'switch', '-q', '--detach');
  expect(await readProject(git, copy)).toMatchObject({ branch: null, base: 'main' });
});

it('says what is wrong with a folder in words', async () => {
  await expect(readProject(git, dir)).rejects.toThrow(/not a git repository/);
  await expect(readProject(git, join(dir, 'gone'))).rejects.toThrow(/is not there any more/);
  await expect(readProject(createGit(null), copy)).rejects.toThrow(/Git was not found/);
});

it('starts a branch from what is newest on the server, not from the old copy', async () => {
  elsewhere('second', (folder) => {
    commit(folder, 'readme.txt', 'newest');
    sh(folder, 'push', '-q', 'origin', 'HEAD:main');
  });
  expect(await makeBranch(git, copy, { name: 'feat/APP-1-cart', base: 'main' })).toEqual({ status: 'created', note: null, error: null });
  expect(sh(copy, 'branch', '--show-current')).toBe('feat/APP-1-cart');
  expect(sh(copy, 'log', '-1', '--format=%H')).toBe(sh(copy, 'rev-parse', 'origin/main'));
  // Pushing must not go to main by mistake.
  expect(() => sh(copy, 'rev-parse', '--abbrev-ref', '@{upstream}')).toThrow();
});

it('goes back to a branch that is there, here or on the server, and never makes it anew', async () => {
  await makeBranch(git, copy, { name: 'feat/APP-1-cart', base: 'main' });
  commit(copy, 'cart.txt', 'mine');
  const mine = sh(copy, 'rev-parse', 'HEAD');
  sh(copy, 'switch', '-q', 'main');
  expect(await makeBranch(git, copy, { name: 'feat/APP-1-cart', base: 'main' })).toMatchObject({ status: 'exists', error: null });
  expect(sh(copy, 'rev-parse', 'HEAD')).toBe(mine);

  elsewhere('second', (folder) => {
    sh(folder, 'switch', '-qc', 'feat/APP-2-pay');
    commit(folder, 'pay.txt', 'theirs');
    sh(folder, 'push', '-q', 'origin', 'HEAD');
  });
  expect(await makeBranch(git, copy, { name: 'feat/APP-2-pay', base: 'main' })).toMatchObject({ status: 'exists', error: null });
  expect(sh(copy, 'log', '-1', '--format=%s')).toBe('Change pay.txt');
});

it('takes changes along, and stops before any would be lost', async () => {
  writeFileSync(join(copy, 'notes.txt'), 'draft');
  expect(await makeBranch(git, copy, { name: 'feat/APP-1', base: 'main' })).toMatchObject({ status: 'created' });
  expect((await readProject(git, copy)).changes).toBe(1);

  elsewhere('second', (folder) => {
    commit(folder, 'readme.txt', 'theirs');
    sh(folder, 'push', '-q', 'origin', 'HEAD:main');
  });
  writeFileSync(join(copy, 'readme.txt'), 'mine');
  const made = await makeBranch(git, copy, { name: 'feat/APP-3', base: 'main' });
  expect(made).toMatchObject({ status: 'failed', error: expect.stringMatching(/changes that are not committed/) });
  expect(await readProject(git, copy)).toMatchObject({ branch: 'feat/APP-1', changes: 2 });
});

it('works without the server, and says so', async () => {
  rmSync(join(dir, 'server.git'), { recursive: true });
  expect(await makeBranch(git, copy, { name: 'feat/APP-4', base: 'main' })).toMatchObject({ status: 'created', note: expect.stringMatching(/could not be fetched/) });
});

it('refuses names that git would read as something else, and a base that is not there', async () => {
  for (const name of ['--force', '-D', 'a b', 'x..y', '$(id)', 'feat/x;id', '']) expect(await makeBranch(git, copy, { name, base: 'main' }), name).toMatchObject({ status: 'failed' });
  expect(await makeBranch(git, copy, { name: 'feat/APP-5', base: '--upload-pack=x' })).toMatchObject({ status: 'failed' });
  expect(await makeBranch(git, copy, { name: 'feat/APP-5', base: 'develop' })).toMatchObject({ status: 'failed', error: 'There is no branch called develop to start from' });
  expect(sh(copy, 'branch', '--format=%(refname:short)')).toBe('main');
});

it('finds the branch of a ticket by its whole key', async () => {
  sh(copy, 'branch', 'feat/APP-12-list');
  expect(await branchOf(git, copy, 'APP-1')).toBeNull();
  expect(await branchOf(git, copy, 'APP-12')).toBe('feat/APP-12-list');
  expect(await branchOf(git, copy, '.*')).toBeNull();
});
