/** Git in the project folder on this computer: where it stands, and a ticket's branch. */
import type { LocalBranch, LocalProject } from '@workberry/core/desktop';
import { isBranchName, namesIssue } from '@workberry/core/planning';
import { execFile } from 'node:child_process';
import { basename, normalize } from 'node:path';

const LOCAL_MS = 20_000;
/** Long enough for Git's own sign-in window. */
const FETCH_MS = 90_000;

export class GitError extends Error {}

/** Git's own words, without the label in front and the advice below. */
function reason(stderr: string): string {
  if (/would be overwritten by/.test(stderr)) return 'You have changes that are not committed, and that branch has other ones in the same files. Commit or stash yours first';
  const lines = stderr.split('\n').map((line) => line.trim());
  const line = lines.find((l) => /^(fatal|error): /.test(l)) ?? lines.find(Boolean) ?? 'Git stopped without saying why';
  return line.replace(/^(fatal|error): /, '').replace(/\.$/, '');
}

export type Git = (folder: string, args: string[], timeout?: number) => Promise<string>;

export function createGit(program: string | null): Git {
  return (folder, args, timeout = LOCAL_MS) =>
    new Promise((resolve, reject) => {
      if (!program) return reject(new GitError('Git was not found on this computer. Install it from git-scm.com, then open Workberry again'));
      const env = { ...process.env, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0' };
      execFile(program, args, { cwd: folder, env, timeout, windowsHide: true, maxBuffer: 32 * 1024 * 1024 }, (error, stdout, stderr) => {
        if (!error) return resolve(stdout.trimEnd());
        if (error.killed) return reject(new GitError(`Git took longer than ${Math.round(timeout / 1000)} seconds`));
        reject(new GitError((error as NodeJS.ErrnoException).code === 'ENOENT' ? `The folder ${folder} is not there any more` : reason(stderr)));
      });
    });
}

const works = (asked: Promise<string>) => asked.then(() => true, () => false);
const has = (git: Git, folder: string, ref: string) => works(git(folder, ['show-ref', '--verify', '--quiet', ref]));

/** The project a folder belongs to; throws when it is not in one. */
export async function readProject(git: Git, inside: string): Promise<LocalProject> {
  const folder = normalize(await git(inside, ['rev-parse', '--show-toplevel']));
  const [status, head] = await Promise.all([
    git(folder, ['--no-optional-locks', 'status', '--porcelain=v2', '--branch']),
    git(folder, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']).catch(() => ''),
  ]);
  const lines = status.split('\n');
  const branch = lines.find((line) => line.startsWith('# branch.head '))?.slice('# branch.head '.length) ?? '(detached)';
  let base = head.replace(/^origin\//, '') || null;
  for (const usual of ['main', 'master']) {
    if (base) break;
    if ((await has(git, folder, `refs/remotes/origin/${usual}`)) || (await has(git, folder, `refs/heads/${usual}`))) base = usual;
  }
  return {
    folder,
    name: basename(folder),
    branch: branch === '(detached)' ? null : branch,
    changes: lines.filter((line) => line && !line.startsWith('#')).length,
    base,
  };
}

/** The one worked on last, when a ticket has several. */
export async function branchOf(git: Git, folder: string, issueKey: string): Promise<string | null> {
  const names = await git(folder, ['for-each-ref', '--sort=-committerdate', '--format=%(refname:short)', 'refs/heads']);
  return names.split('\n').find((name) => name && namesIssue(name, issueKey)) ?? null;
}

/**
 * Makes the branch from the newest state of `base` and checks it out. Changes that are not
 * committed come along, as they do with `git switch`; Git refuses when that would lose any.
 */
export async function makeBranch(git: Git, folder: string, { name, base }: { name: string; base: string }): Promise<LocalBranch> {
  if (!isBranchName(name) || !isBranchName(base)) return { status: 'failed', note: null, error: 'That is not a branch name' };
  try {
    if (await has(git, folder, `refs/heads/${name}`)) {
      await git(folder, ['switch', name]);
      return { status: 'exists', note: null, error: null };
    }
    let note: string | null = null;
    const online = (await git(folder, ['remote'])).split('\n').includes('origin');
    if (online) {
      await git(folder, ['fetch', 'origin'], FETCH_MS).catch((error: Error) => {
        note = `The newest changes could not be fetched, so this starts from what was already on this computer. ${error.message}`;
      });
      if (await has(git, folder, `refs/remotes/origin/${name}`)) {
        await git(folder, ['switch', '--track', '-c', name, `origin/${name}`]);
        return { status: 'exists', note, error: null };
      }
    }
    const from = online && (await has(git, folder, `refs/remotes/origin/${base}`)) ? `origin/${base}` : base;
    if (from === base && !(await has(git, folder, `refs/heads/${base}`))) return { status: 'failed', note: null, error: `There is no branch called ${base} to start from` };
    await git(folder, ['switch', '--no-track', '-c', name, from]);
    return { status: 'created', note, error: null };
  } catch (error) {
    return { status: 'failed', note: null, error: (error as Error).message };
  }
}
