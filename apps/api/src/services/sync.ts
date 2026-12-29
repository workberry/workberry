/**
 * Jira → Postgres sync. Full sync rebuilds the active, most recent and next few sprints (or, for a
 * board without sprints, what is in progress or changed lately), the open work of the core team,
 * the user's own issues, and the epics above all of those; incremental sync follows `worklog/updated`, `worklog/deleted` and `updated >= -Nm`.
 * Both are idempotent upserts keyed by Jira ids, so re-running is always safe. What Jira is asked for
 * takes a while to arrive, so an answer never replaces a row Workberry wrote after asking (`readAt`).
 */
import {
  assigneeIntervals,
  AtlassianHttpError,
  adfToText,
  collect,
  findSprintFieldId,
  findStartDateFieldId,
  findStoryPointFieldIds,
  getBoardSprints,
  getBoards,
  getFields,
  getIssue,
  getIssueChangelog,
  getIssueWorklogs,
  getWorklogIdsDeletedSince,
  getWorklogIdsUpdatedSince,
  getWorklogsByIds,
  parseAtlassianInstant,
  searchIssues,
  type JiraChangelogEntry,
  type JiraIssue,
  type JiraSprint,
  type JiraWorklog,
} from '@workberry/core';
import { assigneeHistory, issues, sprints, syncRuns, teamMembers, teams, users, worklogs, type Db } from '@workberry/db';
import { and, arrayOverlaps, desc, eq, gte, inArray, lte, ne, notInArray, or, sql } from 'drizzle-orm';
import type { AppContext } from '../context';
import { HttpError } from './errors';
import { RECENT_DAYS, ofProject } from './weeks';
import { learnWorkflowEdges } from './workflow';

export interface SyncIssueFields {
  summary: string;
  status?: { name: string; statusCategory?: { key: string } } | null;
  issuetype?: { name: string; iconUrl?: string; hierarchyLevel?: number; subtask?: boolean } | null;
  assignee?: { accountId: string; displayName: string; avatarUrls?: Record<string, string> } | null;
  priority?: { name: string } | null;
  parent?: { key: string } | null;
  timespent?: number | null;
  timeoriginalestimate?: number | null;
  duedate?: string | null;
  /** When the issue last moved between to do, in progress and done. */
  statuscategorychangedate?: string | null;
  description?: unknown;
  updated?: string;
  [customField: string]: unknown;
}

/** This site's ids for the custom fields the cache mirrors. */
export interface CustomFieldIds {
  sprint: string | undefined;
  storyPoints: string[];
  startDate: string | undefined;
}

interface SprintFieldEntry {
  id: number;
  name?: string;
  state?: string;
}

export interface SyncResult {
  kind: 'full' | 'incremental';
  runId: number;
  issues: number;
  worklogs: number;
  requests: number;
  ms: number;
}

const ISSUE_FIELDS = [
  'summary',
  'status',
  'issuetype',
  'assignee',
  'priority',
  'parent',
  'timespent',
  'timeoriginalestimate',
  'duedate',
  'statuscategorychangedate',
  'description',
  'updated',
] as const;

/** How many upcoming sprints are mirrored, so the next ones can be planned. */
const FUTURE_SPRINTS = 3;

let customFieldCache: CustomFieldIds | undefined;
/** One in-flight run per team. */
const running = new Map<string, Promise<SyncResult>>();

/** Teams whose next run must be a full one: what they mirror has changed. */
const fullWanted = new Set<string>();
/** Worklogs deleted while this process runs. Ids are never reused, so an older list cannot bring them back. */
const deletedWorklogs = new Map<string, number>();

/** Makes the team's next sync, scheduled or by hand, a full one. */
export function wantFullSync(teamId: string): void {
  fullWanted.add(teamId);
}

/** Serialises runs per team: a manual refresh during the 5-minute tick joins the tick instead of racing it. */
export function runSync(ctx: AppContext, kind: 'full' | 'incremental'): Promise<SyncResult> {
  const current = running.get(ctx.teamId);
  if (current) return current;
  const full = fullWanted.delete(ctx.teamId) || kind === 'full';
  const task = (full ? fullSync(ctx) : incrementalSync(ctx)).finally(() => {
    running.delete(ctx.teamId);
  });
  running.set(ctx.teamId, task);
  return task;
}

export function isSyncRunning(teamId: string): boolean {
  return running.has(teamId);
}

export async function customFieldIds(ctx: AppContext): Promise<CustomFieldIds> {
  if (customFieldCache) return customFieldCache;
  const fields = await getFields(ctx.jira);
  customFieldCache = { sprint: findSprintFieldId(fields), storyPoints: findStoryPointFieldIds(fields), startDate: findStartDateFieldId(fields) };
  return customFieldCache;
}

/** Everything the cache mirrors from an issue. */
export function mirroredFields(ids: CustomFieldIds): string[] {
  return [...ISSUE_FIELDS, ...(ids.sprint ? [ids.sprint] : []), ...ids.storyPoints, ...(ids.startDate ? [ids.startDate] : [])];
}

/** Test hook: forget what is remembered in memory between fake sites. */
export function resetSyncCaches(): void {
  customFieldCache = undefined;
  fullWanted.clear();
  deletedWorklogs.clear();
}

type Team = typeof teams.$inferSelect;

async function readTeam(ctx: AppContext): Promise<Team> {
  const [team] = await ctx.db.select().from(teams).where(eq(teams.id, ctx.teamId));
  if (!team) throw new Error(`Team ${ctx.teamId} is missing; run bootstrap first`);
  return team;
}

/** The team's board, else the project's first; null for a project that has none. */
async function resolveBoard(ctx: AppContext, team: Team): Promise<number | null> {
  if (team.boardId) return team.boardId;
  if (!team.projectKey) throw new HttpError(400, 'The team has no Jira project or board yet; set one in Settings');
  const [board] = await getBoards(ctx.jira, team.projectKey);
  if (!board) return null;
  await ctx.db.update(teams).set({ boardId: board.id }).where(eq(teams.id, ctx.teamId));
  ctx.log.info({ boardId: board.id, name: board.name }, 'using board');
  return board.id;
}

/** What a run mirrors for the team, as its board stands now. */
interface Scope {
  team: Team;
  core: string[];
  /** Sprints whose people are the team's; empty for a team shown week by week. */
  current: number[];
  /** Those and the next few: the sprints whose tickets are mirrored. */
  mirrored: number[];
}

/** Reads the board's sprints. A board that has none, or gets its first, changes how the team is shown. */
async function readScope(ctx: AppContext): Promise<Scope> {
  const found = await readTeam(ctx);
  const boardId = await resolveBoard(ctx, found);
  const list = boardId === null ? [] : await syncSprints(ctx, boardId);
  const team = { ...found, boardId, usesSprints: list.length > 0 };
  if (team.usesSprints !== found.usesSprints) {
    await ctx.db.update(teams).set({ usesSprints: team.usesSprints }).where(eq(teams.id, team.id));
    ctx.log.info({ usesSprints: team.usesSprints }, 'board checked for sprints');
  }
  return { team, core: await coreTeamIds(ctx), current: scopeSprintIds(list), mirrored: mirroredSprintIds(list) };
}

async function syncSprints(ctx: AppContext, boardId: number): Promise<JiraSprint[]> {
  const list = await getBoardSprints(ctx.jira, boardId);
  if (list.length) {
    await ctx.db
      .insert(sprints)
      .values(
        list.map((s) => ({
          id: s.id,
          boardId: s.originBoardId ?? boardId,
          name: s.name,
          state: s.state,
          goal: s.goal ?? null,
          startAt: s.startDate ? parseAtlassianInstant(s.startDate) : null,
          endAt: s.endDate ? parseAtlassianInstant(s.endDate) : null,
          completeAt: s.completeDate ? parseAtlassianInstant(s.completeDate) : null,
          syncedAt: ctx.now(),
        })),
      )
      .onConflictDoUpdate({
        target: sprints.id,
        set: {
          name: sql`excluded.name`,
          state: sql`excluded.state`,
          goal: sql`excluded.goal`,
          startAt: sql`excluded.start_at`,
          endAt: sql`excluded.end_at`,
          completeAt: sql`excluded.complete_at`,
          syncedAt: sql`excluded.synced_at`,
        },
      });
  }
  return list;
}

/** Active sprints plus the most recently completed one, so the grid works between sprints. */
export function scopeSprintIds(list: readonly JiraSprint[]): number[] {
  const active = list.filter((s) => s.state === 'active').map((s) => s.id);
  const lastClosed = [...list]
    .filter((s) => s.state === 'closed' && s.completeDate)
    .sort((a, b) => Date.parse(b.completeDate!) - Date.parse(a.completeDate!))[0];
  return lastClosed ? [...active, lastClosed.id] : active;
}

/** The sprints whose tickets are mirrored: the scope above plus the next few, in board order. */
export function mirroredSprintIds(list: readonly JiraSprint[]): number[] {
  const future = list
    .filter((s) => s.state === 'future')
    .map((s) => s.id)
    .slice(0, FUTURE_SPRINTS);
  return [...scopeSprintIds(list), ...future];
}

async function coreTeamIds(ctx: AppContext): Promise<string[]> {
  const rows = await ctx.db
    .select({ id: teamMembers.userId })
    .from(teamMembers)
    .where(and(eq(teamMembers.teamId, ctx.teamId), eq(teamMembers.inCore, true)));
  return rows.map((row) => row.id);
}

/** Jira's ids for its status categories; the names change with the language of the site. */
const IN_PROGRESS = 4;
const DONE = 3;

/**
 * Tickets to mirror: the sprints', or without sprints what is in progress or changed lately; the
 * user's own; and whatever the core team still has open.
 */
function scopeJql({ team, core, mirrored }: Scope): string {
  const clauses = ['assignee = currentUser()'];
  // In quotes, because a key like OR or IN means something else in a search.
  const project = `project = "${team.projectKey}"`;
  if (mirrored.length) clauses.unshift(`sprint in (${mirrored.join(', ')})`);
  if (team.projectKey && !team.usesSprints) clauses.push(`(${project} AND (statusCategory = ${IN_PROGRESS} OR updated >= -${RECENT_DAYS}d))`);
  if (team.projectKey && core.length) clauses.push(`(${project} AND statusCategory != ${DONE} AND assignee in (${core.map((id) => `"${id}"`).join(', ')}))`);
  return clauses.length > 1 ? `(${clauses.join(' OR ')})` : clauses[0]!;
}

/**
 * Epics and initiatives are rarely in a sprint themselves, so the parents of mirrored issues are
 * pulled by key, level by level. `refresh` re-reads parents the cache already has.
 */
async function syncAncestors(ctx: AppContext, list: ReadonlyArray<JiraIssue<SyncIssueFields>>, ids: CustomFieldIds, refresh: boolean): Promise<void> {
  const seen = new Set(list.map((issue) => issue.key));
  let level = list;
  for (let depth = 0; depth < 4; depth++) {
    let wanted = [...new Set(level.flatMap((issue) => (issue.fields.parent ? [issue.fields.parent.key] : [])))].filter((key) => !seen.has(key));
    if (!refresh && wanted.length) {
      const known = await ctx.db.select({ key: issues.key }).from(issues).where(inArray(issues.key, wanted));
      const have = new Set(known.map((row) => row.key));
      wanted = wanted.filter((key) => !have.has(key));
    }
    if (wanted.length === 0) return;
    for (const key of wanted) seen.add(key);
    const pulled: JiraIssue<SyncIssueFields>[] = [];
    for (let i = 0; i < wanted.length; i += 100) {
      try {
        pulled.push(
          ...(await collect(searchIssues<SyncIssueFields>(ctx.jira, { jql: `key in (${wanted.slice(i, i + 100).join(', ')})`, fields: mirroredFields(ids) }))),
        );
      } catch (error) {
        // Jira refuses the whole list when one key cannot be seen; the tree then starts lower down.
        ctx.log.warn({ err: error, count: wanted.length }, 'could not read parent issues');
      }
    }
    await upsertIssues(ctx, pulled, ids);
    level = pulled;
  }
}

/**
 * Pulls specific issues by id if they are in scope (used by webhooks and the incremental sync for
 * worklogs on issues the cache has never seen). Returns the issues that came back.
 */
export async function refreshIssuesByIds(ctx: AppContext, ids: readonly string[]): Promise<JiraIssue<SyncIssueFields>[]> {
  if (ids.length === 0) return [];
  const scope = await readScope(ctx);
  const fieldIds = await customFieldIds(ctx);
  const readAt = ctx.now();
  const pulled = await collect(
    searchIssues<SyncIssueFields>(ctx.jira, {
      jql: `id in (${ids.join(', ')}) AND ${scopeJql(scope)}`,
      fields: mirroredFields(fieldIds),
    }),
  );
  await upsertIssues(ctx, pulled, fieldIds, readAt);
  await syncAncestors(ctx, pulled, fieldIds, false);
  await syncMissingHours(ctx, pulled);
  return pulled;
}

/** Reads one ticket someone named, in scope or not, and keeps it. Null when there is none they can see. */
export async function mirrorIssue(ctx: AppContext, key: string): Promise<string | null> {
  const fieldIds = await customFieldIds(ctx);
  const readAt = ctx.now();
  let pulled: JiraIssue<SyncIssueFields>[];
  try {
    pulled = await collect(searchIssues<SyncIssueFields>(ctx.jira, { jql: `key in (${key.toUpperCase()})`, fields: mirroredFields(fieldIds) }));
  } catch (error) {
    // How Jira answers a search for a key it does not know.
    if (error instanceof AtlassianHttpError && error.status === 400) return null;
    throw error;
  }
  await upsertIssues(ctx, pulled, fieldIds, readAt);
  await syncMissingHours(ctx, pulled);
  // A ticket that was moved answers under its new key.
  return pulled[0]?.key ?? null;
}

/** Deletes an issue and its worklogs from the cache: it is gone from Jira. */
export async function forgetIssue(ctx: AppContext, issueId: string): Promise<void> {
  await ctx.db.delete(worklogs).where(eq(worklogs.issueId, issueId));
  await ctx.db.delete(assigneeHistory).where(eq(assigneeHistory.issueId, issueId));
  await ctx.db.delete(issues).where(eq(issues.id, issueId));
}

/**
 * A search only returns what is in scope now, so a ticket that was deleted, or left the sprint, just
 * stops coming back. Asks Jira about each cached one that should have been in `found`.
 */
async function reconcileMissing(ctx: AppContext, found: ReadonlyArray<JiraIssue<SyncIssueFields>>, { team, core, mirrored }: Scope, ids: CustomFieldIds): Promise<void> {
  if (found.length === 0) return; // more likely a credential that sees nothing than an empty project
  // A day short of what was asked for, so a ticket that has just become too old is not looked up.
  const recent = new Date(ctx.now().getTime() - (RECENT_DAYS - 1) * 86_400_000);
  const missing = await ctx.db
    .select({ id: issues.id, key: issues.key })
    .from(issues)
    .where(
      and(
        notInArray(issues.id, found.map((issue) => issue.id)),
        or(
          mirrored.length ? arrayOverlaps(issues.sprintIds, mirrored) : undefined,
          team.projectKey && !team.usesSprints ? and(ofProject(team), or(eq(issues.statusCategory, 'indeterminate'), gte(issues.jiraUpdatedAt, recent))) : undefined,
          eq(issues.assigneeAccountId, ctx.currentUserId),
          team.projectKey && core.length
            ? and(ofProject(team), ne(issues.statusCategory, 'done'), inArray(issues.assigneeAccountId, core))
            : undefined,
        ),
      ),
    );
  if (missing.length === 0) return;
  const readAt = ctx.now();
  const moved: JiraIssue<SyncIssueFields>[] = [];
  let gone = 0;
  await Promise.all(
    missing.map(async (row) => {
      try {
        moved.push(await getIssue<SyncIssueFields>(ctx.jira, row.id, { fields: mirroredFields(ids) }));
      } catch (error) {
        if (!(error instanceof AtlassianHttpError && error.status === 404)) {
          ctx.log.warn({ err: error, key: row.key }, 'could not check a ticket that left the search');
          return;
        }
        await forgetIssue(ctx, row.id);
        gone += 1;
      }
    }),
  );
  await upsertIssues(ctx, moved, ids, readAt);
  await syncMissingHours(ctx, moved);
  ctx.log.info({ moved: moved.length, gone }, 'tickets no longer in scope checked');
}

/**
 * Mirrors the assignee history of the project's bugs (last 365 days of updates) so the reports can answer
 * "every bug this person has or had". Runs after the full sync; counts are informational.
 */
export async function syncBugHistory(ctx: AppContext): Promise<{ bugs: number; intervals: number }> {
  const [team] = await ctx.db.select().from(teams).where(eq(teams.id, ctx.teamId));
  if (!team?.projectKey) return { bugs: 0, intervals: 0 };
  const fieldIds = await customFieldIds(ctx);
  const readAt = ctx.now();
  let bugs: Array<JiraIssue<SyncIssueFields & { created?: string }>>;
  try {
    bugs = await collect(
      searchIssues<SyncIssueFields & { created?: string }>(ctx.jira, {
        jql: `project = "${team.projectKey}" AND issuetype = Bug AND updated >= -365d ORDER BY updated DESC`,
        fields: [...mirroredFields(fieldIds), 'created'],
        expand: 'changelog',
      }),
    );
  } catch (error) {
    // Not every site has a type called Bug, and then Jira refuses the question.
    if (error instanceof AtlassianHttpError && error.status === 400) return { bugs: 0, intervals: 0 };
    throw error;
  }
  await upsertIssues(ctx, bugs, fieldIds, readAt);
  let intervalCount = 0;
  for (const bug of bugs) {
    const truncated = bug.changelog && bug.changelog.total > bug.changelog.histories.length;
    const full = truncated ? await getIssueChangelog(ctx.jira, bug.key) : undefined;
    const intervals = assigneeIntervals(bug, full);
    await ctx.db.delete(assigneeHistory).where(eq(assigneeHistory.issueId, bug.id));
    if (intervals.length) {
      await ctx.db.insert(assigneeHistory).values(intervals.map((i) => ({ ...i, issueId: bug.id })));
    }
    await ctx.db.update(issues).set({ historySyncedAt: ctx.now() }).where(eq(issues.id, bug.id));
    intervalCount += intervals.length;
  }
  return { bugs: bugs.length, intervals: intervalCount };
}

/** Jira's sprint field lists every sprint the issue has been in, in no reliable order. */
function sprintIdsOf(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  return (value as SprintFieldEntry[]).map((e) => e.id).filter((id): id is number => typeof id === 'number');
}

/** The sprint the issue currently sits in: an active one if present, else the newest (highest id). */
function pickSprint(value: unknown): number | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const entries = value as SprintFieldEntry[];
  const active = entries.find((e) => e.state === 'active' && typeof e.id === 'number');
  if (active) return active.id as number;
  const ids = sprintIdsOf(value);
  return ids.length ? Math.max(...ids) : null;
}

/** The first of the site's story point fields that is filled. */
function storyPointsOf(fields: SyncIssueFields, ids: CustomFieldIds): number | null {
  for (const id of ids.storyPoints) {
    const value = fields[id];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
  }
  return null;
}

function doneAtOf(fields: SyncIssueFields): Date | null {
  if (fields.status?.statusCategory?.key !== 'done') return null;
  const at = fields.statuscategorychangedate ?? fields.updated;
  return at ? parseAtlassianInstant(at) : null;
}

async function upsertUsers(
  db: Db,
  people: ReadonlyArray<{ accountId: string; displayName: string; avatarUrls?: Record<string, string> }>,
): Promise<void> {
  const unique = new Map(people.map((p) => [p.accountId, p]));
  if (unique.size === 0) return;
  await db
    .insert(users)
    .values(
      [...unique.values()].map((p) => ({
        id: p.accountId,
        displayName: p.displayName,
        avatarUrl: p.avatarUrls?.['48x48'] ?? null,
      })),
    )
    .onConflictDoUpdate({
      target: users.id,
      set: {
        displayName: sql`excluded.display_name`,
        avatarUrl: sql`coalesce(excluded.avatar_url, ${users.avatarUrl})`,
      },
    });
}

/** `readAt` is when Jira was asked; a row changed here since then is newer than `list` and stays. */
export async function upsertIssues(
  ctx: AppContext,
  list: ReadonlyArray<JiraIssue<SyncIssueFields>>,
  ids: CustomFieldIds,
  readAt?: Date,
): Promise<void> {
  if (list.length === 0) return;
  await upsertUsers(
    ctx.db,
    list.flatMap((i) => (i.fields.assignee ? [i.fields.assignee] : [])),
  );
  const now = ctx.now();
  for (let i = 0; i < list.length; i += 200) {
    const chunk = list.slice(i, i + 200);
    await ctx.db
      .insert(issues)
      .values(
        chunk.map((issue) => ({
          id: issue.id,
          key: issue.key,
          summary: issue.fields.summary ?? '',
          type: issue.fields.issuetype?.name ?? null,
          typeIconUrl: issue.fields.issuetype?.iconUrl ?? null,
          status: issue.fields.status?.name ?? null,
          statusCategory: issue.fields.status?.statusCategory?.key ?? null,
          assigneeAccountId: issue.fields.assignee?.accountId ?? null,
          assigneeDisplayName: issue.fields.assignee?.displayName ?? null,
          priority: issue.fields.priority?.name ?? null,
          sprintId: ids.sprint ? pickSprint(issue.fields[ids.sprint]) : null,
          sprintIds: ids.sprint ? sprintIdsOf(issue.fields[ids.sprint]) : [],
          parentKey: issue.fields.parent?.key ?? null,
          hierarchyLevel: issue.fields.issuetype?.hierarchyLevel ?? (issue.fields.issuetype?.subtask ? -1 : 0),
          storyPoints: storyPointsOf(issue.fields, ids),
          originalEstimateSeconds: issue.fields.timeoriginalestimate ?? null,
          startDate: ids.startDate ? ((issue.fields[ids.startDate] as string | null | undefined) ?? null) : null,
          dueDate: issue.fields.duedate ?? null,
          doneAt: doneAtOf(issue.fields),
          timeSpentSeconds: issue.fields.timespent ?? null,
          description: issue.fields.description ?? null,
          jiraUpdatedAt: issue.fields.updated ? parseAtlassianInstant(issue.fields.updated) : null,
          syncedAt: now,
        })),
      )
      .onConflictDoUpdate({
        target: issues.id,
        ...(readAt ? { setWhere: lte(issues.syncedAt, readAt) } : {}),
        set: {
          key: sql`excluded.key`,
          summary: sql`excluded.summary`,
          type: sql`excluded.type`,
          typeIconUrl: sql`excluded.type_icon_url`,
          status: sql`excluded.status`,
          statusCategory: sql`excluded.status_category`,
          assigneeAccountId: sql`excluded.assignee_account_id`,
          assigneeDisplayName: sql`excluded.assignee_display_name`,
          priority: sql`excluded.priority`,
          sprintId: sql`excluded.sprint_id`,
          sprintIds: sql`excluded.sprint_ids`,
          parentKey: sql`excluded.parent_key`,
          hierarchyLevel: sql`excluded.hierarchy_level`,
          storyPoints: sql`excluded.story_points`,
          originalEstimateSeconds: sql`excluded.original_estimate_seconds`,
          startDate: sql`excluded.start_date`,
          dueDate: sql`excluded.due_date`,
          doneAt: sql`excluded.done_at`,
          timeSpentSeconds: sql`excluded.time_spent_seconds`,
          description: sql`excluded.description`,
          jiraUpdatedAt: sql`excluded.jira_updated_at`,
          syncedAt: sql`excluded.synced_at`,
        },
      });
  }
}

export function worklogRow(w: JiraWorklog, issueKey: string, now: Date) {
  const offset = /([+-]\d{4})$/.exec(w.started)?.[1] ?? null;
  return {
    id: w.id,
    issueId: w.issueId,
    issueKey,
    authorAccountId: w.author.accountId,
    authorDisplayName: w.author.displayName,
    startedAt: parseAtlassianInstant(w.started),
    startedOffset: offset,
    timeSpentSeconds: w.timeSpentSeconds,
    comment: w.comment ?? null,
    commentText: w.comment ? adfToText(w.comment) || null : null,
    jiraCreatedAt: w.created ? parseAtlassianInstant(w.created) : null,
    jiraUpdatedAt: w.updated ? parseAtlassianInstant(w.updated) : null,
    syncedAt: now,
  };
}

/** `readAt` as in `upsertIssues`; worklogs deleted here in the meantime stay deleted. */
export async function upsertWorklogs(
  ctx: AppContext,
  entries: ReadonlyArray<{ worklog: JiraWorklog; issueKey: string }>,
  readAt?: Date,
): Promise<void> {
  const list = entries.filter((entry) => !deletedWorklogs.has(entry.worklog.id));
  if (list.length === 0) return;
  await upsertUsers(
    ctx.db,
    list.map((entry) => entry.worklog.author),
  );
  const now = ctx.now();
  for (let i = 0; i < list.length; i += 500) {
    const chunk = list.slice(i, i + 500);
    await ctx.db
      .insert(worklogs)
      .values(chunk.map((entry) => worklogRow(entry.worklog, entry.issueKey, now)))
      .onConflictDoUpdate({
        target: worklogs.id,
        ...(readAt ? { setWhere: lte(worklogs.syncedAt, readAt) } : {}),
        set: {
          issueId: sql`excluded.issue_id`,
          issueKey: sql`excluded.issue_key`,
          authorAccountId: sql`excluded.author_account_id`,
          authorDisplayName: sql`excluded.author_display_name`,
          startedAt: sql`excluded.started_at`,
          startedOffset: sql`excluded.started_offset`,
          timeSpentSeconds: sql`excluded.time_spent_seconds`,
          comment: sql`excluded.comment`,
          commentText: sql`excluded.comment_text`,
          jiraCreatedAt: sql`excluded.jira_created_at`,
          jiraUpdatedAt: sql`excluded.jira_updated_at`,
          syncedAt: sql`excluded.synced_at`,
        },
      });
  }
}

/** Removes worklogs that are gone from Jira. Returns how many were cached. */
export async function dropWorklogs(ctx: AppContext, ids: readonly string[]): Promise<number> {
  if (ids.length === 0) return 0;
  const now = ctx.now().getTime();
  for (const [id, at] of deletedWorklogs) if (now - at > 3600_000) deletedWorklogs.delete(id);
  for (const id of ids) deletedWorklogs.set(id, now);
  const rows = await ctx.db.delete(worklogs).where(inArray(worklogs.id, [...ids])).returning({ id: worklogs.id });
  return rows.length;
}

interface IssueHours {
  issue: { id: string; key: string };
  list: JiraWorklog[];
  readAt: Date;
}

async function readHours(ctx: AppContext, issue: { id: string; key: string }): Promise<IssueHours> {
  const readAt = ctx.now();
  return { issue, list: await getIssueWorklogs(ctx.jira, issue.key), readAt };
}

/** Makes the cached hours of an issue equal Jira's list, except for what was logged here since. */
async function replaceHours(ctx: AppContext, { issue, list, readAt }: IssueHours): Promise<void> {
  await upsertWorklogs(
    ctx,
    list.map((worklog) => ({ worklog, issueKey: issue.key })),
    readAt,
  );
  const keep = list.map((w) => w.id);
  await ctx.db
    .delete(worklogs)
    .where(and(eq(worklogs.issueId, issue.id), lte(worklogs.syncedAt, readAt), keep.length ? notInArray(worklogs.id, keep) : undefined));
}

/** Cached seconds per issue, for the issues that have any. */
async function cachedSeconds(ctx: AppContext, ids: readonly string[]): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map();
  const rows = await ctx.db
    .select({ id: worklogs.issueId, seconds: sql<number>`sum(${worklogs.timeSpentSeconds})::int` })
    .from(worklogs)
    .where(inArray(worklogs.issueId, [...ids]))
    .groupBy(worklogs.issueId);
  return new Map(rows.map((row) => [row.id, Number(row.seconds)]));
}

/**
 * Reads the hours of issues whose cached ones do not add up to Jira's own total. That is how a ticket
 * that has just moved into the sprint brings along what was logged on it before.
 */
async function syncMissingHours(ctx: AppContext, list: ReadonlyArray<JiraIssue<SyncIssueFields>>): Promise<void> {
  const cached = await cachedSeconds(ctx, list.map((issue) => issue.id));
  const off = list.filter((issue) => (issue.fields.timespent ?? 0) !== (cached.get(issue.id) ?? 0));
  for (const hours of await Promise.all(off.map((issue) => readHours(ctx, issue)))) await replaceHours(ctx, hours);
}

/**
 * Everyone who is assigned to, or has logged on, a ticket of the current sprints becomes a team
 * member; without sprints, one that is in progress or changed lately.
 */
async function ensureMembers(ctx: AppContext, { team, current }: Scope): Promise<void> {
  const recent = new Date(ctx.now().getTime() - RECENT_DAYS * 86_400_000);
  const active = team.usesSprints
    ? arrayOverlaps(issues.sprintIds, current)
    : and(ofProject(team), or(eq(issues.statusCategory, 'indeterminate'), gte(issues.jiraUpdatedAt, recent)));
  if (team.usesSprints && current.length === 0) return;
  const assignees = await ctx.db
    .selectDistinct({ id: issues.assigneeAccountId })
    .from(issues)
    .where(active);
  const authors = await ctx.db
    .selectDistinct({ id: worklogs.authorAccountId })
    .from(worklogs)
    .innerJoin(issues, eq(issues.id, worklogs.issueId))
    .where(team.usesSprints ? active : and(active, gte(worklogs.startedAt, recent)));
  const ids = new Set<string>();
  for (const row of [...assignees, ...authors]) if (row.id) ids.add(row.id);
  if (ids.size === 0) return;
  await ctx.db
    .insert(teamMembers)
    .values([...ids].map((userId) => ({ teamId: ctx.teamId, userId, role: 'developer' })))
    .onConflictDoNothing();
}

async function startRun(ctx: AppContext, kind: 'full' | 'incremental'): Promise<number> {
  const [row] = await ctx.db
    .insert(syncRuns)
    .values({ teamId: ctx.teamId, kind, startedAt: ctx.now(), status: 'running' })
    .returning({ id: syncRuns.id });
  return row!.id;
}

async function finishRun(
  ctx: AppContext,
  runId: number,
  patch: Partial<typeof syncRuns.$inferInsert>,
): Promise<void> {
  await ctx.db
    .update(syncRuns)
    .set({ ...patch, finishedAt: ctx.now() })
    .where(eq(syncRuns.id, runId));
}

export async function fullSync(ctx: AppContext): Promise<SyncResult> {
  const startedMs = ctx.now().getTime();
  const requestsBefore = ctx.jira.stats.requests;
  const runId = await startRun(ctx, 'full');
  try {
    const scope = await readScope(ctx);
    const fieldIds = await customFieldIds(ctx);

    const readAt = ctx.now();
    const found = await collect(
      searchIssues<SyncIssueFields>(ctx.jira, {
        jql: `${scopeJql(scope)} ORDER BY updated DESC`,
        fields: mirroredFields(fieldIds),
      }),
    );
    await upsertIssues(ctx, found, fieldIds, readAt);
    await syncAncestors(ctx, found, fieldIds, true);
    await reconcileMissing(ctx, found, scope, fieldIds);

    // Jira keeps the total itself, so nothing spent means there is no list to fetch. The search can
    // be a little behind, though: hours logged here a moment ago are reason enough to look.
    const cached = await cachedSeconds(ctx, found.map((issue) => issue.id));
    const perIssue = await Promise.all(found.filter((issue) => issue.fields.timespent || cached.has(issue.id)).map((issue) => readHours(ctx, issue)));
    let worklogCount = 0;
    for (const hours of perIssue) {
      worklogCount += hours.list.length;
      await replaceHours(ctx, hours);
    }
    await ensureMembers(ctx, scope);
    const history = await syncBugHistory(ctx);
    ctx.log.info(history, 'bug assignee history synced');
    const learned = await learnWorkflowEdges(ctx);
    if (learned) ctx.log.info({ learned }, 'workflow edges learned');

    const requests = ctx.jira.stats.requests - requestsBefore;
    // Overlap by a minute so the first incremental run cannot miss a write made during the full sync.
    await finishRun(ctx, runId, {
      status: 'ok',
      issues: found.length,
      worklogs: worklogCount,
      requests,
      watermarkMs: startedMs - 60_000,
    });
    const result = { kind: 'full' as const, runId, issues: found.length, worklogs: worklogCount, requests, ms: ctx.now().getTime() - startedMs };
    ctx.log.info(result, 'full sync done');
    return result;
  } catch (error) {
    await finishRun(ctx, runId, { status: 'failed', error: (error as Error).message });
    throw error;
  }
}

export async function lastSuccessfulRun(db: Db, teamId: string) {
  const [row] = await db
    .select()
    .from(syncRuns)
    .where(and(eq(syncRuns.teamId, teamId), eq(syncRuns.status, 'ok')))
    .orderBy(desc(syncRuns.id))
    .limit(1);
  return row;
}

export async function incrementalSync(ctx: AppContext): Promise<SyncResult> {
  const last = await lastSuccessfulRun(ctx.db, ctx.teamId);
  if (!last) return fullSync(ctx);
  const since = last.watermarkMs ?? last.startedAt.getTime() - 60_000;

  const startedMs = ctx.now().getTime();
  const requestsBefore = ctx.jira.stats.requests;
  const runId = await startRun(ctx, 'incremental');
  try {
    const scope = await readScope(ctx);
    const inScope = scopeJql(scope);
    const fieldIds = await customFieldIds(ctx);

    // 1. Worklogs created or edited anywhere on the site since the watermark.
    const changedReadAt = ctx.now();
    const updated = await getWorklogIdsUpdatedSince(ctx.jira, since);
    const changed = updated.ids.length ? await getWorklogsByIds(ctx.jira, updated.ids) : [];
    const changedIssueIds = [...new Set(changed.map((w) => w.issueId))];
    const known = new Map<string, string>();
    if (changedIssueIds.length) {
      const rows = await ctx.db
        .select({ id: issues.id, key: issues.key })
        .from(issues)
        .where(inArray(issues.id, changedIssueIds));
      for (const row of rows) known.set(row.id, row.key);
    }
    // Worklogs on issues we have never seen: pull the issue if it is in scope, else ignore.
    const unknown = changedIssueIds.filter((id) => !known.has(id));
    let issueCount = 0;
    let pulled: JiraIssue<SyncIssueFields>[] = [];
    if (unknown.length) {
      const pulledAt = ctx.now();
      pulled = await collect(
        searchIssues<SyncIssueFields>(ctx.jira, {
          jql: `id in (${unknown.join(', ')}) AND ${inScope}`,
          fields: mirroredFields(fieldIds),
        }),
      );
      await upsertIssues(ctx, pulled, fieldIds, pulledAt);
      await syncAncestors(ctx, pulled, fieldIds, false);
      for (const issue of pulled) known.set(issue.id, issue.key);
      issueCount += pulled.length;
    }
    const relevant = changed.filter((w) => known.has(w.issueId));
    await upsertWorklogs(
      ctx,
      relevant.map((worklog) => ({ worklog, issueKey: known.get(worklog.issueId)! })),
      changedReadAt,
    );

    // 2. Worklogs deleted since the watermark.
    const deleted = await getWorklogIdsDeletedSince(ctx.jira, since);
    await dropWorklogs(ctx, deleted.ids.map(String));

    // 3. Issue field changes (status, assignee, sprint) since the watermark, with a two-minute pad.
    const minutes = Math.max(1, Math.ceil((startedMs - since) / 60_000) + 2);
    const touchedAt = ctx.now();
    const touched = await collect(
      searchIssues<SyncIssueFields>(ctx.jira, {
        jql: `updated >= -${minutes}m AND ${inScope} ORDER BY updated DESC`,
        fields: mirroredFields(fieldIds),
      }),
    );
    await upsertIssues(ctx, touched, fieldIds, touchedAt);
    await syncAncestors(ctx, touched, fieldIds, false);
    await syncMissingHours(ctx, [...new Map([...pulled, ...touched].map((issue) => [issue.id, issue])).values()]);
    issueCount += touched.length;
    if (touched.length) await ensureMembers(ctx, scope);

    const requests = ctx.jira.stats.requests - requestsBefore;
    await finishRun(ctx, runId, {
      status: 'ok',
      issues: issueCount,
      worklogs: relevant.length,
      requests,
      watermarkMs: Math.min(updated.until, deleted.until),
    });
    const result = { kind: 'incremental' as const, runId, issues: issueCount, worklogs: relevant.length, requests, ms: ctx.now().getTime() - startedMs };
    ctx.log.info(result, 'incremental sync done');
    return result;
  } catch (error) {
    await finishRun(ctx, runId, { status: 'failed', error: (error as Error).message });
    throw error;
  }
}

export async function syncStatus(ctx: AppContext) {
  const runs = await ctx.db
    .select()
    .from(syncRuns)
    .where(eq(syncRuns.teamId, ctx.teamId))
    .orderBy(desc(syncRuns.id))
    .limit(10);
  const last = runs.find((run) => run.status === 'ok');
  return {
    running: isSyncRunning(ctx.teamId),
    lastOkAt: last?.finishedAt?.toISOString() ?? null,
    runs: runs.map((run) => ({
      id: run.id,
      kind: run.kind,
      status: run.status,
      startedAt: run.startedAt.toISOString(),
      finishedAt: run.finishedAt?.toISOString() ?? null,
      issues: run.issues,
      worklogs: run.worklogs,
      requests: run.requests,
      error: run.error,
    })),
  };
}
