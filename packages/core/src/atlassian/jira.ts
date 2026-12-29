import { AtlassianHttpError, type AtlassianHttp } from './http';

export interface JiraUser {
  accountId: string;
  displayName: string;
  emailAddress?: string;
  timeZone?: string;
  active?: boolean;
  avatarUrls?: Record<string, string>;
}

export interface JiraBoard {
  id: number;
  name: string;
  type: string;
  location?: { projectKey?: string; projectId?: number; name?: string };
}

export interface JiraSprint {
  id: number;
  name: string;
  state: 'future' | 'active' | 'closed';
  startDate?: string;
  endDate?: string;
  completeDate?: string;
  originBoardId?: number;
  goal?: string;
}

export interface JiraChangelogItem {
  field: string;
  fieldId?: string;
  from?: string | null;
  fromString?: string | null;
  to?: string | null;
  toString?: string | null;
}

export interface JiraChangelogEntry {
  id: string;
  author?: { accountId: string; displayName: string };
  created: string;
  items: JiraChangelogItem[];
}

export interface JiraIssue<F = Record<string, unknown>> {
  id: string;
  key: string;
  fields: F;
  /** Present when the search was expanded with `changelog`; capped by Jira at 100 entries. */
  changelog?: { startAt: number; maxResults: number; total: number; histories: JiraChangelogEntry[] };
  /** Present when the issue was read with `expand: 'transitions'`. */
  transitions?: JiraTransition[];
}

export interface JiraWorklog {
  id: string;
  issueId: string;
  author: { accountId: string; displayName: string; avatarUrls?: Record<string, string> };
  /** Atlassian instant with offset, e.g. `2026-12-23T10:00:00.000+0530`. */
  started: string;
  timeSpentSeconds: number;
  timeSpent?: string;
  created: string;
  updated: string;
  /** ADF document when present. */
  comment?: unknown;
}

export interface JiraField {
  id: string;
  name: string;
  custom: boolean;
  schema?: { type?: string; custom?: string; items?: string };
}

export function getMyself(http: AtlassianHttp): Promise<JiraUser> {
  return http.request<JiraUser>('GET', '/rest/api/3/myself');
}

/** Display names by account id, 50 people per request. People the site no longer knows are left out. */
export async function getUserNames(http: AtlassianHttp, accountIds: string[]): Promise<Map<string, string>> {
  const batches = Array.from({ length: Math.ceil(accountIds.length / 50) }, (_, i) => accountIds.slice(i * 50, i * 50 + 50));
  const found = await Promise.all(
    batches.map((ids) => {
      const query = ids.map((id) => `accountId=${encodeURIComponent(id)}`).join('&');
      return http.request<{ values?: JiraUser[] }>('GET', `/rest/api/3/user/bulk?${query}`, { query: { maxResults: 50 } });
    }),
  );
  return new Map(found.flatMap((page) => page.values ?? []).map((user) => [user.accountId, user.displayName]));
}

export function getSprint(http: AtlassianHttp, sprintId: number): Promise<JiraSprint> {
  return http.request<JiraSprint>('GET', `/rest/agile/1.0/sprint/${sprintId}`);
}

interface AgilePage<T> {
  values: T[];
  startAt: number;
  maxResults: number;
  isLast?: boolean;
  total?: number;
}

async function* agileValues<T>(
  http: AtlassianHttp,
  path: string,
  query: Record<string, string | number | undefined>,
): AsyncGenerator<T> {
  let startAt = 0;
  for (;;) {
    const page = await http.request<AgilePage<T>>('GET', path, {
      query: { ...query, startAt, maxResults: 50 },
    });
    for (const value of page.values) yield value;
    startAt += page.values.length;
    if (page.isLast || page.values.length === 0) return;
    if (page.total !== undefined && startAt >= page.total) return;
  }
}

/** The likeliest to have sprints first. A team-managed board is `simple`, and may have them or not. */
const BOARD_ORDER = ['scrum', 'simple', 'kanban'];

/** Boards of a project, those that can have sprints first, then oldest first. */
export async function getBoards(http: AtlassianHttp, projectKey: string): Promise<JiraBoard[]> {
  const boards = await collect(agileValues<JiraBoard>(http, '/rest/agile/1.0/board', { projectKeyOrId: projectKey }));
  return boards.sort((a, b) => BOARD_ORDER.indexOf(a.type) - BOARD_ORDER.indexOf(b.type));
}

/** The sprints of a board, every one unless told a state, as Jira orders them. None for a board without sprints. */
export async function getBoardSprints(http: AtlassianHttp, boardId: number, state?: JiraSprint['state']): Promise<JiraSprint[]> {
  try {
    return await collect(agileValues<JiraSprint>(http, `/rest/agile/1.0/board/${boardId}/sprint`, state ? { state } : {}));
  } catch (error) {
    // Jira's answer for a Kanban board: "The board does not support sprints".
    if (error instanceof AtlassianHttpError && error.status === 400) return [];
    throw error;
  }
}

export function getFields(http: AtlassianHttp): Promise<JiraField[]> {
  return http.request<JiraField[]>('GET', '/rest/api/3/field');
}

export interface JiraProject {
  id: string;
  key: string;
  name: string;
  projectTypeKey?: string;
  simplified?: boolean;
  avatarUrls?: Record<string, string>;
}

interface ProjectSearchPage {
  values: JiraProject[];
  isLast?: boolean;
  nextPage?: string;
  startAt: number;
  total?: number;
}

/**
 * Software and business projects the credential can browse, for team onboarding. A large site has
 * hundreds, so the list stops at `limit` and the UI asks for a search term to narrow it.
 */
export async function getProjects(http: AtlassianHttp, query?: string, limit = 100): Promise<JiraProject[]> {
  const out: JiraProject[] = [];
  let startAt = 0;
  while (out.length < limit) {
    const page = await http.request<ProjectSearchPage>('GET', '/rest/api/3/project/search', {
      query: { startAt, maxResults: Math.min(50, limit - out.length), orderBy: 'name', typeKey: 'software,business', ...(query ? { query } : {}) },
    });
    out.push(...page.values);
    startAt += page.values.length;
    if (page.isLast || page.values.length === 0) break;
    if (page.total !== undefined && startAt >= page.total) break;
  }
  return out.slice(0, limit);
}

/** The custom field that carries the sprint list (`com.pyxis.greenhopper.jira:gh-sprint`). */
export function findSprintFieldId(fields: readonly JiraField[]): string | undefined {
  return fields.find((field) => field.schema?.custom === 'com.pyxis.greenhopper.jira:gh-sprint')
    ?.id;
}

/**
 * The fields that can hold story points, best first: company-managed projects use `Story Points`,
 * team-managed ones `Story point estimate`. A site often has both, each filled on some tickets.
 */
export function findStoryPointFieldIds(fields: readonly JiraField[]): string[] {
  const named = fields.filter((f) => f.custom && f.schema?.custom?.endsWith(':float') && /^story points$/i.test(f.name));
  const estimate = fields.filter((f) => f.schema?.custom === 'com.pyxis.greenhopper.jira:jsw-story-points');
  return [...named, ...estimate].map((f) => f.id);
}

/** Jira's own `Start date`. Sites collect lookalikes (`Start Date`) from imported projects; skip those. */
export function findStartDateFieldId(fields: readonly JiraField[]): string | undefined {
  return fields.find((f) => f.name === 'Start date' && f.schema?.custom?.endsWith(':datepicker'))?.id;
}

interface SearchPage<F> {
  issues?: JiraIssue<F>[];
  nextPageToken?: string;
  isLast?: boolean;
}

export interface SearchOptions {
  jql: string;
  fields: readonly string[];
  /** Jira caps this near 100 whatever you ask for; the generator pages until `isLast`. */
  pageSize?: number;
  /** e.g. `changelog`; adds `issue.changelog` to every result. */
  expand?: string;
}

/**
 * Streams every issue matching `jql`. `search/jql` is token-paginated and returns no reliable
 * `total`, so the only correct way to get a complete set is to follow `nextPageToken` until
 * `isLast` — a single call silently drops everything past the first page.
 */
export async function* searchIssues<F = Record<string, unknown>>(
  http: AtlassianHttp,
  { jql, fields, pageSize = 100, expand }: SearchOptions,
): AsyncGenerator<JiraIssue<F>> {
  const seenTokens = new Set<string>();
  let nextPageToken: string | undefined;
  for (;;) {
    const page = await http.request<SearchPage<F>>('POST', '/rest/api/3/search/jql', {
      body: {
        jql,
        fields: [...fields],
        maxResults: pageSize,
        ...(expand ? { expand } : {}),
        ...(nextPageToken ? { nextPageToken } : {}),
      },
      readOnly: true,
    });
    for (const issue of page.issues ?? []) yield issue;
    if (page.isLast || !page.nextPageToken) return;
    if (seenTokens.has(page.nextPageToken)) {
      throw new Error('search/jql repeated a nextPageToken; aborting to avoid an infinite loop');
    }
    seenTokens.add(page.nextPageToken);
    nextPageToken = page.nextPageToken;
  }
}

/** One issue read directly, so unlike a search it is never behind; 404 when it is gone or hidden. */
export function getIssue<F = Record<string, unknown>>(
  http: AtlassianHttp,
  issueIdOrKey: string,
  options: { fields: readonly string[]; expand?: string },
): Promise<JiraIssue<F>> {
  return http.request<JiraIssue<F>>('GET', `/rest/api/3/issue/${encodeURIComponent(issueIdOrKey)}`, {
    query: { fields: options.fields.join(','), expand: options.expand },
  });
}

export async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of iterable) out.push(item);
  return out;
}

interface WorklogPage {
  startAt: number;
  maxResults: number;
  total: number;
  worklogs: JiraWorklog[];
}

/** All worklogs of one issue (the issue search's `worklog` field returns only the first 20). */
export async function getIssueWorklogs(
  http: AtlassianHttp,
  issueIdOrKey: string,
  pageSize = 1000,
  /** Only entries that started from the one to the other. */
  between?: { from: Date; to: Date },
): Promise<JiraWorklog[]> {
  const out: JiraWorklog[] = [];
  let startAt = 0;
  for (;;) {
    const page = await http.request<WorklogPage>(
      'GET',
      `/rest/api/3/issue/${encodeURIComponent(issueIdOrKey)}/worklog`,
      { query: { startAt, maxResults: pageSize, ...(between ? { startedAfter: between.from.getTime(), startedBefore: between.to.getTime() } : {}) } },
    );
    out.push(...page.worklogs);
    startAt += page.worklogs.length;
    if (page.worklogs.length === 0 || startAt >= page.total) return out;
  }
}

interface ChangedWorklogsPage {
  values: Array<{ worklogId: number; updatedTime: number }>;
  since: number;
  until: number;
  lastPage: boolean;
  nextPage?: string;
}

async function changedWorklogIds(
  http: AtlassianHttp,
  path: string,
  sinceMs: number,
): Promise<{ ids: number[]; until: number }> {
  const ids: number[] = [];
  let since = sinceMs;
  let until = sinceMs;
  for (;;) {
    const page = await http.request<ChangedWorklogsPage>('GET', path, { query: { since } });
    ids.push(...page.values.map((value) => value.worklogId));
    until = page.until;
    if (page.lastPage || page.values.length === 0) return { ids, until };
    since = page.until;
  }
}

/** Ids of worklogs created or updated since `sinceMs` (epoch ms), site-wide. */
export function getWorklogIdsUpdatedSince(http: AtlassianHttp, sinceMs: number) {
  return changedWorklogIds(http, '/rest/api/3/worklog/updated', sinceMs);
}

/** Ids of worklogs deleted since `sinceMs` (epoch ms), site-wide. */
export function getWorklogIdsDeletedSince(http: AtlassianHttp, sinceMs: number) {
  return changedWorklogIds(http, '/rest/api/3/worklog/deleted', sinceMs);
}

/** Full worklog records for any number of ids (Jira accepts 1000 per call). */
export async function getWorklogsByIds(
  http: AtlassianHttp,
  ids: readonly number[],
): Promise<JiraWorklog[]> {
  const out: JiraWorklog[] = [];
  for (let i = 0; i < ids.length; i += 1000) {
    const chunk = ids.slice(i, i + 1000);
    out.push(
      ...(await http.request<JiraWorklog[]>('POST', '/rest/api/3/worklog/list', {
        body: { ids: chunk },
        readOnly: true,
      })),
    );
  }
  return out;
}

export interface WorklogWrite {
  timeSpentSeconds: number;
  /** Atlassian instant with offset, from `toAtlassianInstant`. */
  started: string;
  /** ADF document; omit for no comment. */
  comment?: unknown;
}

export function createWorklog(
  http: AtlassianHttp,
  issueKey: string,
  body: WorklogWrite,
): Promise<JiraWorklog> {
  return http.request<JiraWorklog>(
    'POST',
    `/rest/api/3/issue/${encodeURIComponent(issueKey)}/worklog`,
    { query: { adjustEstimate: 'auto' }, body },
  );
}

export function updateWorklog(
  http: AtlassianHttp,
  issueKey: string,
  worklogId: string,
  body: Partial<WorklogWrite>,
): Promise<JiraWorklog> {
  return http.request<JiraWorklog>(
    'PUT',
    `/rest/api/3/issue/${encodeURIComponent(issueKey)}/worklog/${encodeURIComponent(worklogId)}`,
    { query: { adjustEstimate: 'auto' }, body },
  );
}

export function deleteWorklog(
  http: AtlassianHttp,
  issueKey: string,
  worklogId: string,
): Promise<void> {
  return http.request<void>(
    'DELETE',
    `/rest/api/3/issue/${encodeURIComponent(issueKey)}/worklog/${encodeURIComponent(worklogId)}`,
    { query: { adjustEstimate: 'auto' } },
  );
}

// ---------------------------------------------------------------------------------------------
// Transitions

export interface JiraTransition {
  id: string;
  name: string;
  to: { id: string; name: string; statusCategory?: { key: string; name?: string } };
  hasScreen?: boolean;
  isGlobal?: boolean;
  isInitial?: boolean;
  isConditional?: boolean;
}

/** The transitions available from the issue's *current* status; ids differ per workflow. */
export async function getTransitions(http: AtlassianHttp, issueKey: string): Promise<JiraTransition[]> {
  const page = await http.request<{ transitions?: JiraTransition[] }>(
    'GET',
    `/rest/api/3/issue/${encodeURIComponent(issueKey)}/transitions`,
  );
  return page.transitions ?? [];
}

/** Performs one transition; Jira answers 204. */
export function transitionIssue(http: AtlassianHttp, issueKey: string, transitionId: string): Promise<void> {
  return http.request<void>('POST', `/rest/api/3/issue/${encodeURIComponent(issueKey)}/transitions`, {
    body: { transition: { id: transitionId } },
  });
}

/** The fields this person may change on this issue, by id. */
export async function getEditableFieldIds(http: AtlassianHttp, issueKey: string): Promise<Set<string>> {
  const meta = await http.request<{ fields?: Record<string, unknown> }>('GET', `/rest/api/3/issue/${encodeURIComponent(issueKey)}/editmeta`);
  return new Set(Object.keys(meta.fields ?? {}));
}

/** Sets issue fields; Jira answers 204. */
export function updateIssueFields(http: AtlassianHttp, issueKey: string, fields: Record<string, unknown>): Promise<void> {
  return http.request<void>('PUT', `/rest/api/3/issue/${encodeURIComponent(issueKey)}`, { body: { fields } });
}

export interface JiraProjectStatus {
  name: string;
  /** The English name of a status Jira itself made, on a site in another language. */
  untranslatedName?: string;
  statusCategory?: { key: string };
}

/** The statuses tickets of a project can have, each once. */
export async function getProjectStatuses(http: AtlassianHttp, projectKey: string): Promise<JiraProjectStatus[]> {
  const types = await http.request<Array<{ statuses: JiraProjectStatus[] }>>('GET', `/rest/api/3/project/${encodeURIComponent(projectKey)}/statuses`);
  return [...new Map(types.flatMap((type) => type.statuses).map((status) => [status.name, status])).values()];
}

// ---------------------------------------------------------------------------------------------
// Comments

export interface JiraComment {
  id: string;
  author?: { accountId: string; displayName: string; avatarUrls?: Record<string, string> };
  updateAuthor?: { accountId: string; displayName: string };
  /** ADF document. */
  body?: unknown;
  created: string;
  updated: string;
  jsdPublic?: boolean;
}

interface CommentPage {
  startAt: number;
  maxResults: number;
  total: number;
  comments: JiraComment[];
}

/** All comments of one issue, oldest first. */
export async function getIssueComments(http: AtlassianHttp, issueKey: string): Promise<JiraComment[]> {
  const out: JiraComment[] = [];
  let startAt = 0;
  for (;;) {
    const page = await http.request<CommentPage>('GET', `/rest/api/3/issue/${encodeURIComponent(issueKey)}/comment`, {
      query: { startAt, maxResults: 100, orderBy: 'created' },
    });
    out.push(...page.comments);
    startAt += page.comments.length;
    if (page.comments.length === 0 || startAt >= page.total) return out;
  }
}

export function addIssueComment(http: AtlassianHttp, issueKey: string, body: unknown): Promise<JiraComment> {
  return http.request<JiraComment>('POST', `/rest/api/3/issue/${encodeURIComponent(issueKey)}/comment`, {
    body: { body },
  });
}

// ---------------------------------------------------------------------------------------------
// Remote links and changelog

export interface JiraRemoteLink {
  id: number;
  globalId?: string;
  application?: { type?: string; name?: string };
  relationship?: string;
  object: { url: string; title: string; summary?: string; icon?: { url16x16?: string; title?: string } };
}

export function getRemoteLinks(http: AtlassianHttp, issueKey: string): Promise<JiraRemoteLink[]> {
  return http.request<JiraRemoteLink[]>('GET', `/rest/api/3/issue/${encodeURIComponent(issueKey)}/remotelink`);
}

interface ChangelogPage {
  values: JiraChangelogEntry[];
  startAt: number;
  maxResults: number;
  total: number;
  isLast?: boolean;
}

/** The complete changelog of one issue, oldest first (the search expand stops at 100 entries). */
export async function getIssueChangelog(http: AtlassianHttp, issueKey: string): Promise<JiraChangelogEntry[]> {
  const out: JiraChangelogEntry[] = [];
  let startAt = 0;
  for (;;) {
    const page = await http.request<ChangelogPage>('GET', `/rest/api/3/issue/${encodeURIComponent(issueKey)}/changelog`, {
      query: { startAt, maxResults: 100 },
    });
    out.push(...page.values);
    startAt += page.values.length;
    if (page.isLast || page.values.length === 0 || startAt >= page.total) return out;
  }
}
