/**
 * The planning screens: who is in the core team, when they are off, what each sprint can hold and
 * what is planned in it. This service returns facts; @workberry/core turns them into charts, so the
 * numbers agree wherever they are shown.
 */
import {
  addDays,
  jobRank,
  eachDate,
  getEditableFieldIds,
  isValidDate,
  isWeekend,
  localDate,
  pointsAsMinutes,
  resolveSprintDates,
  todayIn,
  updateIssueFields,
  type Job,
  type SprintDatesFrom,
  type TimeOffKind,
} from '@workberry/core';
import { issues, memberDayOverrides, sprints, teamMembers, users, worklogs, writeAudit } from '@workberry/db';
import { and, arrayOverlaps, asc, eq, getTableColumns, gte, inArray, isNull, lt, lte, ne, or, sql } from 'drizzle-orm';
import type { AppContext } from '../context';
import { getSprintRow, getTeam, listCalendar, listTimeOff, type DaySource } from './capacity';
import { HttpError, badRequest, conflict, forbidden, notFound } from './errors';
import { getIssueByKey, jiraIssueUrl, sprintWindow } from './queries';
import { customFieldIds } from './sync';
import { requireLead } from './team';
import { isWeek, ofProject, ticketsOf, weeksAround } from './weeks';
import { asHttpError, jiraErrorMessage } from './worklogs';

const PAST_SPRINTS = 6;
const WEEKS_AHEAD = 3;
const MAX_TIME_OFF_DAYS = 120;
/** Leave is planned further ahead than sprints are, and looked back on for longer. */
const TIME_OFF_AHEAD_DAYS = 400;
const TIME_OFF_BACK_DAYS = 180;

export interface PlanSprintDto {
  id: number;
  name: string;
  state: string;
  goal: string | null;
  /** Team-zone dates. */
  startDate: string | null;
  endDate: string | null;
  datesFrom: SprintDatesFrom | null;
}

export interface PlanPersonDto {
  accountId: string;
  displayName: string;
  avatarUrl: string | null;
  job: Job;
  color: string | null;
  dailyTargetMinutes: number;
  me: boolean;
}

/** Recent, active and upcoming sprints in date order, with dates worked out where Jira has none. */
async function planSprints(ctx: AppContext, today: string, timeZone: string): Promise<PlanSprintDto[]> {
  const team = await getTeam(ctx);
  if (!team.usesSprints) {
    return weeksAround(team, ctx.now(), WEEKS_AHEAD, PAST_SPRINTS).map((week) => ({
      id: week.id,
      name: week.name,
      state: week.state,
      goal: null,
      startDate: localDate(week.startAt!, timeZone),
      endDate: localDate(week.endAt!, timeZone),
      datesFrom: 'jira',
    }));
  }
  const rows = await ctx.db
    .select()
    .from(sprints)
    .where(team.boardId ? eq(sprints.boardId, team.boardId) : undefined)
    .orderBy(asc(sprints.id));
  const dates = resolveSprintDates(
    rows.map((row) => ({
      id: row.id,
      state: row.state,
      startDate: row.startAt ? localDate(row.startAt, timeZone) : null,
      endDate: row.endAt ? localDate(row.endAt, timeZone) : null,
      plannedStart: row.plannedStart,
      plannedEnd: row.plannedEnd,
    })),
    today,
    team.weekendDays,
  );
  const all = rows
    .map((row) => ({ id: row.id, name: row.name, state: row.state, goal: row.goal, ...dates.get(row.id)! }))
    .filter((row) => row.startDate !== null)
    .sort((a, b) => (a.startDate! < b.startDate! ? -1 : a.startDate! > b.startDate! ? 1 : a.id - b.id));
  const closed = all.filter((s) => s.state === 'closed').slice(-PAST_SPRINTS);
  return [...closed, ...all.filter((s) => s.state !== 'closed')];
}

/** The sprint to plan: the active one, else the next one that has tickets, else the last one. */
async function defaultSprint(ctx: AppContext, list: readonly PlanSprintDto[]): Promise<PlanSprintDto | undefined> {
  const active = list.filter((s) => s.state === 'active').at(-1);
  if (active) return active;
  const closed = list.filter((s) => s.state === 'closed').at(-1);
  for (const sprint of list.filter((s) => s.state === 'future')) {
    const [row] = await ctx.db
      .select({ id: issues.id })
      .from(issues)
      .where(sql`${issues.sprintIds} @> ARRAY[${sprint.id}]::integer[]`)
      .limit(1);
    if (row) return sprint;
  }
  return closed ?? list[0];
}

export interface BetweenSprintsDto {
  /** The sprint that ended last. `leftOver` counts its open tickets that are in no coming sprint. */
  last: (PlanSprintDto & { leftOver: number; myLeftOver: number }) | null;
  /** The sprint that comes next, and what is planned in it. */
  next: (PlanSprintDto & { tickets: number; mine: number; unassigned: number; withoutPoints: number }) | null;
}

/** What to look at while no sprint is running; null when one is, and for a team without sprints. */
export async function betweenSprints(ctx: AppContext): Promise<BetweenSprintsDto | null> {
  const team = await getTeam(ctx);
  if (!team.usesSprints) return null;
  const list = await planSprints(ctx, todayIn(team.timeZone, ctx.now()), team.timeZone);
  if (list.some((s) => s.state === 'active')) return null;
  const coming = list.filter((s) => s.state === 'future').map((s) => s.id);
  const last = list.filter((s) => s.state === 'closed').at(-1);
  const planned = await defaultSprint(ctx, list);
  const next = planned?.state === 'future' ? planned : list.find((s) => s.state === 'future');
  const ids = [last, next].flatMap((s) => (s ? [s.id] : []));
  const open = ids.length
    ? await ctx.db
        .select({ assignee: issues.assigneeAccountId, sprintIds: issues.sprintIds, points: issues.storyPoints, estimate: issues.originalEstimateSeconds })
        .from(issues)
        .where(and(arrayOverlaps(issues.sprintIds, ids), lte(issues.hierarchyLevel, 0), or(ne(issues.statusCategory, 'done'), isNull(issues.statusCategory))))
    : [];
  const mine = (rows: typeof open) => rows.filter((row) => row.assignee === ctx.currentUserId).length;
  const left = open.filter((row) => last && row.sprintIds.includes(last.id) && !row.sprintIds.some((id) => coming.includes(id)));
  const ahead = open.filter((row) => next && row.sprintIds.includes(next.id));
  return {
    last: last ? { ...last, leftOver: left.length, myLeftOver: mine(left) } : null,
    next: next
      ? {
          ...next,
          tickets: ahead.length,
          mine: mine(ahead),
          unassigned: ahead.filter((row) => row.assignee === null).length,
          withoutPoints: ahead.filter((row) => !row.points && !row.estimate).length,
        }
      : null,
  };
}

async function corePeople(ctx: AppContext): Promise<PlanPersonDto[]> {
  const team = await getTeam(ctx);
  const rows = await ctx.db
    .select({
      accountId: users.id,
      displayName: users.displayName,
      avatarUrl: users.avatarUrl,
      job: teamMembers.job,
      color: teamMembers.color,
      dailyTargetMinutes: teamMembers.dailyTargetMinutes,
    })
    .from(teamMembers)
    .innerJoin(users, eq(users.id, teamMembers.userId))
    .where(and(eq(teamMembers.teamId, ctx.teamId), eq(teamMembers.inCore, true)))
    .orderBy(asc(users.displayName));
  return rows
    .map((row) => ({
      ...row,
      job: row.job as Job,
      dailyTargetMinutes: row.dailyTargetMinutes ?? team.dailyTargetMinutes,
      me: row.accountId === ctx.currentUserId,
    }))
    .sort((a, b) => jobRank(a.job) - jobRank(b.job));
}

type IssueRow = Omit<typeof issues.$inferSelect, 'description'>;
/** Descriptions are large and no planning screen shows them. */
const { description: _description, ...ISSUE_COLUMNS } = getTableColumns(issues);

function planIssueDto(ctx: AppContext, row: IssueRow, loggedMinutes: number, team: { timeZone: string; minutesPerPoint: number }, sprintIds = row.sprintIds) {
  return {
    id: row.id,
    key: row.key,
    summary: row.summary,
    type: row.type,
    typeIconUrl: row.typeIconUrl,
    status: row.status,
    statusCategory: row.statusCategory,
    assigneeAccountId: row.assigneeAccountId,
    assigneeDisplayName: row.assigneeDisplayName,
    priority: row.priority,
    sprintIds,
    parentKey: row.parentKey,
    hierarchyLevel: row.hierarchyLevel,
    storyPoints: row.storyPoints,
    pointsMinutes: pointsAsMinutes(row.storyPoints, team.minutesPerPoint),
    estimateMinutes: row.originalEstimateSeconds === null ? null : row.originalEstimateSeconds / 60,
    startDate: row.startDate,
    dueDate: row.dueDate,
    doneOn: row.doneAt ? localDate(row.doneAt, team.timeZone) : null,
    loggedMinutes,
    jiraUrl: jiraIssueUrl(ctx, row.key),
  };
}

export type PlanIssueDto = ReturnType<typeof planIssueDto>;

async function loggedByIssue(ctx: AppContext, ids: readonly string[]): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map();
  const rows = await ctx.db
    .select({ issueId: worklogs.issueId, seconds: sql<number>`coalesce(sum(${worklogs.timeSpentSeconds}), 0)::int` })
    .from(worklogs)
    .where(inArray(worklogs.issueId, [...ids]))
    .groupBy(worklogs.issueId);
  return new Map(rows.map((row) => [row.issueId, Number(row.seconds) / 60]));
}

/** Which of these weeks each ticket is in, so the screens can treat a week as they do a sprint. */
async function weeksByIssue(ctx: AppContext, team: Awaited<ReturnType<typeof getTeam>>, weeks: readonly PlanSprintDto[]): Promise<Map<string, number[]>> {
  const out = new Map<string, number[]>();
  for (const week of weeks) {
    for (const { id } of await ctx.db.select({ id: issues.id }).from(issues).where(ticketsOf(team, week))) out.set(id, [...(out.get(id) ?? []), week.id]);
  }
  return out;
}

/**
 * Everything the dashboard, timeline and hierarchy need for one sprint: every ticket in it, the
 * core team's tickets around it, and the epics above them all.
 */
export async function getPlan(ctx: AppContext, sprintId?: number) {
  const team = await getTeam(ctx);
  const { timeZone } = team;
  const today = todayIn(timeZone, ctx.now());
  const list = await planSprints(ctx, today, timeZone);
  const sprint = sprintId ? list.find((s) => s.id === sprintId) : await defaultSprint(ctx, list);
  if (sprintId && !sprint) throw notFound(`Sprint ${sprintId}`);
  const people = await corePeople(ctx);
  const coreIds = people.map((p) => p.accountId);

  const shown = list.map((s) => s.id);
  const inSprint = sprint ? ticketsOf(team, sprint) : undefined;
  const ofCoreTeam =
    coreIds.length && shown.length
      ? and(
          inArray(issues.assigneeAccountId, coreIds),
          or(
            ne(issues.statusCategory, 'done'),
            isNull(issues.statusCategory),
            ...(team.usesSprints ? [arrayOverlaps(issues.sprintIds, shown)] : list.map((week) => ticketsOf(team, week))),
          ),
        )
      : undefined;
  const wanted = or(inSprint, ofCoreTeam);
  const rows: IssueRow[] = wanted ? await ctx.db.select(ISSUE_COLUMNS).from(issues).where(and(ofProject(team), wanted)).orderBy(asc(issues.key)) : [];

  const have = new Set(rows.map((row) => row.key));
  let level: IssueRow[] = rows;
  for (let depth = 0; depth < 4; depth++) {
    const parents = [...new Set(level.flatMap((row) => (row.parentKey && !have.has(row.parentKey) ? [row.parentKey] : [])))];
    if (parents.length === 0) break;
    level = await ctx.db.select(ISSUE_COLUMNS).from(issues).where(inArray(issues.key, parents));
    for (const row of level) have.add(row.key);
    rows.push(...level);
  }
  const logged = await loggedByIssue(ctx, rows.map((row) => row.id));
  const weeks = team.usesSprints ? null : await weeksByIssue(ctx, team, list);

  // Same rule as the capacity grid: time on this sprint's tickets, dated inside the sprint.
  const days = new Map<string, number>();
  if (sprint?.startDate && sprint.endDate) {
    const row = await getSprintRow(ctx, sprint.id);
    const window =
      sprintWindow(row, timeZone) ??
      sprintWindow({ startAt: new Date(`${sprint.startDate}T12:00:00Z`), endAt: new Date(`${sprint.endDate}T12:00:00Z`) }, 'UTC');
    if (window) {
      const logs = await ctx.db
        .select({ accountId: worklogs.authorAccountId, startedAt: worklogs.startedAt, seconds: worklogs.timeSpentSeconds })
        .from(worklogs)
        .innerJoin(issues, eq(issues.id, worklogs.issueId))
        .where(and(ticketsOf(team, sprint), gte(worklogs.startedAt, window.start), lt(worklogs.startedAt, window.end)));
      for (const log of logs) {
        const id = `${log.accountId}|${localDate(log.startedAt, timeZone)}`;
        days.set(id, (days.get(id) ?? 0) + log.seconds / 60);
      }
    }
  }

  const lookBack = addDays(today, -TIME_OFF_BACK_DAYS);
  const first = list[0]?.startDate && list[0].startDate < lookBack ? list[0].startDate : lookBack;
  const last = list.reduce((max, s) => (s.endDate && s.endDate > max ? s.endDate : max), addDays(today, TIME_OFF_AHEAD_DAYS));
  return {
    today,
    timeZone,
    dailyTargetMinutes: team.dailyTargetMinutes,
    weekendDays: team.weekendDays,
    minutesPerPoint: team.minutesPerPoint,
    usesSprints: team.usesSprints,
    sprint: sprint ?? null,
    sprints: list,
    people,
    calendar: await listCalendar(ctx, first, last),
    timeOff: (await listTimeOff(ctx, { from: first, to: last })).filter((day) => coreIds.includes(day.accountId)),
    issues: rows.map((row) => planIssueDto(ctx, row, logged.get(row.id) ?? 0, team, weeks ? (weeks.get(row.id) ?? []) : row.sprintIds)),
    logged: [...days].map(([id, minutes]) => {
      const [accountId, date] = id.split('|') as [string, string];
      return { accountId, date, minutes };
    }),
  };
}

/** Lead only. Dates for a sprint Jira has not scheduled yet; `null` goes back to the suggestion. */
export async function setSprintDates(ctx: AppContext, sprintId: number, dates: { startDate: string; endDate: string } | null) {
  await requireLead(ctx, 'plan sprint dates');
  const team = await getTeam(ctx);
  const row = await getSprintRow(ctx, sprintId);
  if (team.boardId && row.boardId !== team.boardId) throw notFound(`Sprint ${sprintId}`);
  if (row.startAt && row.endAt) throw conflict(`${row.name} has its dates in Jira; change them there`);
  if (dates) {
    if (!isValidDate(dates.startDate) || !isValidDate(dates.endDate)) throw badRequest('Give both dates as YYYY-MM-DD');
    if (dates.endDate < dates.startDate) throw badRequest('The sprint must end on or after the day it starts');
    if (addDays(dates.startDate, 60) < dates.endDate) throw badRequest('A sprint can be at most 60 days long');
  }
  await ctx.db
    .update(sprints)
    .set({ plannedStart: dates?.startDate ?? null, plannedEnd: dates?.endDate ?? null })
    .where(eq(sprints.id, sprintId));
  const list = await planSprints(ctx, todayIn(team.timeZone, ctx.now()), team.timeZone);
  const saved = list.find((s) => s.id === sprintId);
  if (!saved) throw notFound(`Sprint ${sprintId}`);
  return saved;
}

export interface TimeOffInput {
  accountId: string;
  from: string;
  to: string;
  kind: TimeOffKind | 'none';
  reason?: string;
  /** The leave being changed: its days are cleared first, so a shorter or moved one leaves none behind. */
  replaces?: { from: string; to: string };
}

/** Everyone may set their own time off; leads may set anyone's. Weekends in the range are skipped. */
export async function setTimeOff(ctx: AppContext, input: TimeOffInput) {
  for (const { from, to } of [input, ...(input.replaces ? [input.replaces] : [])]) {
    if (!isValidDate(from) || !isValidDate(to)) throw badRequest('Give both dates as YYYY-MM-DD');
    if (to < from) throw badRequest('The last day must be on or after the first');
    if (addDays(from, MAX_TIME_OFF_DAYS) < to) throw badRequest(`Set at most ${MAX_TIME_OFF_DAYS} days at a time`);
  }
  if (input.accountId !== ctx.currentUserId) await requireLead(ctx, "set someone else's time off");
  const [member] = await ctx.db
    .select({ userId: teamMembers.userId })
    .from(teamMembers)
    .where(and(eq(teamMembers.teamId, ctx.teamId), eq(teamMembers.userId, input.accountId)));
  if (!member) throw notFound(`Member ${input.accountId}`);

  const { kind } = input;
  const reason = input.reason?.trim() || null;
  const { weekendDays } = await getTeam(ctx);
  const dates = eachDate(input.from, input.to).filter((date) => !isWeekend(date, weekendDays));
  if (kind !== 'none' && dates.length === 0) throw badRequest('Nobody works on those weekdays, so they are off already');

  await ctx.db.transaction(async (tx) => {
    const clear = async ({ from, to }: { from: string; to: string }) => {
      const inRange = (source: DaySource) =>
        and(
          eq(memberDayOverrides.teamId, ctx.teamId),
          eq(memberDayOverrides.userId, input.accountId),
          eq(memberDayOverrides.source, source),
          gte(memberDayOverrides.date, from),
          lte(memberDayOverrides.date, to),
        );
      await tx.delete(memberDayOverrides).where(inRange('manual'));
      // Their calendar still says they are off, so "at work" has to be written down.
      const fromFeed = await tx.select({ date: memberDayOverrides.date }).from(memberDayOverrides).where(inRange('calendar'));
      if (fromFeed.length)
        await tx.insert(memberDayOverrides).values(fromFeed.map(({ date }) => ({ teamId: ctx.teamId, userId: input.accountId, date, kind: 'none', source: 'manual' })));
    };
    if (input.replaces) await clear(input.replaces);
    if (kind === 'none') return clear(input);
    await tx
      .insert(memberDayOverrides)
      .values(dates.map((date) => ({ teamId: ctx.teamId, userId: input.accountId, date, kind, reason, source: 'manual' })))
      .onConflictDoUpdate({
        target: [memberDayOverrides.teamId, memberDayOverrides.userId, memberDayOverrides.date, memberDayOverrides.source],
        set: { kind, reason },
      });
  });
  return listTimeOff(ctx, { accountId: input.accountId, from: input.from, to: input.to });
}

export interface PlanFieldsInput {
  dueDate?: string | null;
  startDate?: string | null;
  storyPoints?: number | null;
}

/** Writes a ticket's dates or story points to Jira, then to the cache. Refused writes change nothing. */
export async function updatePlanFields(ctx: AppContext, key: string, input: PlanFieldsInput): Promise<PlanIssueDto> {
  const issue = await getIssueByKey(ctx, key);
  for (const date of [input.dueDate, input.startDate]) if (date && !isValidDate(date)) throw badRequest(`Invalid date ${date}`);
  const start = input.startDate === undefined ? issue.startDate : input.startDate;
  const due = input.dueDate === undefined ? issue.dueDate : input.dueDate;
  if (start && due && due < start) throw badRequest('The due date must be on or after the start date');

  const fields: Record<string, unknown> = {};
  const cache: Partial<typeof issues.$inferInsert> = {};
  const team = await getTeam(ctx);
  try {
    const ids = await customFieldIds(ctx);
    const editable = await getEditableFieldIds(ctx.jira, issue.key);
    const need = (id: string | undefined, label: string): string => {
      if (!id || !editable.has(id)) throw forbidden(`Jira does not let you set the ${label} on ${issue.key}`);
      return id;
    };
    if (input.dueDate !== undefined) {
      fields[need('duedate', 'due date')] = input.dueDate;
      cache.dueDate = input.dueDate;
    }
    if (input.startDate !== undefined) {
      fields[need(ids.startDate, 'start date')] = input.startDate;
      cache.startDate = input.startDate;
    }
    if (input.storyPoints !== undefined) {
      fields[need(ids.storyPoints.find((id) => editable.has(id)), 'story points')] = input.storyPoints;
      cache.storyPoints = input.storyPoints;
    }
    if (Object.keys(fields).length === 0) throw badRequest('Nothing to change');
    await updateIssueFields(ctx.jira, issue.key, fields);
  } catch (error) {
    if (!(error instanceof HttpError)) await auditPlan(ctx, issue.key, fields, 502, jiraErrorMessage(error));
    throw asHttpError(error);
  }
  await auditPlan(ctx, issue.key, fields, 204);
  const [updated] = await ctx.db.update(issues).set({ ...cache, syncedAt: ctx.now() }).where(eq(issues.id, issue.id)).returning();
  const logged = await loggedByIssue(ctx, [issue.id]);
  return planIssueDto(ctx, updated!, logged.get(issue.id) ?? 0, team);
}

async function auditPlan(ctx: AppContext, issueKey: string, request: unknown, responseStatus: number, error?: string) {
  await ctx.db.insert(writeAudit).values({ userId: ctx.currentUserId, action: 'issue.plan', issueKey, request, responseStatus, error: error ?? null, createdAt: ctx.now() });
}
