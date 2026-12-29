/** Team calendar, capacity rules and the sprint grid. */
import {
  buildSprintGrid,
  isValidDate,
  personDayCapacityMinutes,
  todayIn,
  type CapacityConfig,
  type GridPerson,
  type SprintGrid,
  type TimeOffKind,
} from '@workberry/core';
import { calendarDays, issues, memberDayOverrides, sprints, teamMembers, teams, users, worklogs } from '@workberry/db';
import { and, asc, desc, eq, gte, lte, ne } from 'drizzle-orm';
import type { AppContext } from '../context';
import { badRequest, notFound } from './errors';
import { currentWeek, hoursOf, isWeek, ticketsOf, weekById, weeksAround } from './weeks';

export async function getTeam(ctx: AppContext) {
  const [team] = await ctx.db.select().from(teams).where(eq(teams.id, ctx.teamId));
  if (!team) throw notFound('Team');
  return team;
}

/** Calendar rows → capacity config for `buildSprintGrid`. */
export async function teamCapacity(ctx: AppContext): Promise<{ team: typeof teams.$inferSelect; timeZone: string; config: CapacityConfig }> {
  const team = await getTeam(ctx);
  const days = await listCalendar(ctx);
  return {
    team,
    timeZone: team.timeZone,
    config: {
      dailyTargetMinutes: team.dailyTargetMinutes,
      weekendDays: team.weekendDays,
      halfDays: days.filter((d) => d.kind === 'half').map((d) => d.date),
      holidays: days.filter((d) => d.kind === 'holiday').map((d) => d.date),
    },
  };
}

/** What someone works a day in this team: their own hours, 0 included, else the team default. */
export async function userTarget(ctx: AppContext, userId: string): Promise<{ dailyTargetMinutes: number; timeZone: string }> {
  const team = await getTeam(ctx);
  const [member] = await ctx.db
    .select({ dailyTargetMinutes: teamMembers.dailyTargetMinutes })
    .from(teamMembers)
    .where(and(eq(teamMembers.teamId, ctx.teamId), eq(teamMembers.userId, userId)));
  return {
    dailyTargetMinutes: member?.dailyTargetMinutes ?? team.dailyTargetMinutes,
    timeZone: team.timeZone,
  };
}

export interface TimeOffDay {
  accountId: string;
  date: string;
  kind: TimeOffKind;
  reason: string | null;
  /** `calendar` came from the person's calendar feed; `manual` was set in Workberry and wins. */
  source: DaySource;
}

export type DaySource = 'manual' | 'calendar';

/** What someone set in Workberry replaces what the calendar feed says for the same day. */
function manualFirst<T extends { source: string }>(rows: T[], idOf: (row: T) => string): T[] {
  const manual = new Set(rows.filter((row) => row.source === 'manual').map(idOf));
  return rows.filter((row) => row.source === 'manual' || !manual.has(idOf(row)));
}

/** Planned time off in this team, oldest first. */
export async function listTimeOff(ctx: AppContext, filter: { from?: string; to?: string; accountId?: string } = {}): Promise<TimeOffDay[]> {
  const rows = await ctx.db
    .select()
    .from(memberDayOverrides)
    .where(
      and(
        eq(memberDayOverrides.teamId, ctx.teamId),
        filter.accountId ? eq(memberDayOverrides.userId, filter.accountId) : undefined,
        filter.from ? gte(memberDayOverrides.date, filter.from) : undefined,
        filter.to ? lte(memberDayOverrides.date, filter.to) : undefined,
      ),
    )
    .orderBy(asc(memberDayOverrides.date), asc(memberDayOverrides.userId));
  return manualFirst(rows, (row) => `${row.userId}|${row.date}`)
    .filter((row) => row.kind !== 'none')
    .map((row) => ({ accountId: row.userId, date: row.date, kind: row.kind as TimeOffKind, reason: row.reason, source: row.source as DaySource }));
}

/** What one person is expected to log on a date: their target, the team calendar and their leave. */
export async function personCapacity(ctx: AppContext, userId: string): Promise<{ timeZone: string; weekendDays: readonly number[]; on: (date: string) => number }> {
  const { team, timeZone, config } = await teamCapacity(ctx);
  const { dailyTargetMinutes } = await userTarget(ctx, userId);
  const off = new Map((await listTimeOff(ctx, { accountId: userId })).map((day) => [day.date, day.kind]));
  const personal = { ...config, dailyTargetMinutes };
  return { timeZone, weekendDays: team.weekendDays, on: (date) => personDayCapacityMinutes(date, personal, off.get(date)) };
}

/** Newest first. Weeks for a team without sprints. */
export async function listSprints(ctx: AppContext) {
  const team = await getTeam(ctx);
  if (!team.usesSprints) return weeksAround(team, ctx.now(), 0).reverse().map(sprintDto);
  const rows = await ctx.db
    .select()
    .from(sprints)
    .where(team.boardId ? eq(sprints.boardId, team.boardId) : undefined)
    .orderBy(desc(sprints.startAt), desc(sprints.id));
  return rows.map(sprintDto);
}

export function sprintDto(row: typeof sprints.$inferSelect) {
  return {
    id: row.id,
    name: row.name,
    state: row.state,
    goal: row.goal,
    startAt: row.startAt?.toISOString() ?? null,
    endAt: row.endAt?.toISOString() ?? null,
    completeAt: row.completeAt?.toISOString() ?? null,
  };
}

/** The active sprint, else the most recently started closed one; this week for a team without sprints. */
export async function currentSprint(ctx: AppContext) {
  const team = await getTeam(ctx);
  if (!team.usesSprints) return currentWeek(team, ctx.now());
  const boardFilter = team.boardId ? eq(sprints.boardId, team.boardId) : undefined;
  const [active] = await ctx.db
    .select()
    .from(sprints)
    .where(and(boardFilter, eq(sprints.state, 'active')))
    .orderBy(desc(sprints.startAt))
    .limit(1);
  if (active) return active;
  const [latest] = await ctx.db
    .select()
    .from(sprints)
    .where(and(boardFilter, ne(sprints.state, 'future')))
    .orderBy(desc(sprints.startAt))
    .limit(1);
  return latest;
}

export async function getSprintRow(ctx: AppContext, sprintId: number) {
  const [row] = isWeek(sprintId) ? [weekById(await getTeam(ctx), sprintId, ctx.now())] : await ctx.db.select().from(sprints).where(eq(sprints.id, sprintId));
  if (!row) throw notFound(`Sprint ${sprintId}`);
  return row;
}

export async function gridPeople(ctx: AppContext): Promise<Array<GridPerson & { role: string }>> {
  const rows = await ctx.db
    .select({ accountId: users.id, displayName: users.displayName, role: teamMembers.role, dailyTargetMinutes: teamMembers.dailyTargetMinutes })
    .from(teamMembers)
    .innerJoin(users, eq(users.id, teamMembers.userId))
    .where(and(eq(teamMembers.teamId, ctx.teamId), ne(teamMembers.role, 'viewer')))
    .orderBy(asc(users.displayName));
  const timeOff = new Map<string, Record<string, TimeOffKind>>();
  for (const day of await listTimeOff(ctx)) timeOff.set(day.accountId, { ...timeOff.get(day.accountId), [day.date]: day.kind });
  return rows.map((row) => ({ ...row, timeOff: timeOff.get(row.accountId) ?? {} }));
}

export interface SprintGridResponse {
  sprint: ReturnType<typeof sprintDto>;
  today: string;
  grid: SprintGrid;
  /** Same shape as `grid.totals`, counting only days up to and including today. */
  toDate: {
    expectedMinutes: number;
    loggedMinutes: number;
    missingMinutes: number;
    perPerson: Array<{ accountId: string; expectedMinutes: number; loggedMinutes: number; missingMinutes: number }>;
  };
}

/** The developer × day grid for one sprint. */
export async function sprintGrid(ctx: AppContext, sprintId: number): Promise<SprintGridResponse> {
  const sprint = await getSprintRow(ctx, sprintId);
  if (!sprint.startAt || !sprint.endAt) throw badRequest(`Sprint ${sprint.name} has no start or end date`);
  const { team, timeZone, config } = await teamCapacity(ctx);
  const people = await gridPeople(ctx);
  const logs = await ctx.db
    .select({
      authorAccountId: worklogs.authorAccountId,
      authorDisplayName: worklogs.authorDisplayName,
      startedAt: worklogs.startedAt,
      timeSpentSeconds: worklogs.timeSpentSeconds,
    })
    .from(worklogs)
    .innerJoin(issues, eq(issues.id, worklogs.issueId))
    .where(and(ticketsOf(team, sprint), hoursOf(team, sprint)));

  const grid = buildSprintGrid({
    window: { startDate: sprint.startAt.toISOString(), endDate: sprint.endAt.toISOString() },
    timeZone,
    capacity: config,
    people,
    worklogs: logs.map((w) => ({
      authorAccountId: w.authorAccountId,
      authorDisplayName: w.authorDisplayName ?? w.authorAccountId,
      started: w.startedAt.toISOString(),
      timeSpentSeconds: w.timeSpentSeconds,
    })),
  });

  const today = todayIn(timeZone, ctx.now());
  const elapsed = grid.days.filter((day) => day.date <= today);
  const perPerson = grid.rows.map((row) => {
    const logged = elapsed.reduce((sum, day) => sum + (row.minutesByDay[day.date] ?? 0), 0);
    const expected = elapsed.reduce((sum, day) => sum + (row.capacityByDay[day.date] ?? 0), 0);
    return { accountId: row.accountId, expectedMinutes: expected, loggedMinutes: logged, missingMinutes: expected - logged };
  });
  const loggedToDate = perPerson.reduce((sum, p) => sum + p.loggedMinutes, 0);
  const expectedToDate = perPerson.reduce((sum, p) => sum + p.expectedMinutes, 0);
  return {
    sprint: sprintDto(sprint),
    today,
    grid,
    toDate: {
      expectedMinutes: expectedToDate,
      loggedMinutes: loggedToDate,
      missingMinutes: perPerson.reduce((sum, p) => sum + Math.max(0, p.missingMinutes), 0),
      perPerson,
    },
  };
}

export type CalendarKind = 'half' | 'holiday';

export async function listCalendar(ctx: AppContext, from?: string, to?: string) {
  const rows = await ctx.db
    .select()
    .from(calendarDays)
    .where(
      and(
        eq(calendarDays.teamId, ctx.teamId),
        from ? gte(calendarDays.date, from) : undefined,
        to ? lte(calendarDays.date, to) : undefined,
      ),
    )
    .orderBy(asc(calendarDays.date));
  return manualFirst(rows, (row) => row.date)
    .filter((row) => row.kind !== 'full')
    .map((row) => ({ date: row.date, kind: row.kind as CalendarKind, note: row.note }));
}

export async function setCalendarDay(ctx: AppContext, date: string, kind: CalendarKind | 'full', note?: string) {
  if (!isValidDate(date)) throw badRequest(`Invalid date ${date}`);
  const rows = await ctx.db
    .select()
    .from(calendarDays)
    .where(and(eq(calendarDays.teamId, ctx.teamId), eq(calendarDays.date, date)));
  const fromFeed = rows.find((row) => row.source === 'calendar');
  const known = rows.find((row) => row.source === 'manual' && row.kind !== 'full') ?? fromFeed;
  if (kind === 'full' && !fromFeed) {
    await ctx.db
      .delete(calendarDays)
      .where(and(eq(calendarDays.teamId, ctx.teamId), eq(calendarDays.date, date)));
    return { date, kind: 'full' as const, note: null };
  }
  // Changing how long a holiday is does not rename it; an empty name takes the name away.
  const name = kind === 'full' ? null : (note ?? known?.note ?? '').trim() || null;
  await ctx.db
    .insert(calendarDays)
    .values({ teamId: ctx.teamId, date, kind, note: name, source: 'manual' })
    .onConflictDoUpdate({
      target: [calendarDays.teamId, calendarDays.date, calendarDays.source],
      set: { kind, note: name },
    });
  return { date, kind, note: name };
}
