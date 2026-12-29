/** Team roster, roles and settings. */
import { DEFAULT_START_STATUS, isPersonColor, nextFreeColor, type Job } from '@workberry/core';
import { teamMembers, teams, users } from '@workberry/db';
import { and, asc, eq } from 'drizzle-orm';
import type { AppContext } from '../context';
import { getTeam } from './capacity';
import { badRequest, conflict, forbidden, notFound } from './errors';
import { wantFullSync } from './sync';

export type Role = 'developer' | 'lead' | 'viewer';

export async function listMembers(ctx: AppContext) {
  const rows = await ctx.db
    .select({
      accountId: users.id,
      displayName: users.displayName,
      avatarUrl: users.avatarUrl,
      role: teamMembers.role,
      job: teamMembers.job,
      inCore: teamMembers.inCore,
      color: teamMembers.color,
      dailyTargetMinutes: teamMembers.dailyTargetMinutes,
    })
    .from(teamMembers)
    .innerJoin(users, eq(users.id, teamMembers.userId))
    .where(eq(teamMembers.teamId, ctx.teamId))
    .orderBy(asc(users.displayName));
  return rows.map((row) => ({ ...row, role: row.role as Role, job: row.job as Job | null, me: row.accountId === ctx.currentUserId }));
}

/** Refuses anyone but a lead of the current team; `action` completes "Only a team lead can …". */
export async function isLead(ctx: AppContext): Promise<boolean> {
  const [me] = await ctx.db
    .select({ role: teamMembers.role })
    .from(teamMembers)
    .where(and(eq(teamMembers.teamId, ctx.teamId), eq(teamMembers.userId, ctx.currentUserId)));
  return me?.role === 'lead';
}

export async function requireLead(ctx: AppContext, action: string): Promise<void> {
  if (!(await isLead(ctx))) throw forbidden(`Only a team lead can ${action}`);
}

export interface MemberPatch {
  /** Access: who may edit Workberry. */
  role?: Role;
  job?: Job | null;
  /** Hours a day in this team, in minutes; 0 = no capacity, null = the team's default. */
  dailyTargetMinutes?: number | null;
}

/** Lead only. A team always keeps one lead, or nobody could change its settings again. */
export async function updateMember(ctx: AppContext, accountId: string, patch: MemberPatch) {
  const { role, job, dailyTargetMinutes } = patch;
  if (role === undefined && job === undefined && dailyTargetMinutes === undefined) throw badRequest('Nothing to change');
  await requireLead(ctx, 'change members');
  await ctx.db.transaction(async (tx) => {
    // Lock the leads so two of them cannot step down at the same moment.
    const leads = await tx
      .select({ userId: teamMembers.userId })
      .from(teamMembers)
      .where(and(eq(teamMembers.teamId, ctx.teamId), eq(teamMembers.role, 'lead')))
      .for('update');
    if (role !== undefined && role !== 'lead' && leads.length === 1 && leads[0]!.userId === accountId) {
      throw conflict('This is the only lead of the team. Make someone else a lead first');
    }
    const [updated] = await tx
      .update(teamMembers)
      .set({ ...(role !== undefined ? { role } : {}), ...(job !== undefined ? { job } : {}), ...(dailyTargetMinutes !== undefined ? { dailyTargetMinutes } : {}) })
      .where(and(eq(teamMembers.teamId, ctx.teamId), eq(teamMembers.userId, accountId)))
      .returning();
    if (!updated) throw notFound(`Member ${accountId}`);
    // The planning screens list the core team by job.
    if (updated.inCore && updated.job === null) throw conflict('Someone in the core team needs a job. Take them out of the core team first');
  });
  return (await listMembers(ctx)).find((m) => m.accountId === accountId)!;
}

export interface CoreMemberInput {
  accountId: string;
  job: Job;
  /** A `PERSON_COLORS` id; the next free one when absent. */
  color?: string;
}

/**
 * Lead only. Replaces the core team: the people the dashboard, timeline and capacity plan are
 * about. People who stay keep their colour, and nobody shares one while there are enough.
 */
export async function setCoreTeam(ctx: AppContext, members: readonly CoreMemberInput[]) {
  await requireLead(ctx, 'choose the core team');
  const ids = members.map((m) => m.accountId);
  if (new Set(ids).size !== ids.length) throw badRequest('Each person can be in the core team once');
  for (const member of members) if (member.color !== undefined && !isPersonColor(member.color)) throw badRequest(`Unknown colour ${member.color}`);
  await ctx.db.transaction(async (tx) => {
    const current = await tx
      .select({ userId: teamMembers.userId, color: teamMembers.color, inCore: teamMembers.inCore })
      .from(teamMembers)
      .where(eq(teamMembers.teamId, ctx.teamId))
      .for('update');
    const colorOf = new Map(current.map((row) => [row.userId, row.color]));
    const stranger = ids.find((id) => !colorOf.has(id));
    if (stranger) throw notFound(`Member ${stranger}`);

    const taken: Array<string | null> = members.map((m) => m.color ?? null);
    const chosen = members.map((member) => {
      if (member.color) return member.color;
      const kept = colorOf.get(member.accountId) ?? null;
      const color = kept && !taken.includes(kept) ? kept : nextFreeColor(taken);
      taken.push(color);
      return color;
    });
    await tx
      .update(teamMembers)
      .set({ inCore: false })
      .where(and(eq(teamMembers.teamId, ctx.teamId), eq(teamMembers.inCore, true)));
    for (const [index, member] of members.entries()) {
      await tx
        .update(teamMembers)
        .set({ inCore: true, job: member.job, color: chosen[index] ?? null })
        .where(and(eq(teamMembers.teamId, ctx.teamId), eq(teamMembers.userId, member.accountId)));
    }
    // Someone new brings their open tickets, which only a full sync asks Jira for.
    const before = new Set(current.filter((row) => row.inCore).map((row) => row.userId));
    if (ids.some((id) => !before.has(id))) wantFullSync(ctx.teamId);
  });
  return listMembers(ctx);
}

export interface SettingsDto {
  teamName: string;
  projectKey: string | null;
  boardId: number | null;
  timeZone: string;
  dailyTargetMinutes: number;
  /** Weekdays nobody works, 0 = Sunday. */
  weekendDays: number[];
  /** What a story point stands for; 0 = not time. */
  minutesPerPoint: number;
  /** Where "Start work" moves a ticket. */
  startStatus: string;
  /** False when the board has no sprints: the team is shown week by week. */
  usesSprints: boolean;
  /** The viewer's own hours in this team; null = team default. */
  myDailyTargetMinutes: number | null;
  siteUrl: string;
  /** The page Check in and Check out open; null = none. */
  timeClockUrl: string | null;
}

export async function getSettings(ctx: AppContext): Promise<SettingsDto> {
  const team = await getTeam(ctx);
  const [me] = await ctx.db
    .select({ dailyTargetMinutes: teamMembers.dailyTargetMinutes })
    .from(teamMembers)
    .where(and(eq(teamMembers.teamId, ctx.teamId), eq(teamMembers.userId, ctx.currentUserId)));
  return {
    teamName: team.name,
    projectKey: team.projectKey,
    boardId: team.boardId,
    timeZone: team.timeZone,
    dailyTargetMinutes: team.dailyTargetMinutes,
    weekendDays: team.weekendDays,
    minutesPerPoint: team.minutesPerPoint,
    startStatus: team.startStatus ?? DEFAULT_START_STATUS,
    usesSprints: team.usesSprints,
    myDailyTargetMinutes: me?.dailyTargetMinutes ?? null,
    siteUrl: ctx.env.JIRA_SITE_URL,
    timeClockUrl: team.timeClockUrl ?? ctx.env.TIME_CLOCK_URL ?? null,
  };
}

export interface SettingsPatch {
  teamName?: string;
  timeZone?: string;
  dailyTargetMinutes?: number;
  weekendDays?: number[];
  minutesPerPoint?: number;
  startStatus?: string;
  boardId?: number | null;
  myDailyTargetMinutes?: number | null;
  timeClockUrl?: string | null;
}

function validTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** The address becomes a link on everyone's screen, so nothing but a web page may be in it. */
function isWebPage(address: string): boolean {
  return /^https?:\/\//i.test(address) && URL.canParse(address);
}

/** Everyone may set their own target; the team's fields are for leads. */
export async function updateSettings(ctx: AppContext, patch: SettingsPatch): Promise<SettingsDto> {
  if (patch.timeZone !== undefined && !validTimeZone(patch.timeZone)) {
    throw badRequest(`Unknown time zone ${patch.timeZone}`);
  }
  if (patch.timeClockUrl && !isWebPage(patch.timeClockUrl)) throw badRequest('The time clock page needs its full address, like https://clock.example.com');
  const teamPatch: Partial<typeof teams.$inferInsert> = {};
  if (patch.teamName !== undefined) teamPatch.name = patch.teamName;
  if (patch.timeZone !== undefined) teamPatch.timeZone = patch.timeZone;
  if (patch.dailyTargetMinutes !== undefined) teamPatch.dailyTargetMinutes = patch.dailyTargetMinutes;
  if (patch.weekendDays !== undefined) teamPatch.weekendDays = [...new Set(patch.weekendDays)].sort();
  if (patch.minutesPerPoint !== undefined) teamPatch.minutesPerPoint = patch.minutesPerPoint;
  if (patch.startStatus !== undefined) teamPatch.startStatus = patch.startStatus.trim() || null;
  if (patch.boardId !== undefined) teamPatch.boardId = patch.boardId;
  if (patch.timeClockUrl !== undefined) teamPatch.timeClockUrl = patch.timeClockUrl || null;
  if (Object.keys(teamPatch).length) {
    await requireLead(ctx, 'change team settings');
    const before = await getTeam(ctx);
    await ctx.db.update(teams).set(teamPatch).where(eq(teams.id, ctx.teamId));
    if (patch.boardId !== undefined && patch.boardId !== before.boardId) wantFullSync(ctx.teamId);
  }
  if (patch.myDailyTargetMinutes !== undefined) {
    await ctx.db
      .update(teamMembers)
      .set({ dailyTargetMinutes: patch.myDailyTargetMinutes })
      .where(and(eq(teamMembers.teamId, ctx.teamId), eq(teamMembers.userId, ctx.currentUserId)));
  }
  return getSettings(ctx);
}
