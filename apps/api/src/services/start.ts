/**
 * "Start work": moves a ticket to the team's status for work in hand and creates its branch. The two do not depend on each
 * other, so one failing is reported next to the other, and pressing it again is safe.
 */
import { DEFAULT_START_STATUS, branchNameFor, isBranchName, namesIssue, startState } from '@workberry/core';
import { writeAudit } from '@workberry/db';
import { and, desc, eq } from 'drizzle-orm';
import type { AppContext } from '../context';
import { createBranch, GitHubError } from '../github/client';
import { getTeam } from './capacity';
import { badRequest, HttpError } from './errors';
import { getIssueByKey } from './queries';
import { executeTransitions, planTransitions, type PathStep, type TransitionResult } from './transitions';
import { readLiveIssue } from './workflow';
import { jiraErrorMessage } from './worklogs';

export interface StartPlan {
  key: string;
  summary: string;
  /** Where Jira says the ticket is now. */
  from: string;
  target: string;
  /** `past`: further along than `target`, so it stays where it is. `unknown`: no known route. */
  move: 'ready' | 'already' | 'past' | 'unknown';
  path: PathStep[];
  note: string | null;
  branch: {
    name: string;
    base: string;
    repo: string | null;
    /** Whether Workberry can create it; otherwise the person gets the commands. */
    automatic: boolean;
  };
}

export interface StartResult {
  key: string;
  /** Null when there was nothing to move. */
  move: TransitionResult | null;
  /** Null when no branch was asked for. */
  branch: { name: string; base: string; status: 'created' | 'exists' | 'manual' | 'failed'; url: string | null; error: string | null } | null;
}

/** The GitHub token belongs to the owner of the server's Jira token; nobody else may act with it. */
function githubFor(ctx: AppContext) {
  const { GITHUB_REPO: repo, GITHUB_API_TOKEN: token } = ctx.env;
  if (!repo || !token || ctx.envUserId === null || ctx.currentUserId !== ctx.envUserId) return null;
  return { repo, token, fetchImpl: ctx.fetchImpl };
}

async function liveState(ctx: AppContext, issue: Awaited<ReturnType<typeof getIssueByKey>>) {
  const target = (await getTeam(ctx)).startStatus ?? DEFAULT_START_STATUS;
  try {
    const live = await readLiveIssue(ctx, issue);
    return { status: live.status, state: startState(live, target), target };
  } catch (error) {
    throw new HttpError(502, `Jira: ${jiraErrorMessage(error)}`);
  }
}

/** The branch Workberry made for this ticket before, so asking again finds it instead of making another. */
async function earlierBranch(ctx: AppContext, key: string): Promise<{ name: string; base: string } | null> {
  const [last] = await ctx.db
    .select({ request: writeAudit.request })
    .from(writeAudit)
    .where(and(eq(writeAudit.action, 'github.branch'), eq(writeAudit.issueKey, key), eq(writeAudit.responseStatus, 201)))
    .orderBy(desc(writeAudit.id))
    .limit(1);
  const made = last?.request as { repo: string; name: string; base: string } | undefined;
  return made && made.repo === ctx.env.GITHUB_REPO ? { name: made.name, base: made.base } : null;
}

/** What pressing "Start work" would do. Reads Jira, writes nothing. */
export async function planStart(ctx: AppContext, key: string): Promise<StartPlan> {
  const issue = await getIssueByKey(ctx, key);
  const { status, state, target } = await liveState(ctx, issue);
  const branch = (await earlierBranch(ctx, issue.key)) ?? { name: branchNameFor(issue), base: ctx.env.GITHUB_BASE_BRANCH };
  const base = {
    key: issue.key,
    summary: issue.summary,
    from: status,
    target,
    branch: { ...branch, repo: ctx.env.GITHUB_REPO ?? null, automatic: githubFor(ctx) !== null },
  };
  if (state !== 'start') return { ...base, move: state === 'started' ? 'already' : 'past', path: [], note: null };
  const [plan] = await planTransitions(ctx, [issue.key], target);
  return { ...base, move: plan!.status, path: plan!.path, note: plan!.note };
}

async function makeBranch(ctx: AppContext, key: string, name: string, base: string): Promise<NonNullable<StartResult['branch']>> {
  const github = githubFor(ctx);
  if (!github) return { name, base, status: 'manual', url: null, error: null };
  const audit = (responseStatus: number, error: string | null) =>
    ctx.db.insert(writeAudit).values({ userId: ctx.currentUserId, action: 'github.branch', issueKey: key, request: { repo: github.repo, name, base }, responseStatus, error, createdAt: ctx.now() });
  try {
    const status = await createBranch(github, name, base);
    // Nothing was written when it was already there.
    if (status === 'created') await audit(201, null);
    return { name, base, status, url: `https://github.com/${github.repo}/tree/${name}`, error: null };
  } catch (error) {
    if (!(error instanceof GitHubError)) throw error;
    await audit(error.status || 502, error.message);
    return { name, base, status: 'failed', url: null, error: error.message };
  }
}

export async function startWork(ctx: AppContext, key: string, wanted: { name: string; base: string } | null): Promise<StartResult> {
  const issue = await getIssueByKey(ctx, key);
  if (wanted) {
    for (const [what, name] of [['branch name', wanted.name], ['branch to start from', wanted.base]] as const) {
      if (!isBranchName(name)) throw badRequest(`“${name}” cannot be used as the ${what}. Use letters, digits, dots, dashes and slashes`);
    }
    if (!namesIssue(wanted.name, issue.key)) throw badRequest(`Keep ${issue.key} in the branch name, in capitals, so Jira links the branch to the ticket`);
  }
  // Looked up again: the ticket may have moved on since the dialog opened.
  const { state, target } = await liveState(ctx, issue);
  const [move, branch] = await Promise.all([
    state === 'start' ? executeTransitions(ctx, [issue.key], target).then(([result]) => result!) : null,
    wanted ? makeBranch(ctx, issue.key, wanted.name, wanted.base) : null,
  ]);
  return { key: issue.key, move, branch };
}
