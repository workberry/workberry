/** Read models for the ticket explorer, the log panel and the Today / week view. */
import {
  adfToText,
  addDays,
  eachDate,
  firstWeekday,
  formatDuration,
  localDate,
  localTime,
  isWeekend,
  pointsAsMinutes,
  startOfWeek,
  todayIn,
  zonedToInstant,
} from '@workberry/core';
import { issues, worklogs } from '@workberry/db';
import { and, desc, eq, gte, ilike, inArray, isNull, lt, ne, or, sql } from 'drizzle-orm';
import type { AppContext } from '../context';
import {
  currentSprint,
  getSprintRow,
  personCapacity,
  sprintDto,
  sprintGrid,
  teamCapacity,
} from './capacity';
import { notFound } from './errors';
import { ticketsOf } from './weeks';

export type IssueView = 'my-sprint' | 'my-open' | 'team-sprint' | 'search';

export interface ListIssuesParams {
  view: IssueView;
  sprintId?: number;
  q?: string;
  status?: string;
  type?: string;
  assignee?: string;
  limit?: number;
}

type IssueRow = typeof issues.$inferSelect;
type WorklogRecord = typeof worklogs.$inferSelect;

export interface IssueDto {
  id: string;
  key: string;
  summary: string;
  type: string | null;
  typeIconUrl: string | null;
  status: string | null;
  statusCategory: string | null;
  assigneeAccountId: string | null;
  assigneeDisplayName: string | null;
  priority: string | null;
  sprintId: number | null;
  parentKey: string | null;
  storyPoints: number | null;
  /** The points as time, by the team's own rate. */
  pointsMinutes: number | null;
  estimateMinutes: number | null;
  startDate: string | null;
  dueDate: string | null;
  jiraUpdatedAt: string | null;
  jiraUrl: string;
  loggedInSprintSeconds: number;
  loggedTotalSeconds: number;
  myLoggedSeconds: number;
  lastLoggedAt: string | null;
}

export interface WorklogDto {
  id: string;
  issueId: string;
  issueKey: string;
  authorAccountId: string;
  authorDisplayName: string;
  startedAt: string;
  /** Local date and time in the viewer's zone, ready for the edit form. */
  startedDate: string;
  startedTime: string;
  timeSpentSeconds: number;
  timeSpent: string;
  commentText: string | null;
  mine: boolean;
  jiraUpdatedAt: string | null;
}

/** The calendar-day window of a sprint in the team zone: [start 00:00, day-after-end 00:00). */
export function sprintWindow(
  sprint: { startAt: Date | null; endAt: Date | null },
  timeZone: string,
): { start: Date; end: Date; firstDay: string; lastDay: string } | null {
  if (!sprint.startAt || !sprint.endAt) return null;
  const firstDay = localDate(sprint.startAt, timeZone);
  const lastDay = localDate(sprint.endAt, timeZone);
  return {
    firstDay,
    lastDay,
    start: zonedToInstant(firstDay, '00:00', timeZone),
    end: zonedToInstant(addDays(lastDay, 1), '00:00', timeZone),
  };
}

export function jiraIssueUrl(ctx: AppContext, key: string): string {
  return `${ctx.env.JIRA_SITE_URL.replace(/\/+$/, '')}/browse/${key}`;
}

export function worklogDto(ctx: AppContext, row: WorklogRecord, timeZone: string): WorklogDto {
  return {
    id: row.id,
    issueId: row.issueId,
    issueKey: row.issueKey,
    authorAccountId: row.authorAccountId,
    authorDisplayName: row.authorDisplayName ?? row.authorAccountId,
    startedAt: row.startedAt.toISOString(),
    startedDate: localDate(row.startedAt, timeZone),
    startedTime: localTime(row.startedAt, timeZone),
    timeSpentSeconds: row.timeSpentSeconds,
    timeSpent: formatDuration(row.timeSpentSeconds),
    commentText: row.commentText,
    mine: row.authorAccountId === ctx.currentUserId,
    jiraUpdatedAt: row.jiraUpdatedAt?.toISOString() ?? null,
  };
}

interface Aggregate {
  total: number;
  inSprint: number;
  mine: number;
  last: string | null;
}

async function aggregates(
  ctx: AppContext,
  issueIds: readonly string[],
  window: { start: Date; end: Date } | null,
): Promise<Map<string, Aggregate>> {
  const map = new Map<string, Aggregate>();
  if (issueIds.length === 0) return map;
  const inSprintExpr = window
    ? sql<number>`coalesce(sum(case when ${worklogs.startedAt} >= ${window.start} and ${worklogs.startedAt} < ${window.end} then ${worklogs.timeSpentSeconds} else 0 end), 0)::int`
    : sql<number>`0`;
  const rows = await ctx.db
    .select({
      issueId: worklogs.issueId,
      total: sql<number>`coalesce(sum(${worklogs.timeSpentSeconds}), 0)::int`,
      inSprint: inSprintExpr,
      mine: sql<number>`coalesce(sum(case when ${worklogs.authorAccountId} = ${ctx.currentUserId} then ${worklogs.timeSpentSeconds} else 0 end), 0)::int`,
      last: sql<Date | string | null>`max(${worklogs.startedAt})`,
    })
    .from(worklogs)
    .where(inArray(worklogs.issueId, [...issueIds]))
    .groupBy(worklogs.issueId);
  for (const row of rows) {
    map.set(row.issueId, {
      total: Number(row.total),
      inSprint: Number(row.inSprint),
      mine: Number(row.mine),
      last: row.last ? new Date(row.last).toISOString() : null,
    });
  }
  return map;
}

function issueDto(ctx: AppContext, row: IssueRow, agg: Aggregate | undefined, minutesPerPoint: number): IssueDto {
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
    sprintId: row.sprintId,
    parentKey: row.parentKey,
    storyPoints: row.storyPoints,
    pointsMinutes: pointsAsMinutes(row.storyPoints, minutesPerPoint),
    estimateMinutes: row.originalEstimateSeconds === null ? null : row.originalEstimateSeconds / 60,
    startDate: row.startDate,
    dueDate: row.dueDate,
    jiraUpdatedAt: row.jiraUpdatedAt?.toISOString() ?? null,
    jiraUrl: jiraIssueUrl(ctx, row.key),
    loggedInSprintSeconds: agg?.inSprint ?? 0,
    loggedTotalSeconds: agg?.total ?? 0,
    myLoggedSeconds: agg?.mine ?? 0,
    lastLoggedAt: agg?.last ?? null,
  };
}

/** One query for every view; grouping and sorting happen in the client. */
export async function listIssues(ctx: AppContext, params: ListIssuesParams) {
  const { team, timeZone } = await teamCapacity(ctx);
  const sprint = params.sprintId ? await getSprintRow(ctx, params.sprintId) : await currentSprint(ctx);
  const window = sprint ? sprintWindow(sprint, timeZone) : null;
  const me = ctx.currentUserId;

  const conditions = [];
  switch (params.view) {
    case 'my-sprint':
      conditions.push(eq(issues.assigneeAccountId, me));
      conditions.push(sprint ? ticketsOf(team, sprint) : sql`false`);
      break;
    case 'team-sprint':
      conditions.push(sprint ? ticketsOf(team, sprint) : sql`false`);
      break;
    case 'my-open':
      conditions.push(eq(issues.assigneeAccountId, me));
      conditions.push(or(ne(issues.statusCategory, 'done'), isNull(issues.statusCategory)));
      break;
    case 'search':
      break;
  }
  if (params.q?.trim()) {
    const needle = `%${params.q.trim()}%`;
    conditions.push(or(ilike(issues.key, needle), ilike(issues.summary, needle)));
  }
  if (params.status) conditions.push(eq(issues.status, params.status));
  if (params.type) conditions.push(eq(issues.type, params.type));
  if (params.assignee) conditions.push(eq(issues.assigneeAccountId, params.assignee));

  const rows = await ctx.db
    .select()
    .from(issues)
    .where(and(...conditions))
    .orderBy(desc(issues.jiraUpdatedAt))
    .limit(Math.min(params.limit ?? 500, 1000));
  const agg = await aggregates(ctx, rows.map((r) => r.id), window);
  return {
    sprint: sprint ? sprintDto(sprint) : null,
    issues: rows.map((row) => issueDto(ctx, row, agg.get(row.id), team.minutesPerPoint)),
  };
}

export async function getIssueByKey(ctx: AppContext, key: string): Promise<IssueRow> {
  const [row] = await ctx.db.select().from(issues).where(eq(issues.key, key.toUpperCase()));
  if (!row) throw notFound(`Issue ${key}`);
  return row;
}

/** The ticket drawer's data. Comments and transitions are read on their own. */
export async function issueDetail(ctx: AppContext, key: string) {
  const row = await getIssueByKey(ctx, key);
  const { team, timeZone } = await teamCapacity(ctx);
  const sprint = row.sprintId ? await getSprintRow(ctx, row.sprintId).catch(() => undefined) : undefined;
  const window = sprint ? sprintWindow(sprint, timeZone) : null;
  const agg = await aggregates(ctx, [row.id], window);
  const logs = await listIssueWorklogs(ctx, key);
  return {
    issue: issueDto(ctx, row, agg.get(row.id), team.minutesPerPoint),
    descriptionText: row.description ? adfToText(row.description) : '',
    sprint: sprint ? sprintDto(sprint) : null,
    worklogs: logs,
  };
}

/** An issue's worklogs newest first. */
export async function listIssueWorklogs(ctx: AppContext, key: string): Promise<WorklogDto[]> {
  const row = await getIssueByKey(ctx, key);
  const { timeZone } = await teamCapacity(ctx);
  const logs = await ctx.db
    .select()
    .from(worklogs)
    .where(eq(worklogs.issueId, row.id))
    .orderBy(desc(worklogs.startedAt), desc(worklogs.id));
  return logs.map((log) => worklogDto(ctx, log, timeZone));
}

export type TodayStatus = 'good' | 'warning' | 'critical' | 'off';

export interface SummaryDto {
  date: string;
  timeZone: string;
  today: {
    loggedMinutes: number;
    targetMinutes: number;
    remainingMinutes: number;
    status: TodayStatus;
  };
  /** `weekend` is a weekday the team never works. */
  week: Array<{ date: string; loggedMinutes: number; capacityMinutes: number; isToday: boolean; weekend: boolean }>;
  sprint: {
    id: number;
    name: string;
    /** `closed` when no sprint is running and this is the one that ended last. */
    state: string;
    firstDay: string;
    lastDay: string;
    loggedMinutes: number;
    expectedMinutes: number;
    expectedToDateMinutes: number;
    missingToDateMinutes: number;
    outsideWindowMinutes: number;
  } | null;
}

/** The Today bar, the week strip and the viewer's sprint standing. */
export async function mySummary(ctx: AppContext, date?: string): Promise<SummaryDto> {
  const { timeZone, weekendDays, on: capacityOn } = await personCapacity(ctx, ctx.currentUserId);
  const realToday = todayIn(timeZone, ctx.now());
  const today = date ?? realToday;

  const weekStart = startOfWeek(today, firstWeekday(weekendDays));
  const days = eachDate(weekStart, addDays(weekStart, 6));
  const rangeStart = zonedToInstant(weekStart, '00:00', timeZone);
  const rangeEnd = zonedToInstant(addDays(weekStart, 7), '00:00', timeZone);
  const logs = await ctx.db
    .select({ startedAt: worklogs.startedAt, seconds: worklogs.timeSpentSeconds })
    .from(worklogs)
    .where(
      and(
        eq(worklogs.authorAccountId, ctx.currentUserId),
        gte(worklogs.startedAt, rangeStart),
        lt(worklogs.startedAt, rangeEnd),
      ),
    );
  const minutesByDay = new Map<string, number>();
  for (const log of logs) {
    const day = localDate(log.startedAt, timeZone);
    minutesByDay.set(day, (minutesByDay.get(day) ?? 0) + log.seconds / 60);
  }

  const loggedToday = minutesByDay.get(today) ?? 0;
  const targetToday = capacityOn(today);
  let status: TodayStatus = 'warning';
  if (targetToday === 0) status = 'off';
  else if (loggedToday >= targetToday) status = 'good';
  else if (today === realToday && localTime(ctx.now(), timeZone) >= '15:00' && loggedToday < targetToday / 2) {
    status = 'critical';
  }

  const sprint = await currentSprint(ctx);
  let sprintPart: SummaryDto['sprint'] = null;
  if (sprint?.startAt && sprint.endAt) {
    const gridResponse = await sprintGrid(ctx, sprint.id);
    const row = gridResponse.grid.rows.find((r) => r.accountId === ctx.currentUserId);
    const toDate = gridResponse.toDate.perPerson.find((p) => p.accountId === ctx.currentUserId);
    const expectedToDate = gridResponse.grid.days
      .filter((d) => d.date <= realToday)
      .reduce((sum, d) => sum + d.capacityMinutes, 0);
    sprintPart = {
      id: sprint.id,
      name: sprint.name,
      state: sprint.state,
      firstDay: gridResponse.grid.days[0]?.date ?? '',
      lastDay: gridResponse.grid.days.at(-1)?.date ?? '',
      loggedMinutes: row?.loggedMinutes ?? 0,
      expectedMinutes: row?.expectedMinutes ?? gridResponse.grid.days.reduce((s, d) => s + d.capacityMinutes, 0),
      expectedToDateMinutes: toDate?.expectedMinutes ?? expectedToDate,
      missingToDateMinutes: toDate?.missingMinutes ?? expectedToDate,
      outsideWindowMinutes: row?.outsideWindowMinutes ?? 0,
    };
  }

  return {
    date: today,
    timeZone,
    today: {
      loggedMinutes: loggedToday,
      targetMinutes: targetToday,
      remainingMinutes: Math.max(0, targetToday - loggedToday),
      status,
    },
    week: days.map((day) => ({
      date: day,
      loggedMinutes: minutesByDay.get(day) ?? 0,
      capacityMinutes: capacityOn(day),
      isToday: day === realToday,
      weekend: isWeekend(day, weekendDays),
    })),
    sprint: sprintPart,
  };
}

/** Everything the viewer logged on one day, across tickets, newest first. */
export async function dayWorklogs(ctx: AppContext, date: string) {
  const { timeZone } = await teamCapacity(ctx);
  const start = zonedToInstant(date, '00:00', timeZone);
  const end = zonedToInstant(addDays(date, 1), '00:00', timeZone);
  const rows = await ctx.db
    .select({ worklog: worklogs, summary: issues.summary })
    .from(worklogs)
    .leftJoin(issues, eq(issues.id, worklogs.issueId))
    .where(
      and(
        eq(worklogs.authorAccountId, ctx.currentUserId),
        gte(worklogs.startedAt, start),
        lt(worklogs.startedAt, end),
      ),
    )
    .orderBy(desc(worklogs.startedAt));
  return rows.map((row) => ({
    ...worklogDto(ctx, row.worklog, timeZone),
    issueSummary: row.summary ?? '',
  }));
}

/** Minutes the viewer has logged on `date`; used for the 12h warning after a write. */
export async function myMinutesOn(ctx: AppContext, date: string, timeZone: string): Promise<number> {
  const start = zonedToInstant(date, '00:00', timeZone);
  const end = zonedToInstant(addDays(date, 1), '00:00', timeZone);
  const [row] = await ctx.db
    .select({ seconds: sql<number>`coalesce(sum(${worklogs.timeSpentSeconds}), 0)::int` })
    .from(worklogs)
    .where(
      and(
        eq(worklogs.authorAccountId, ctx.currentUserId),
        gte(worklogs.startedAt, start),
        lt(worklogs.startedAt, end),
      ),
    );
  return Number(row?.seconds ?? 0) / 60;
}
