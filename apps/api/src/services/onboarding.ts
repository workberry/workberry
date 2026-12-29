/**
 * Team self-onboarding: a second team sets itself up without anyone's help.
 * A signed-in person picks a project and board from Jira, names the team, and Workberry creates it
 * with them as lead and their credential as the sync credential, then runs the first full sync.
 */
import { getBoardSprints, getBoards, getProjectStatuses, getProjects, ownTimeZone, startStatuses } from '@workberry/core';
import { teamMembers, teams } from '@workberry/db';
import { and, eq } from 'drizzle-orm';
import type { Env } from '../config/env';
import type { AppContext, AppCore } from '../context';
import { adoptTeam } from './auth';
import { teamContext } from './connections';
import { randomToken } from './crypto';
import { badRequest } from './errors';
import { runSync } from './sync';

export interface ProjectOption {
  id: string;
  key: string;
  name: string;
  avatarUrl: string | null;
}

export interface BoardOption {
  id: number;
  name: string;
  /** Jira's `scrum` or `kanban`, or `simple` for a team-managed board, which may have sprints or not. */
  kind: string;
}

export interface StartStatusOptions {
  /** The project's statuses for work in hand. */
  statuses: string[];
  /** The one most teams mean by it; null when the project has none. */
  suggested: string | null;
}

export async function listProjects(ctx: AppContext, query?: string): Promise<ProjectOption[]> {
  const list = await getProjects(ctx.jira, query);
  return list.map((p) => ({ id: p.id, key: p.key, name: p.name, avatarUrl: p.avatarUrls?.['48x48'] ?? null }));
}

export async function listBoards(ctx: AppContext, projectKey: string): Promise<BoardOption[]> {
  const boards = await getBoards(ctx.jira, projectKey);
  return boards.map((b) => ({ id: b.id, name: b.name, kind: b.type }));
}

export async function listStartStatuses(ctx: AppContext, projectKey: string): Promise<StartStatusOptions> {
  return startStatuses(await getProjectStatuses(ctx.jira, projectKey));
}

export interface CreateTeamInput {
  name: string;
  projectKey: string;
  boardId?: number | undefined;
  timeZone?: string | undefined;
  dailyTargetMinutes?: number | undefined;
  weekendDays?: number[] | undefined;
  minutesPerPoint?: number | undefined;
  /** Absent, the project's usual one is looked up. */
  startStatus?: string | undefined;
}

export interface CreatedTeam {
  id: string;
  name: string;
  projectKey: string;
  boardId: number | null;
  timeZone: string;
  dailyTargetMinutes: number;
  usesSprints: boolean;
  role: 'lead';
  /** The first full sync was started in the background; Settings shows its progress. */
  syncStarted: boolean;
}

/** What more the env file can turn on. `needs` are the settings without which it stays off. */
const EXTRAS = {
  github: ['GITHUB_REPO', 'GITHUB_API_TOKEN'],
  oauth: ['ATLASSIAN_CLIENT_ID', 'ATLASSIAN_CLIENT_SECRET', 'APP_SECRET'],
  webhooks: ['JIRA_WEBHOOK_SECRET', 'PUBLIC_URL'],
} as const satisfies Record<string, ReadonlyArray<keyof Env>>;

export type ExtraId = keyof typeof EXTRAS;

/** Names of settings only, never what is in them. */
export function listExtras(env: Env): Array<{ id: ExtraId; on: boolean; missing: string[] }> {
  return (Object.keys(EXTRAS) as ExtraId[]).map((id) => {
    const missing = EXTRAS[id].filter((name) => !env[name]);
    return { id, on: missing.length === 0, missing };
  });
}

/** The setup guide of this team is finished for this person, or they skip the rest of it. */
export async function finishOnboarding(ctx: AppContext): Promise<void> {
  await ctx.db
    .update(teamMembers)
    .set({ onboardedAt: ctx.now() })
    .where(and(eq(teamMembers.teamId, ctx.teamId), eq(teamMembers.userId, ctx.currentUserId)));
}

const PROJECT_KEY_RE = /^[A-Z][A-Z0-9_]{1,19}$/;

function validTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

function slugOf(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24);
  return slug || 'team';
}

/** Creates the team on behalf of `ctx.currentUserId`, whose credential the team syncs with. */
export async function createTeam(core: AppCore, ctx: AppContext, input: CreateTeamInput): Promise<CreatedTeam> {
  const name = input.name.trim();
  if (name.length < 2 || name.length > 60) throw badRequest('Team name must be 2 to 60 characters');
  const projectKey = input.projectKey.trim().toUpperCase();
  if (!PROJECT_KEY_RE.test(projectKey)) throw badRequest(`${input.projectKey} is not a Jira project key`);
  const timeZone = input.timeZone?.trim() || ownTimeZone();
  if (!validTimeZone(timeZone)) throw badRequest(`Unknown time zone ${timeZone}`);
  const dailyTargetMinutes = input.dailyTargetMinutes ?? 360;
  if (dailyTargetMinutes < 60 || dailyTargetMinutes > 1440) throw badRequest('Daily target must be between 1h and 24h');

  const boards = await getBoards(ctx.jira, projectKey);
  const board = input.boardId === undefined ? boards[0] : boards.find((b) => b.id === input.boardId);
  if (!board && input.boardId !== undefined) throw badRequest(`Board ${input.boardId} does not belong to project ${projectKey}`);
  // The sync looks again each time; asked here too, so the first screens already fit the team.
  const usesSprints = board !== undefined && (await getBoardSprints(ctx.jira, board.id)).length > 0;
  const startStatus = input.startStatus?.trim() || (await listStartStatuses(ctx, projectKey)).suggested;

  let id = slugOf(name);
  const [taken] = await core.db.select({ id: teams.id }).from(teams).where(eq(teams.id, id));
  if (taken) id = `${id}-${randomToken(3).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 4)}`;

  await core.db.insert(teams).values({
    id,
    name,
    projectKey,
    boardId: board?.id ?? null,
    timeZone,
    dailyTargetMinutes,
    ...(input.weekendDays ? { weekendDays: [...new Set(input.weekendDays)].sort() } : {}),
    ...(input.minutesPerPoint !== undefined ? { minutesPerPoint: input.minutesPerPoint } : {}),
    startStatus,
    usesSprints,
    syncUserId: ctx.currentUserId,
    createdBy: ctx.currentUserId,
    createdAt: core.now(),
  });
  await core.db.insert(teamMembers).values({ teamId: id, userId: ctx.currentUserId, role: 'lead' }).onConflictDoNothing();
  await adoptTeam(core, ctx.currentUserId, id);

  let syncStarted = false;
  try {
    const teamCtx = await teamContext(core, id);
    syncStarted = true;
    void runSync(teamCtx, 'full').catch((error: unknown) => {
      core.log.error({ err: error, teamId: id }, 'first sync of a new team failed');
    });
  } catch (error) {
    core.log.warn({ err: error, teamId: id }, 'could not start the first sync');
  }
  return { id, name, projectKey, boardId: board?.id ?? null, timeZone, dailyTargetMinutes, usesSprints, role: 'lead', syncStarted };
}
