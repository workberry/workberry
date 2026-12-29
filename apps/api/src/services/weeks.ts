/**
 * A team whose board has no sprints is shown week by week: a week takes the place of a sprint on
 * every screen. Weeks are worked out, never stored. The id of one is its first day as a negative
 * number (-20261228), so it cannot be taken for a Jira sprint.
 */
import { addDays, firstWeekday, formatDateLabel, isValidDate, startOfWeek, todayIn, zonedToInstant } from '@workberry/core';
import { issues, sprints, worklogs, type teams } from '@workberry/db';
import { and, arrayContains, eq, gte, isNull, like, lt, lte, ne, or, sql, type SQL } from 'drizzle-orm';

type Team = typeof teams.$inferSelect;
type SprintRow = typeof sprints.$inferSelect;

/** How far back tickets are mirrored for these teams, so the weeks before today are complete. */
export const RECENT_DAYS = 45;
const PAST_WEEKS = 6;
const MOST_WEEKS = 52;

export function isWeek(sprintId: number): boolean {
  return sprintId < 0;
}

function firstDayOf(weekId: number): string {
  return String(-weekId).replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
}

function weekFrom(team: Team, first: string, now: Date): SprintRow {
  const last = addDays(first, 6);
  const today = todayIn(team.timeZone, now);
  return {
    id: -Number(first.replaceAll('-', '')),
    boardId: team.boardId,
    name: `Week of ${formatDateLabel(first).split(' ').slice(1).join(' ')}`,
    state: last < today ? 'closed' : first > today ? 'future' : 'active',
    goal: null,
    startAt: zonedToInstant(first, '00:00', team.timeZone),
    endAt: zonedToInstant(last, '23:59', team.timeZone),
    completeAt: null,
    plannedStart: null,
    plannedEnd: null,
    syncedAt: now,
  };
}

const thisWeek = (team: Team, now: Date) => startOfWeek(todayIn(team.timeZone, now), firstWeekday(team.weekendDays));

export function currentWeek(team: Team, now: Date): SprintRow {
  return weekFrom(team, thisWeek(team, now), now);
}

/** The week with that id, if the team's weeks begin on that day. */
export function weekById(team: Team, id: number, now: Date): SprintRow | undefined {
  const first = firstDayOf(id);
  if (team.usesSprints || !isValidDate(first) || startOfWeek(first, firstWeekday(team.weekendDays)) !== first) return undefined;
  return weekFrom(team, first, now);
}

/** The weeks to choose from, oldest first: as far back as there are tickets for. */
export function weeksAround(team: Team, now: Date, ahead: number, back?: number): SprintRow[] {
  const current = thisWeek(team, now);
  const age = Math.floor((now.getTime() - team.createdAt.getTime()) / (7 * 86_400_000));
  const past = back ?? Math.min(MOST_WEEKS, Math.max(PAST_WEEKS, age));
  return Array.from({ length: past + 1 + ahead }, (_, i) => weekFrom(team, addDays(current, (i - past) * 7), now));
}

/** Hours dated in the week; undefined for a sprint, where hours outside its dates are shown as such. */
export function hoursOf(team: Team, sprint: { id: number }): SQL | undefined {
  if (!isWeek(sprint.id)) return undefined;
  const first = firstDayOf(sprint.id);
  return and(
    gte(worklogs.startedAt, zonedToInstant(first, '00:00', team.timeZone)),
    lt(worklogs.startedAt, zonedToInstant(addDays(first, 7), '00:00', team.timeZone)),
  );
}

/**
 * The tickets of a sprint, or of a week: what was worked on, finished or due in it, and for the
 * week that is running also what is in progress or overdue.
 */
export function ticketsOf(team: Team, sprint: { id: number; state: string }): SQL {
  if (!isWeek(sprint.id)) return arrayContains(issues.sprintIds, [sprint.id]);
  const first = firstDayOf(sprint.id);
  const last = addDays(first, 6);
  const start = zonedToInstant(first, '00:00', team.timeZone);
  const end = zonedToInstant(addDays(first, 7), '00:00', team.timeZone);
  const open = or(ne(issues.statusCategory, 'done'), isNull(issues.statusCategory));
  return and(
    ofProject(team),
    or(
      sql`exists (select 1 from ${worklogs} where ${and(eq(worklogs.issueId, issues.id), hoursOf(team, sprint))})`,
      and(
        lte(issues.hierarchyLevel, 0),
        or(
          and(gte(issues.doneAt, start), lt(issues.doneAt, end)),
          and(gte(issues.dueDate, first), lte(issues.dueDate, last)),
          sprint.state === 'active' ? and(open, or(eq(issues.statusCategory, 'indeterminate'), lt(issues.dueDate, first))) : undefined,
        ),
      ),
    ),
  )!;
}

/** The cache is shared by every team on the server. */
export function ofProject(team: Team): SQL | undefined {
  return team.projectKey ? like(issues.key, `${team.projectKey}-%`) : undefined;
}
