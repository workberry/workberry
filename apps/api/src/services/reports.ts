/** Cross-ticket questions answered from the cache. */
import { localDate } from '@workberry/core';
import { assigneeHistory, issues, worklogs } from '@workberry/db';
import { and, asc, desc, eq, gte, ilike, inArray, lt, or, sql } from 'drizzle-orm';
import type { AppContext } from '../context';
import { getSprintRow, sprintDto, teamCapacity } from './capacity';
import { badRequest } from './errors';
import { jiraIssueUrl, sprintWindow } from './queries';
import { hoursOf, ticketsOf } from './weeks';

export interface BugHolder {
  accountId: string;
  displayName: string;
  fromAt: string;
  toAt: string | null;
}

export interface BugRow {
  key: string;
  summary: string;
  status: string | null;
  statusCategory: string | null;
  priority: string | null;
  currentAssigneeAccountId: string | null;
  currentAssigneeDisplayName: string | null;
  heldBy: BugHolder[];
  jiraUpdatedAt: string | null;
  jiraUrl: string;
}

/** Every bug a person has or had, with who holds it now. */
export async function bugsByPerson(ctx: AppContext, accountId?: string) {
  const bugRows = await ctx.db
    .select()
    .from(issues)
    .where(ilike(issues.type, 'bug'))
    .orderBy(desc(issues.jiraUpdatedAt));
  const ids = bugRows.map((b) => b.id);
  const history = ids.length
    ? await ctx.db.select().from(assigneeHistory).where(inArray(assigneeHistory.issueId, ids)).orderBy(asc(assigneeHistory.fromAt))
    : [];
  const byIssue = new Map<string, BugHolder[]>();
  for (const row of history) {
    const list = byIssue.get(row.issueId) ?? [];
    list.push({
      accountId: row.accountId,
      displayName: row.displayName ?? row.accountId,
      fromAt: row.fromAt.toISOString(),
      toAt: row.toAt?.toISOString() ?? null,
    });
    byIssue.set(row.issueId, list);
  }

  const people = new Map<string, string>();
  const bugs: BugRow[] = [];
  for (const bug of bugRows) {
    const heldBy = byIssue.get(bug.id) ?? [];
    if (heldBy.length === 0 && bug.assigneeAccountId) {
      heldBy.push({ accountId: bug.assigneeAccountId, displayName: bug.assigneeDisplayName ?? bug.assigneeAccountId, fromAt: bug.jiraUpdatedAt?.toISOString() ?? '', toAt: null });
    }
    for (const h of heldBy) people.set(h.accountId, h.displayName);
    if (bug.assigneeAccountId) people.set(bug.assigneeAccountId, bug.assigneeDisplayName ?? bug.assigneeAccountId);
    const involved = !accountId || bug.assigneeAccountId === accountId || heldBy.some((h) => h.accountId === accountId);
    if (!involved) continue;
    bugs.push({
      key: bug.key,
      summary: bug.summary,
      status: bug.status,
      statusCategory: bug.statusCategory,
      priority: bug.priority,
      currentAssigneeAccountId: bug.assigneeAccountId,
      currentAssigneeDisplayName: bug.assigneeDisplayName,
      heldBy,
      jiraUpdatedAt: bug.jiraUpdatedAt?.toISOString() ?? null,
      jiraUrl: jiraIssueUrl(ctx, bug.key),
    });
  }
  return {
    accountId: accountId ?? null,
    people: [...people.entries()].map(([id, displayName]) => ({ accountId: id, displayName })).sort((a, b) => a.displayName.localeCompare(b.displayName)),
    bugs,
  };
}

export interface TicketTimeRow {
  key: string;
  summary: string;
  status: string | null;
  statusCategory: string | null;
  assigneeDisplayName: string | null;
  inWindowMinutes: number;
  outsideWindowMinutes: number;
  byAuthor: Array<{ accountId: string; displayName: string; minutes: number }>;
  jiraUrl: string;
}

/** Per-ticket time inside the sprint window, split by author. */
export async function sprintTicketTime(ctx: AppContext, sprintId: number) {
  const sprint = await getSprintRow(ctx, sprintId);
  const { team, timeZone } = await teamCapacity(ctx);
  const window = sprintWindow(sprint, timeZone);
  if (!window) throw badRequest(`Sprint ${sprint.name} has no start or end date`);

  const ticketRows = await ctx.db.select().from(issues).where(ticketsOf(team, sprint)).orderBy(asc(issues.key));
  const ids = ticketRows.map((t) => t.id);
  const logs = ids.length
    ? await ctx.db
        .select({
          issueId: worklogs.issueId,
          accountId: worklogs.authorAccountId,
          displayName: worklogs.authorDisplayName,
          startedAt: worklogs.startedAt,
          seconds: worklogs.timeSpentSeconds,
        })
        .from(worklogs)
        .where(and(inArray(worklogs.issueId, ids), hoursOf(team, sprint)))
    : [];

  const perIssue = new Map<string, { inWindow: number; outside: number; byAuthor: Map<string, { displayName: string; minutes: number }> }>();
  const authors = new Map<string, string>();
  for (const log of logs) {
    const entry = perIssue.get(log.issueId) ?? { inWindow: 0, outside: 0, byAuthor: new Map() };
    const minutes = log.seconds / 60;
    const inside = log.startedAt >= window.start && log.startedAt < window.end;
    if (inside) {
      entry.inWindow += minutes;
      const author = entry.byAuthor.get(log.accountId) ?? { displayName: log.displayName ?? log.accountId, minutes: 0 };
      author.minutes += minutes;
      entry.byAuthor.set(log.accountId, author);
      authors.set(log.accountId, author.displayName);
    } else {
      entry.outside += minutes;
    }
    perIssue.set(log.issueId, entry);
  }

  const tickets: TicketTimeRow[] = ticketRows.map((t) => {
    const entry = perIssue.get(t.id);
    return {
      key: t.key,
      summary: t.summary,
      status: t.status,
      statusCategory: t.statusCategory,
      assigneeDisplayName: t.assigneeDisplayName,
      inWindowMinutes: entry?.inWindow ?? 0,
      outsideWindowMinutes: entry?.outside ?? 0,
      byAuthor: entry
        ? [...entry.byAuthor.entries()]
            .map(([accountId, a]) => ({ accountId, displayName: a.displayName, minutes: a.minutes }))
            .sort((a, b) => b.minutes - a.minutes)
        : [],
      jiraUrl: jiraIssueUrl(ctx, t.key),
    };
  });
  tickets.sort((a, b) => b.inWindowMinutes - a.inWindowMinutes || a.key.localeCompare(b.key));

  return {
    sprint: sprintDto(sprint),
    window: { firstDay: window.firstDay, lastDay: window.lastDay },
    authors: [...authors.entries()].map(([accountId, displayName]) => ({ accountId, displayName })).sort((a, b) => a.displayName.localeCompare(b.displayName)),
    totals: {
      inWindowMinutes: tickets.reduce((s, t) => s + t.inWindowMinutes, 0),
      outsideWindowMinutes: tickets.reduce((s, t) => s + t.outsideWindowMinutes, 0),
    },
    tickets,
  };
}

/** Minutes a person logged on a given team-zone date; shared by reminders. */
export async function minutesLoggedOn(ctx: AppContext, accountId: string, date: string, timeZone: string): Promise<number> {
  const rows = await ctx.db
    .select({ startedAt: worklogs.startedAt, seconds: worklogs.timeSpentSeconds })
    .from(worklogs)
    .where(
      and(
        eq(worklogs.authorAccountId, accountId),
        gte(worklogs.startedAt, new Date(Date.parse(`${date}T00:00:00Z`) - 36 * 3600_000)),
        lt(worklogs.startedAt, new Date(Date.parse(`${date}T00:00:00Z`) + 36 * 3600_000)),
      ),
    );
  return rows.filter((r) => localDate(r.startedAt, timeZone) === date).reduce((s, r) => s + r.seconds / 60, 0);
}

export { or, sql };
