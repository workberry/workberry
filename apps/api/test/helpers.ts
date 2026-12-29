/**
 * Test harness: an in-memory PGlite database with the real migrations and a scripted fake Jira
 * that answers the handful of endpoints the sync and the write paths use.
 */
import {
  AtlassianHttpError,
  parseAtlassianInstant,
  type AtlassianHttp,
  type AtlassianHttpOptions,
  type HttpMethod,
  type JiraWorklog,
  type RequestOptions,
} from '@workberry/core';
import { createPgliteDb } from '@workberry/db';
import { buildApp, type BuildAppOptions } from '../src/app';
import type { Env } from '../src/config/env';
import { contextFor, DEFAULT_TEAM_ID } from '../src/context';
import { resetSyncCaches } from '../src/services/sync';
import { ensureCurrentUser, ensureTeam } from '../src/services/bootstrap';

export const ME = { accountId: 'me-account', displayName: 'Me Dev' };
export const OTHER = { accountId: 'other-account', displayName: 'Other Dev' };
export const THIRD = { accountId: 'third-account', displayName: 'Third Dev' };

/** Sign-in emails the fake accepts, per person (any token but `bad-token` works). */
export const LOGINS: Record<string, typeof ME> = {
  'me@example.test': ME,
  'other@example.test': OTHER,
  'third@example.test': THIRD,
};
export const SPRINT_FIELD = 'customfield_10020';
export const POINTS_FIELD = 'customfield_10026';
export const POINT_ESTIMATE_FIELD = 'customfield_10016';
export const START_DATE_FIELD = 'customfield_10015';
const TYPE_COLORS: Record<string, string> = { Initiative: '#e76624', Epic: '#8d1a89', Story: '#008a17', Bug: '#d92d20', 'Sub-task': '#338ced' };
/** A picture that needs no network. */
const typeIcon = (type: string) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" rx="4" fill="${TYPE_COLORS[type] ?? '#257de0'}"/></svg>`)}`;
const HIERARCHY: Record<string, number> = { Initiative: 2, Epic: 1, 'Sub-task': -1 };

/** Thu 24 Dec 2026, 11:30 IST. */
export const NOW = new Date('2026-12-24T06:00:00.000Z');

type Handler = (match: RegExpExecArray, options: RequestOptions, client: FakeJira) => unknown;

export class FakeJira implements AtlassianHttp {
  readonly siteUrl = 'https://fake.atlassian.net';
  readonly stats = { requests: 0, retries: 0 };
  readonly calls: Array<{ method: HttpMethod; path: string; query?: RequestOptions['query']; body?: unknown }> = [];
  private readonly handlers: Array<{ method: HttpMethod; pattern: RegExp; handle: Handler }>;
  /** Whose credential this client carries: `currentUser()` in JQL, `/myself`, worklog authors. */
  currentUser: typeof ME = ME;

  constructor(handlers: Array<{ method: HttpMethod; pattern: RegExp; handle: Handler }> = []) {
    this.handlers = handlers;
  }

  /** The same site seen through another person's credential: shared data, separate call log. */
  as(user: typeof ME): FakeJira {
    const client = new FakeJira(this.handlers);
    client.currentUser = user;
    return client;
  }

  on(method: HttpMethod, pattern: RegExp, handle: Handler): this {
    this.handlers.push({ method, pattern, handle });
    return this;
  }

  /** Like `on`, but takes precedence over the handlers already registered. */
  override(method: HttpMethod, pattern: RegExp, handle: Handler): this {
    this.handlers.unshift({ method, pattern, handle });
    return this;
  }

  async request<T>(method: HttpMethod, path: string, options: RequestOptions = {}): Promise<T> {
    this.stats.requests += 1;
    this.calls.push({ method, path, query: options.query, body: options.body });
    for (const handler of this.handlers) {
      if (handler.method !== method) continue;
      const match = handler.pattern.exec(path);
      if (match) return (await handler.handle(match, options, this)) as T;
    }
    throw new AtlassianHttpError(404, method, path, JSON.stringify({ errorMessages: [`no fake route for ${method} ${path}`] }));
  }

  callsTo(method: HttpMethod, pathPrefix: string) {
    return this.calls.filter((call) => call.method === method && call.path.startsWith(pathPrefix));
  }
}

export interface FakeIssue {
  id: string;
  key: string;
  summary: string;
  status: string;
  statusCategory: 'new' | 'indeterminate' | 'done';
  type: string;
  assignee: { accountId: string; displayName: string } | null;
  sprints: Array<{ id: number; name: string; state: string }>;
  updated: string;
  created?: string;
  parentKey?: string;
  storyPoints?: number | null;
  /** Points in the team-managed field instead of `Story Points`. */
  pointEstimate?: number;
  estimateSeconds?: number;
  startDate?: string | null;
  dueDate?: string | null;
  /** When it last changed between to do, in progress and done; `updated` when absent. */
  categoryChangedAt?: string;
  /** The description. */
  about?: string;
  /** Fields left off this issue's edit screen. */
  readOnly?: string[];
  /** Assignee changes, oldest first, for the `changelog` expand. */
  assigneeChanges?: Array<{ at: string; from: typeof ME | null; to: typeof ME | null }>;
  /** Status changes, oldest first, for the `changelog` expand. */
  statusChanges?: Array<{ at: string; from: string; to: string; by: typeof ME }>;
}

export interface FakeComment {
  id: string;
  author: typeof ME;
  body: unknown;
  created: string;
  updated: string;
}

export interface FakePage {
  id: string;
  spaceId: string;
  parentId?: string;
  parentType?: 'page' | 'folder' | 'whiteboard';
  position?: number;
  editor?: string;
  title: string;
  storage: string;
  version: number;
}

export interface FakeSite {
  jira: FakeJira;
  issues: FakeIssue[];
  projects: Array<{ id: string; key: string; name: string; projectTypeKey: string }>;
  boards: Array<{ id: number; name: string; type: string; location: { projectKey: string } }>;
  worklogs: Map<string, JiraWorklog[]>;
  comments: Map<string, FakeComment[]>;
  /** Transitions performed through the fake, in order. */
  transitions: Array<{ key: string; transitionId: string; from: string; to: string }>;
  pages: Map<string, FakePage>;
  nextPageId: number;
  /** Worklogs touched since the site was built, for `worklog/updated`. */
  updatedEvents: Array<{ worklogId: number; updatedTime: number }>;
  deletedEvents: Array<{ worklogId: number; updatedTime: number }>;
  recentlyUpdatedIssueIds: Set<string>;
  /** Tickets whose worklogs the search does not know of yet, as in Jira for a while after a save. */
  unindexed: Set<string>;
  nextWorklogId: number;
  addWorklog(issueKey: string, worklog: Omit<JiraWorklog, 'id' | 'issueId' | 'created' | 'updated'>, updatedTime: number): JiraWorklog;
  deleteWorklog(issueKey: string, worklogId: string, updatedTime: number): void;
}

/** A five-status workflow shared by every issue type: To Do → In Progress → Code Integrated → QA Testing → Done. */
export const STATUS_CATEGORY: Record<string, 'new' | 'indeterminate' | 'done'> = {
  'To Do': 'new',
  'In Progress': 'indeterminate',
  'Code Integrated': 'indeterminate',
  'QA Testing': 'indeterminate',
  Done: 'done',
  // The Kanban project's, on a site in German.
  'Zu erledigen': 'new',
  'In Arbeit': 'indeterminate',
  'In Prüfung': 'indeterminate',
  Fertig: 'done',
};

export const WORKFLOW: Record<string, Array<{ id: string; name: string; to: string }>> = {
  'To Do': [{ id: '11', name: 'Start', to: 'In Progress' }],
  'In Progress': [
    { id: '21', name: 'Integrate', to: 'Code Integrated' },
    { id: '22', name: 'Stop', to: 'To Do' },
  ],
  'Code Integrated': [{ id: '31', name: 'Send to QA', to: 'QA Testing' }],
  'QA Testing': [
    { id: '41', name: 'Pass', to: 'Done' },
    { id: '42', name: 'Fail', to: 'In Progress' },
  ],
  Done: [{ id: '51', name: 'Reopen', to: 'To Do' }],
  'Zu erledigen': [{ id: '61', name: 'Los', to: 'In Arbeit' }],
  'In Arbeit': [{ id: '71', name: 'Prüfen', to: 'In Prüfung' }],
  'In Prüfung': [{ id: '81', name: 'Abnehmen', to: 'Fertig' }],
  Fertig: [],
};

export const CONFLUENCE_SPACE = { id: '100', key: 'ENG', name: 'Engineering', type: 'global', status: 'current', _links: { webui: '/spaces/ENG' } };
/** A newer kind of space: listed only when asked for by its type. */
export const COLLABORATION_SPACE = { id: '200', key: 'PLAT', name: 'Platform docs', type: 'collaboration', status: 'current', homepageId: '201', _links: { webui: '/spaces/PLAT' } };
const SPACES = [CONFLUENCE_SPACE, COLLABORATION_SPACE];
const FOLDERS = [
  { id: '300', title: 'Releases', parentId: '201', parentType: 'page', position: 20, _links: { webui: '/spaces/PLAT/folder/300' } },
  { id: '301', title: 'Old releases', parentId: '300', parentType: 'folder', position: 5, _links: { webui: '/spaces/PLAT/folder/301' } },
];

const adfParagraph = (text: string, mention?: typeof ME) => ({
  type: 'doc',
  version: 1,
  content: [
    {
      type: 'paragraph',
      content: [
        { type: 'text', text },
        ...(mention ? [{ type: 'mention', attrs: { id: mention.accountId, text: `@${mention.displayName}` } }] : []),
      ],
    },
  ],
});

export const SPRINTS = [
  { id: 10, name: 'Orbit-10', state: 'closed', startDate: '2026-11-15T18:30:00.000Z', endDate: '2026-11-25T22:00:00.000Z', completeDate: '2026-11-26T04:00:00.000Z', originBoardId: 1 },
  { id: 15, name: 'Orbit-15', state: 'closed', startDate: '2026-12-13T18:30:36.000Z', endDate: '2026-12-23T22:00:00.000Z', completeDate: '2026-12-24T04:00:00.000Z', originBoardId: 1 },
  { id: 16, name: 'Orbit-16', state: 'active', startDate: '2026-12-24T03:30:00.000Z', endDate: '2027-01-06T22:00:00.000Z', originBoardId: 1 },
] as const;

/** The second project's board, for the onboarding tests. */
export const OPS_SPRINTS = [
  { id: 26, name: 'OPS-26', state: 'active', startDate: '2026-12-24T03:30:00.000Z', endDate: '2027-01-06T22:00:00.000Z', originBoardId: 2 },
] as const;

export const PROJECTS = [
  { id: '10000', key: 'APP', name: 'Customer app', projectTypeKey: 'software' },
  { id: '10001', key: 'OPS', name: 'Operations', projectTypeKey: 'software' },
];

const sprintRef = (id: number) => {
  const sprint = [...SPRINTS, ...OPS_SPRINTS].find((s) => s.id === id)!;
  return { id: sprint.id, name: sprint.name, state: sprint.state };
};

function worklog(id: string, issueId: string, author: typeof ME, started: string, seconds: number, comment?: string): JiraWorklog {
  return {
    id,
    issueId,
    author: { accountId: author.accountId, displayName: author.displayName },
    started,
    timeSpentSeconds: seconds,
    created: started,
    updated: started,
    ...(comment ? { comment: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: comment }] }] } } : {}),
  };
}

export function fakeSite(): FakeSite {
  const issues: FakeIssue[] = [
    { id: '1001', key: 'APP-1', summary: 'Retry on 429', status: 'In Progress', statusCategory: 'indeterminate', type: 'Story', assignee: ME, sprints: [sprintRef(15), sprintRef(16)], updated: '2026-12-23T10:00:00.000+0530' },
    { id: '1002', key: 'APP-2', summary: 'Capacity grid', status: 'To Do', statusCategory: 'new', type: 'Story', assignee: ME, sprints: [sprintRef(16)], updated: '2026-12-22T10:00:00.000+0530' },
    {
      id: '1003',
      key: 'APP-3',
      summary: 'Old bug',
      status: 'Done',
      statusCategory: 'done',
      type: 'Bug',
      assignee: OTHER,
      sprints: [sprintRef(15)],
      updated: '2026-12-20T10:00:00.000+0530',
      created: '2026-12-10T10:00:00.000+0530',
      assigneeChanges: [
        { at: '2026-12-10T10:05:00.000+0530', from: null, to: ME },
        { at: '2026-12-12T10:00:00.000+0530', from: ME, to: OTHER },
      ],
    },
    { id: '1004', key: 'APP-4', summary: 'Backlog chore', status: 'Done', statusCategory: 'done', type: 'Task', assignee: ME, sprints: [], updated: '2026-12-01T10:00:00.000+0530' },
    { id: '1005', key: 'APP-5', summary: 'Teammate story', status: 'In Progress', statusCategory: 'indeterminate', type: 'Story', assignee: OTHER, sprints: [sprintRef(16)], updated: '2026-12-24T09:00:00.000+0530' },
    // Project OPS, board 2: a second team that onboards itself.
    { id: '2001', key: 'OPS-1', summary: 'Rotate certificates', status: 'In Progress', statusCategory: 'indeterminate', type: 'Task', assignee: OTHER, sprints: [sprintRef(26)], updated: '2026-12-24T08:00:00.000+0530' },
    { id: '2002', key: 'OPS-2', summary: 'Patch bastion', status: 'To Do', statusCategory: 'new', type: 'Task', assignee: THIRD, sprints: [sprintRef(26)], updated: '2026-12-24T08:30:00.000+0530' },
  ];
  const worklogs = new Map<string, JiraWorklog[]>([
    ['APP-1', [worklog('1', '1001', ME, '2026-12-24T09:00:00.000+0530', 7200, 'morning'), worklog('5', '1001', ME, '2026-12-23T23:30:00.000+0530', 1800)]],
    ['APP-2', []],
    ['APP-3', [worklog('2', '1003', OTHER, '2026-12-15T10:00:00.000+0530', 21600), worklog('3', '1003', ME, '2026-12-16T10:00:00.000+0530', 10800)]],
    ['APP-4', []],
    ['APP-5', [worklog('4', '1005', OTHER, '2026-12-24T10:00:00.000+0530', 14400)]],
    ['OPS-1', [worklog('6', '2001', OTHER, '2026-12-24T09:30:00.000+0530', 7200, 'certs')]],
    ['OPS-2', [worklog('7', '2002', THIRD, '2026-12-24T09:00:00.000+0530', 3600)]],
  ]);

  const comments = new Map<string, FakeComment[]>([
    [
      'APP-1',
      [
        {
          id: '9001',
          author: OTHER,
          body: adfParagraph('Can you look at the retry budget? ', ME),
          created: '2026-12-23T11:00:00.000+0530',
          updated: '2026-12-23T11:00:00.000+0530',
        },
      ],
    ],
  ]);
  const pages = new Map<string, FakePage>([
    ['123', { id: '123', spaceId: CONFLUENCE_SPACE.id, title: 'Retry design (APP-1)', storage: '<p>Design notes for APP-1 and APP-2.</p>', version: 3 }],
    ['124', { id: '124', spaceId: CONFLUENCE_SPACE.id, title: 'Sprint reports', storage: '<p>Parent page.</p>', version: 1 }],
    // Out of order on purpose: Confluence lists pages by id, not as a tree.
    ['203', { id: '203', spaceId: COLLABORATION_SPACE.id, parentId: '301', parentType: 'folder', position: 1, editor: OTHER.accountId, title: 'Release 0.9', storage: '', version: 2 }],
    ['202', { id: '202', spaceId: COLLABORATION_SPACE.id, parentId: '201', parentType: 'page', position: 30, editor: 'gone', title: 'Runbook', storage: '', version: 1 }],
    ['204', { id: '204', spaceId: COLLABORATION_SPACE.id, parentId: '201', parentType: 'page', position: 10, title: 'Glossary', storage: '', version: 1 }],
    ['205', { id: '205', spaceId: COLLABORATION_SPACE.id, parentId: '900', parentType: 'whiteboard', position: 99, title: 'Under a whiteboard', storage: '', version: 1 }],
    ['201', { id: '201', spaceId: COLLABORATION_SPACE.id, position: 1, editor: ME.accountId, title: 'Platform home', storage: '', version: 4 }],
  ]);

  const site: FakeSite = {
    jira: new FakeJira(),
    issues,
    projects: [...PROJECTS],
    boards: [
      { id: 1, name: 'APP board', type: 'scrum', location: { projectKey: 'APP' } },
      { id: 2, name: 'OPS board', type: 'scrum', location: { projectKey: 'OPS' } },
    ],
    worklogs,
    comments,
    transitions: [],
    pages,
    nextPageId: 500,
    updatedEvents: [],
    deletedEvents: [],
    recentlyUpdatedIssueIds: new Set(),
    unindexed: new Set(),
    nextWorklogId: 100,
    addWorklog(issueKey, body, updatedTime) {
      const issue = issues.find((i) => i.key === issueKey)!;
      const created: JiraWorklog = {
        ...body,
        id: String(site.nextWorklogId++),
        issueId: issue.id,
        created: new Date(updatedTime).toISOString(),
        updated: new Date(updatedTime).toISOString(),
      };
      worklogs.get(issueKey)!.push(created);
      site.updatedEvents.push({ worklogId: Number(created.id), updatedTime });
      return created;
    },
    deleteWorklog(issueKey, worklogId, updatedTime) {
      const list = worklogs.get(issueKey)!;
      const index = list.findIndex((w) => w.id === worklogId);
      if (index >= 0) list.splice(index, 1);
      site.deletedEvents.push({ worklogId: Number(worklogId), updatedTime });
    },
  };

  const toJiraIssue = (issue: FakeIssue, expand?: string) => ({
    id: issue.id,
    key: issue.key,
    fields: {
      summary: issue.summary,
      status: { name: issue.status, statusCategory: { key: issue.statusCategory } },
      issuetype: { name: issue.type, iconUrl: typeIcon(issue.type), subtask: issue.type === 'Sub-task', hierarchyLevel: HIERARCHY[issue.type] ?? 0 },
      assignee: issue.assignee,
      priority: { name: 'Medium' },
      parent: issue.parentKey ? { key: issue.parentKey } : null,
      timeoriginalestimate: issue.estimateSeconds ?? null,
      duedate: issue.dueDate ?? null,
      statuscategorychangedate: issue.categoryChangedAt ?? issue.updated,
      [POINTS_FIELD]: issue.storyPoints ?? null,
      [POINT_ESTIMATE_FIELD]: issue.pointEstimate ?? null,
      [START_DATE_FIELD]: issue.startDate ?? null,
      timespent: (worklogs.get(issue.key) ?? []).reduce((s, w) => s + w.timeSpentSeconds, 0),
      description: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: issue.about ?? `About ${issue.key}` }] }] },
      updated: issue.updated,
      created: issue.created ?? '2026-12-01T09:00:00.000+0530',
      [SPRINT_FIELD]: issue.sprints,
    },
    ...(expand?.includes('changelog')
      ? {
          changelog: {
            startAt: 0,
            maxResults: 100,
            total: (issue.assigneeChanges?.length ?? 0) + (issue.statusChanges?.length ?? 0),
            histories: [
              ...(issue.assigneeChanges ?? []).map((change, index) => ({
                id: `${issue.id}-${index}`,
                created: change.at,
                items: [
                  {
                    field: 'assignee',
                    fieldId: 'assignee',
                    from: change.from?.accountId ?? null,
                    fromString: change.from?.displayName ?? null,
                    to: change.to?.accountId ?? null,
                    toString: change.to?.displayName ?? null,
                  },
                ],
              })),
              ...(issue.statusChanges ?? []).map((change, index) => ({
                id: `${issue.id}-s${index}`,
                created: change.at,
                author: { accountId: change.by.accountId, displayName: change.by.displayName },
                items: [{ field: 'status', fieldId: 'status', from: `s-${change.from}`, fromString: change.from, to: `s-${change.to}`, toString: change.to }],
              })),
            ],
          },
        }
      : {}),
  });

  const allWorklogs = () => [...worklogs.values()].flat();
  const pageDto = (p: FakePage) => ({
    id: p.id,
    title: p.title,
    status: 'current',
    spaceId: p.spaceId,
    parentId: p.parentId ?? null,
    parentType: p.parentType ?? null,
    position: p.position ?? 0,
    version: { number: p.version, createdAt: '2026-12-20T10:00:00.000Z', ...(p.editor ? { authorId: p.editor } : {}) },
    body: { storage: { representation: 'storage', value: p.storage } },
    _links: { webui: `/spaces/${SPACES.find((s) => s.id === p.spaceId)!.key}/pages/${p.id}/${encodeURIComponent(p.title)}` },
  });

  site.jira
    .on('GET', /^\/rest\/api\/3\/myself$/, (_m, _o, client) => {
      const email = Object.entries(LOGINS).find(([, u]) => u.accountId === client.currentUser.accountId)?.[0];
      return { ...client.currentUser, timeZone: 'Asia/Kolkata', emailAddress: email ?? 'someone@example.test' };
    })
    .on('GET', /^\/rest\/api\/3\/project\/search$/, (_m, options) => {
      const q = String(options.query?.query ?? '').toLowerCase();
      const values = site.projects.filter((p) => !q || p.name.toLowerCase().includes(q) || p.key.toLowerCase().includes(q));
      return { values, startAt: 0, maxResults: 50, total: values.length, isLast: true };
    })
    .on('GET', /^\/rest\/agile\/1\.0\/board$/, (_m, options) => {
      const project = options.query?.projectKeyOrId;
      const values = site.boards.filter((b) => (!project || b.location.projectKey === String(project)) && (!options.query?.type || b.type === options.query.type));
      return { values, startAt: 0, maxResults: 50, isLast: true };
    })
    .on('GET', /^\/rest\/agile\/1\.0\/board\/1\/sprint$/, () => ({ values: SPRINTS, startAt: 0, maxResults: 50, isLast: true }))
    .on('GET', /^\/rest\/agile\/1\.0\/board\/2\/sprint$/, () => ({ values: OPS_SPRINTS, startAt: 0, maxResults: 50, isLast: true }))
    .on('GET', /^\/rest\/agile\/1\.0\/board\/(\d+)\/sprint$/, (m) => {
      throw new AtlassianHttpError(400, 'GET', m[0], '{"errorMessages":["The board does not support sprints"],"errors":{}}');
    })
    .on('GET', /^\/rest\/api\/3\/project\/([^/]+)\/statuses$/, (m) => {
      const german = !['APP', 'OPS'].includes(decodeURIComponent(m[1]!));
      const names = Object.keys(STATUS_CATEGORY).filter((name) => ['Zu erledigen', 'In Arbeit', 'In Prüfung', 'Fertig'].includes(name) === german);
      const statuses = names.map((name) => ({ id: `s-${name}`, name, ...(name === 'In Arbeit' ? { untranslatedName: 'In Progress' } : {}), statusCategory: { key: STATUS_CATEGORY[name]! } }));
      // Jira lists them per issue type, in no useful order.
      return ['Story', 'Bug'].map((name, index) => ({ id: String(index), name, subtask: false, statuses: [...statuses].reverse() }));
    })
    .on('GET', /^\/rest\/agile\/1\.0\/sprint\/(\d+)$/, (m) => [...SPRINTS, ...OPS_SPRINTS].find((s) => s.id === Number(m[1])))
    .on('GET', /^\/rest\/api\/3\/field$/, () => [
      { id: 'summary', name: 'Summary', custom: false },
      { id: SPRINT_FIELD, name: 'Sprint', custom: true, schema: { type: 'array', custom: 'com.pyxis.greenhopper.jira:gh-sprint' } },
      // Lookalikes first, as on a site that has imported other projects.
      { id: 'customfield_10566', name: 'Start Date', custom: true, schema: { type: 'date', custom: 'com.atlassian.jira.plugin.system.customfieldtypes:datepicker' } },
      { id: START_DATE_FIELD, name: 'Start date', custom: true, schema: { type: 'date', custom: 'com.atlassian.jira.plugin.system.customfieldtypes:datepicker' } },
      { id: POINT_ESTIMATE_FIELD, name: 'Story point estimate', custom: true, schema: { type: 'number', custom: 'com.pyxis.greenhopper.jira:jsw-story-points' } },
      { id: POINTS_FIELD, name: 'Story Points', custom: true, schema: { type: 'number', custom: 'com.atlassian.jira.plugin.system.customfieldtypes:float' } },
    ])
    .on('POST', /^\/rest\/api\/3\/search\/jql$/, (_m, options, client) => {
      const body = options.body as { jql: string; nextPageToken?: string; expand?: string };
      let matching = site.issues;
      const answer = (issues: FakeIssue[]) => ({ issues: issues.map((i) => toJiraIssue(i, body.expand)), isLast: true });
      // The questions the phone asks: what the person logged between two dates, their tickets, and words.
      const loggedMatch = /^worklogAuthor = currentUser\(\) AND worklogDate >= "([\d-]+)" AND worklogDate <= "([\d-]+)"$/.exec(body.jql);
      if (loggedMatch) {
        const [, from, to] = loggedMatch as unknown as [string, string, string];
        return answer(matching.filter((i) => !site.unindexed.has(i.key) && (worklogs.get(i.key) ?? []).some((w) => w.author.accountId === client.currentUser.accountId && w.started.slice(0, 10) >= from && w.started.slice(0, 10) <= to)));
      }
      const inProject = /project = "(\w+)"/.exec(body.jql)?.[1];
      const own = (i: FakeIssue) => i.assignee?.accountId === client.currentUser.accountId;
      const words = [...body.jql.matchAll(/summary ~ "([^"]+)\*"/g)].map((m) => m[1]!.toLowerCase());
      if (words.length) return answer(matching.filter((i) => (i.key.startsWith(`${inProject}-`) || own(i)) && words.every((word) => i.summary.toLowerCase().split(/\W+/).some((part) => part.startsWith(word)))));
      const runningMatch = /^project = "\w+" AND assignee = currentUser\(\) AND (?:sprint = (\d+)|\(statusCategory != 3 OR updated >= "([\d-]+)"\))/.exec(body.jql);
      if (runningMatch) {
        const [, sprintId, since] = runningMatch;
        return answer(matching.filter((i) => own(i) && i.key.startsWith(`${inProject}-`) && (sprintId ? i.sprints.some((s) => s.id === Number(sprintId)) : i.statusCategory !== 'done' || i.updated.slice(0, 10) >= since!)));
      }
      const idMatch = /id in \(([^)]+)\)/.exec(body.jql);
      if (idMatch) {
        const ids = new Set(idMatch[1]!.split(',').map((s) => s.trim()));
        matching = matching.filter((i) => ids.has(i.id));
      } else if (/updated >= -\d+m/.test(body.jql)) {
        matching = matching.filter((i) => site.recentlyUpdatedIssueIds.has(i.id));
      }
      const keyMatch = /key in \(([^)]+)\)/.exec(body.jql);
      if (keyMatch) {
        const keys = keyMatch[1]!.split(',').map((s) => s.trim());
        const missing = keys.find((key) => !site.issues.some((i) => i.key === key));
        if (missing) throw new AtlassianHttpError(400, 'POST', '/rest/api/3/search/jql', JSON.stringify({ errorMessages: [`An issue with key '${missing}' does not exist for field 'key'.`] }));
        matching = matching.filter((i) => keys.includes(i.key));
      }
      const typeMatch = /issuetype = (\w+)/.exec(body.jql);
      if (typeMatch) matching = matching.filter((i) => i.type === typeMatch[1]);
      const projectMatch = /^project = "(\w+)"/.exec(body.jql);
      if (projectMatch) matching = matching.filter((i) => i.key.startsWith(`${projectMatch[1]}-`));
      // Honour the scope clause the sync always adds: `(sprint in (…) OR assignee = currentUser())`.
      const sprintMatch = /sprint in \(([^)]+)\)/.exec(body.jql);
      const scopeSprints = new Set(sprintMatch ? sprintMatch[1]!.split(',').map((s) => Number(s.trim())) : []);
      const mine = body.jql.includes('assignee = currentUser()');
      // `(project = "APP" AND statusCategory != 3 AND assignee in ("a", "b"))`: the core team's open work.
      const coreMatch = /\(project = "(\w+)" AND statusCategory != 3 AND assignee in \(([^)]+)\)\)/.exec(body.jql);
      const core = new Set(coreMatch ? coreMatch[2]!.split(',').map((s) => s.trim().replaceAll('"', '')) : []);
      // `(project = "KAN" AND (statusCategory = 4 OR updated >= -45d))`: the active work of a board without sprints.
      const activeMatch = /\(project = "(\w+)" AND \(statusCategory = 4 OR updated >= -(\d+)d\)\)/.exec(body.jql);
      const activeSince = NOW.getTime() - Number(activeMatch?.[2] ?? 0) * 86_400_000;
      if (sprintMatch || mine) {
        matching = matching.filter(
          (i) =>
            i.sprints.some((s) => scopeSprints.has(s.id)) ||
            (activeMatch && i.key.startsWith(`${activeMatch[1]}-`) && (i.statusCategory === 'indeterminate' || Date.parse(i.updated.replace(/(\d{2})(\d{2})$/, '$1:$2')) >= activeSince)) ||
            (mine && i.assignee?.accountId === client.currentUser.accountId) ||
            (coreMatch && i.key.startsWith(`${coreMatch[1]}-`) && i.statusCategory !== 'done' && core.has(i.assignee?.accountId ?? '')),
        );
      }
      // Two per page so the token loop is exercised.
      const page = body.nextPageToken ? Number(body.nextPageToken.slice(1)) : 0;
      const slice = matching.slice(page * 2, page * 2 + 2);
      const isLast = (page + 1) * 2 >= matching.length;
      return { issues: slice.map((i) => toJiraIssue(i, body.expand)), ...(isLast ? { isLast: true } : { nextPageToken: `p${page + 1}` }) };
    })
    // ---- Transitions, comments, remote links, Confluence ----------------------------------
    .on('GET', /^\/rest\/api\/3\/issue\/([^/]+)$/, (m, options) => {
      const issue = issues.find((i) => [i.id, i.key].includes(decodeURIComponent(m[1]!)));
      if (!issue) throw new AtlassianHttpError(404, 'GET', m[0], '{"errorMessages":["Issue does not exist or you do not have permission to see it."]}');
      const expand = String(options.query?.expand ?? '');
      return {
        ...toJiraIssue(issue, expand),
        ...(expand.includes('transitions')
          ? {
              transitions: (WORKFLOW[issue.status] ?? []).map((t) => ({
                id: t.id,
                name: t.name,
                to: { id: `s-${t.to}`, name: t.to, statusCategory: { key: STATUS_CATEGORY[t.to] } },
              })),
            }
          : {}),
      };
    })
    .on('POST', /^\/rest\/api\/3\/issue\/([^/]+)\/transitions$/, (m, options) => {
      const issue = issues.find((i) => i.key === decodeURIComponent(m[1]!));
      if (!issue) throw new AtlassianHttpError(404, 'POST', m[0], '{"errorMessages":["Issue does not exist"]}');
      const id = (options.body as { transition: { id: string } }).transition.id;
      const transition = (WORKFLOW[issue.status] ?? []).find((t) => t.id === id);
      if (!transition) {
        throw new AtlassianHttpError(400, 'POST', m[0], JSON.stringify({ errorMessages: [`Transition ${id} is not valid from ${issue.status}`] }));
      }
      site.transitions.push({ key: issue.key, transitionId: id, from: issue.status, to: transition.to });
      issue.status = transition.to;
      issue.statusCategory = STATUS_CATEGORY[transition.to]!;
      issue.updated = NOW.toISOString();
      return undefined;
    })
    .on('GET', /^\/rest\/api\/3\/issue\/([^/]+)\/editmeta$/, (m) => {
      const issue = issues.find((i) => i.key === decodeURIComponent(m[1]!));
      if (!issue) throw new AtlassianHttpError(404, 'GET', m[0], '{"errorMessages":["Issue does not exist"]}');
      const fields = ['summary', 'duedate', POINTS_FIELD, START_DATE_FIELD].filter((id) => !issue.readOnly?.includes(id));
      return { fields: Object.fromEntries(fields.map((id) => [id, { required: false }])) };
    })
    .on('PUT', /^\/rest\/api\/3\/issue\/([^/]+)$/, (m, options) => {
      const issue = issues.find((i) => i.key === decodeURIComponent(m[1]!));
      if (!issue) throw new AtlassianHttpError(404, 'PUT', m[0], '{"errorMessages":["Issue does not exist"]}');
      const { fields } = options.body as { fields: Record<string, unknown> };
      if ('duedate' in fields) issue.dueDate = fields.duedate as string | null;
      if (START_DATE_FIELD in fields) issue.startDate = fields[START_DATE_FIELD] as string | null;
      if (POINTS_FIELD in fields) issue.storyPoints = fields[POINTS_FIELD] as number | null;
      issue.updated = NOW.toISOString();
      return undefined;
    })
    .on('GET', /^\/rest\/api\/3\/issue\/([^/]+)\/comment$/, (m) => {
      const list = comments.get(decodeURIComponent(m[1]!)) ?? [];
      return { startAt: 0, maxResults: 100, total: list.length, comments: list.map((c) => ({ ...c, author: { ...c.author } })) };
    })
    .on('POST', /^\/rest\/api\/3\/issue\/([^/]+)\/comment$/, (m, options) => {
      const key = decodeURIComponent(m[1]!);
      if (!issues.some((i) => i.key === key)) throw new AtlassianHttpError(404, 'POST', m[0], '{"errorMessages":["Issue does not exist"]}');
      const created: FakeComment = {
        id: String(9000 + [...comments.values()].flat().length + 1),
        author: ME,
        body: (options.body as { body: unknown }).body,
        created: NOW.toISOString(),
        updated: NOW.toISOString(),
      };
      comments.set(key, [...(comments.get(key) ?? []), created]);
      return created;
    })
    .on('GET', /^\/rest\/api\/3\/issue\/([^/]+)\/remotelink$/, (m) =>
      decodeURIComponent(m[1]!) === 'APP-1'
        ? [
            {
              id: 1,
              application: { type: 'com.atlassian.confluence', name: 'Confluence' },
              relationship: 'Wiki Page',
              object: { url: 'https://fake.atlassian.net/wiki/spaces/ENG/pages/123/Retry+design', title: 'Retry design (APP-1)' },
            },
          ]
        : [],
    )
    .on('GET', /^\/wiki\/api\/v2\/spaces$/, (_m, options) => {
      // This site has not heard of one of the newer types.
      if (options.query?.type === 'knowledge_base') throw new AtlassianHttpError(400, 'GET', '/wiki/api/v2/spaces', '{"message":"Unknown type"}');
      return { results: SPACES.filter((s) => s.type === options.query?.type), _links: {} };
    })
    .on('GET', /^\/wiki\/api\/v2\/spaces\/([^/]+)$/, (m) => {
      const space = SPACES.find((s) => s.id === m[1]);
      if (!space) throw new AtlassianHttpError(404, 'GET', m[0], '{"message":"No space"}');
      return space;
    })
    .on('GET', /^\/wiki\/api\/v2\/spaces\/([^/]+)\/pages$/, (m, options) => {
      // Two per request so the cursor loop is exercised.
      const from = Number(options.query?.cursor ?? 0);
      const all = [...pages.values()].filter((p) => p.spaceId === m[1]).map(pageDto);
      const next = from + 2 < all.length ? { next: `/wiki/api/v2/spaces/${m[1]}/pages?cursor=${from + 2}` } : {};
      return { results: all.slice(from, from + 2), _links: next };
    })
    .on('GET', /^\/wiki\/api\/v2\/folders\/([^/]+)$/, (m) => {
      const folder = FOLDERS.find((f) => f.id === m[1]);
      if (!folder) throw new AtlassianHttpError(404, 'GET', m[0], '{"message":"No folder"}');
      return folder;
    })
    .on('GET', /^\/rest\/api\/3\/user\/bulk\?(.+)$/, (m) => {
      const ids = new URLSearchParams(m[1]).getAll('accountId');
      return { values: [ME, OTHER].filter((u) => ids.includes(u.accountId)) };
    })
    .on('GET', /^\/wiki\/api\/v2\/pages$/, (_m, options) => {
      const title = options.query?.title;
      const spaceId = options.query?.['space-id'];
      const results = [...pages.values()].filter((p) => (!title || p.title === title) && (!spaceId || p.spaceId === String(spaceId)));
      return { results: results.map(pageDto), _links: {} };
    })
    .on('GET', /^\/wiki\/api\/v2\/pages\/([^/]+)$/, (m) => {
      const page = pages.get(m[1]!);
      if (!page) throw new AtlassianHttpError(404, 'GET', m[0], '{"message":"No page"}');
      return pageDto(page);
    })
    .on('POST', /^\/wiki\/api\/v2\/pages$/, (_m, options) => {
      const body = options.body as { spaceId: string; title: string; parentId?: string; body: { value: string } };
      if ([...pages.values()].some((p) => p.spaceId === body.spaceId && p.title === body.title)) {
        throw new AtlassianHttpError(400, 'POST', '/wiki/api/v2/pages', '{"message":"A page with this title already exists"}');
      }
      const page: FakePage = { id: String(site.nextPageId++), spaceId: body.spaceId, ...(body.parentId ? { parentId: body.parentId } : {}), title: body.title, storage: body.body.value, version: 1 };
      pages.set(page.id, page);
      return pageDto(page);
    })
    .on('PUT', /^\/wiki\/api\/v2\/pages\/([^/]+)$/, (m, options) => {
      const page = pages.get(m[1]!);
      if (!page) throw new AtlassianHttpError(404, 'PUT', m[0], '{"message":"No page"}');
      const body = options.body as { title: string; body: { value: string }; version: { number: number } };
      if (body.version.number !== page.version + 1) {
        throw new AtlassianHttpError(409, 'PUT', m[0], '{"message":"Version must be incremented by one"}');
      }
      Object.assign(page, { title: body.title, storage: body.body.value, version: body.version.number });
      return pageDto(page);
    })
    .on('GET', /^\/wiki\/rest\/api\/search$/, (_m, options) => {
      const cql = String(options.query?.cql ?? '');
      const keyMatch = /text ~ "([^"]+)"/.exec(cql);
      const key = keyMatch?.[1] ?? '';
      const hits = [...pages.values()].filter((p) => key && (p.title.includes(key) || p.storage.includes(key)));
      return {
        results: hits.map((p) => ({
          content: { id: p.id, type: 'page', title: p.title, space: { key: CONFLUENCE_SPACE.key, name: CONFLUENCE_SPACE.name }, _links: { webui: `/spaces/ENG/pages/${p.id}` } },
          title: p.title,
          url: `/spaces/ENG/pages/${p.id}`,
          lastModified: '2026-12-20T10:00:00.000Z',
        })),
      };
    })
    .on('GET', /^\/rest\/api\/3\/issue\/([^/]+)\/worklog$/, (m, options) => {
      const { startedAfter = -Infinity, startedBefore = Infinity } = options.query ?? {};
      const list = (worklogs.get(decodeURIComponent(m[1]!)) ?? []).filter((w) => {
        const at = parseAtlassianInstant(w.started).getTime();
        return at >= Number(startedAfter) && at <= Number(startedBefore);
      });
      return { startAt: 0, maxResults: 1000, total: list.length, worklogs: list };
    })
    .on('GET', /^\/rest\/api\/3\/worklog\/updated$/, (_m, options) => {
      const since = Number(options.query?.since ?? 0);
      const values = site.updatedEvents.filter((e) => e.updatedTime > since);
      return { values, since, until: NOW.getTime(), lastPage: true };
    })
    .on('GET', /^\/rest\/api\/3\/worklog\/deleted$/, (_m, options) => {
      const since = Number(options.query?.since ?? 0);
      const values = site.deletedEvents.filter((e) => e.updatedTime > since);
      return { values, since, until: NOW.getTime(), lastPage: true };
    })
    .on('POST', /^\/rest\/api\/3\/worklog\/list$/, (_m, options) => {
      const ids = new Set((options.body as { ids: number[] }).ids.map(String));
      return allWorklogs().filter((w) => ids.has(w.id));
    })
    .on('POST', /^\/rest\/api\/3\/issue\/([^/]+)\/worklog$/, (m, options, client) => {
      const key = decodeURIComponent(m[1]!);
      if (!worklogs.has(key)) {
        throw new AtlassianHttpError(404, 'POST', key, JSON.stringify({ errorMessages: ['Issue does not exist or you do not have permission to see it.'] }));
      }
      const body = options.body as { timeSpentSeconds: number; started: string; comment?: unknown };
      return site.addWorklog(
        key,
        { author: { accountId: client.currentUser.accountId, displayName: client.currentUser.displayName }, started: body.started, timeSpentSeconds: body.timeSpentSeconds, ...(body.comment ? { comment: body.comment } : {}) },
        NOW.getTime(),
      );
    })
    .on('PUT', /^\/rest\/api\/3\/issue\/([^/]+)\/worklog\/([^/]+)$/, (m, options) => {
      const key = decodeURIComponent(m[1]!);
      const existing = worklogs.get(key)?.find((w) => w.id === m[2]);
      if (!existing) throw new AtlassianHttpError(404, 'PUT', key, '{"errorMessages":["Worklog not found"]}');
      const body = options.body as { timeSpentSeconds?: number; started?: string; comment?: unknown };
      Object.assign(existing, body, { updated: NOW.toISOString() });
      site.updatedEvents.push({ worklogId: Number(existing.id), updatedTime: NOW.getTime() });
      return existing;
    })
    .on('DELETE', /^\/rest\/api\/3\/issue\/([^/]+)\/worklog\/([^/]+)$/, (m) => {
      site.deleteWorklog(decodeURIComponent(m[1]!), m[2]!, NOW.getTime());
      return undefined;
    });

  return site;
}

/**
 * Adds project KAN: a Kanban board on a German site, so no sprints and no status called In Progress.
 * Around Thu 24 Dec 2026, in the week of Mon 21 Dec.
 */
export function addKanbanProject(site: FakeSite): void {
  site.projects.push({ id: '10002', key: 'KAN', name: 'Support desk', projectTypeKey: 'software' });
  site.boards.push({ id: 3, name: 'Support board', type: 'kanban', location: { projectKey: 'KAN' } });
  const add = (n: number, issue: Pick<FakeIssue, 'summary' | 'status' | 'assignee' | 'updated'> & Partial<FakeIssue>, logs: JiraWorklog[] = []) => {
    const key = `KAN-${n}`;
    site.issues.push({ id: String(3000 + n), key, statusCategory: STATUS_CATEGORY[issue.status]!, type: 'Task', sprints: [], ...issue });
    site.worklogs.set(key, logs);
  };
  add(1, { summary: 'Printer on floor 2', status: 'In Arbeit', assignee: OTHER, updated: '2026-12-24T09:00:00.000+0530' }, [worklog('31', '3001', OTHER, '2026-12-24T09:00:00.000+0530', 7200)]);
  add(2, { summary: 'New laptop', status: 'Zu erledigen', assignee: ME, storyPoints: 3, dueDate: '2026-12-26', updated: '2026-12-22T09:00:00.000+0530' });
  add(3, { summary: 'VPN for a guest', status: 'Fertig', assignee: OTHER, updated: '2026-12-16T09:00:00.000+0530' }, [worklog('32', '3003', OTHER, '2026-12-15T10:00:00.000+0530', 14400)]);
  add(4, { summary: 'Order monitors', status: 'Zu erledigen', assignee: null, dueDate: '2026-12-30', updated: '2026-12-21T09:00:00.000+0530' });
  add(5, { summary: 'Tidy the cupboard', status: 'Zu erledigen', assignee: null, updated: '2026-12-20T09:00:00.000+0530' });
  add(6, { summary: 'Forgotten idea', status: 'Zu erledigen', assignee: null, updated: '2026-09-01T09:00:00.000+0530' });
  add(7, { summary: 'Broken chair', status: 'Zu erledigen', assignee: THIRD, dueDate: '2026-12-18', updated: '2026-12-17T09:00:00.000+0530' });
  add(8, { summary: 'Office move', status: 'In Arbeit', type: 'Epic', assignee: OTHER, updated: '2026-12-22T09:00:00.000+0530' });
}

export const testEnv: Env = {
  NODE_ENV: 'test',
  PORT: 0,
  HOST: '127.0.0.1',
  LOG_LEVEL: 'silent',
  JIRA_SITE_URL: 'https://fake.atlassian.net',
  JIRA_EMAIL: 'me@example.test',
  JIRA_API_TOKEN: 'not-a-real-token',
  JIRA_PROJECT_KEY: 'APP',
  TEAM_NAME: 'Test team',
  TEAM_TIMEZONE: 'Asia/Kolkata',
  GITHUB_BASE_BRANCH: 'main',
  TIME_CLOCK_URL: 'https://clock.example.test',
  DAILY_TARGET_MINUTES: 360,
  DATABASE_URL: 'pglite:',
  SYNC_INTERVAL_MS: 60_000,
  DISABLE_SCHEDULER: true,
  JIRA_WEBHOOK_SECRET: 'test-webhook-secret-0123456789',
  PUBLIC_URL: 'https://workberry.example.test',
  SESSION_DAYS: 30,
  MOBILE_SCHEME: 'workberry',
  APP_SECRET: 'test-app-secret-0123456789',
};

/** A client that answers 401 to everything, for the wrong-token path. */
function rejectingClient(): AtlassianHttp {
  return {
    siteUrl: 'https://fake.atlassian.net',
    stats: { requests: 0, retries: 0 },
    request: async (method, path) => {
      throw new AtlassianHttpError(401, method, path, '{"message":"Client must be authenticated"}');
    },
  };
}

/** Which person a credential handed to sign-in belongs to: Basic by email, bearer by token owner. */
export function clientForCredential(site: FakeSite, opts: AtlassianHttpOptions): AtlassianHttp {
  if (opts.auth.kind === 'basic') {
    if (opts.auth.apiToken.startsWith('bad-token')) return rejectingClient();
    const user = LOGINS[opts.auth.email];
    if (!user) return rejectingClient();
    return site.jira.as(user);
  }
  // OAuth: the fake token endpoint issues `access-<accountId>[-n]`.
  const getToken = opts.auth.getToken;
  const handlers = site.jira;
  const client = handlers.as(OTHER);
  const original = client.request.bind(client);
  client.request = (async (method, path, requestOptions) => {
    const token = await getToken();
    const match = /^access-([a-z]+)-account/.exec(token);
    const user = [ME, OTHER, THIRD].find((u) => u.accountId === `${match?.[1]}-account`);
    if (!user) throw new AtlassianHttpError(401, method, path, '{"message":"bad bearer"}');
    client.currentUser = user;
    return original(method, path, requestOptions);
  }) as AtlassianHttp['request'];
  return client;
}

export interface TestAppOptions {
  now?: Date;
  /** Overrides; `undefined` unsets a key (e.g. no JIRA_API_TOKEN for sign-in-only mode). */
  env?: { [K in keyof Env]?: Env[K] | undefined };
  /** Hands back a client for credentials given to sign-in; default: the env site for anything. */
  createJira?: BuildAppOptions['createJira'];
  fetchImpl?: typeof fetch;
  fetchCalendar?: BuildAppOptions['fetchCalendar'];
  /** Skip the env token owner (sign-in-only mode). */
  noEnvUser?: boolean;
  /** As a program with its own window. */
  own?: BuildAppOptions['own'];
}

export async function createTestApp(options: TestAppOptions = {}) {
  resetSyncCaches();
  const handle = createPgliteDb();
  await handle.migrate();
  const env = { ...testEnv, ...options.env } as Env;
  await ensureTeam(handle.db, env);
  const site = fakeSite();
  const currentUserId = options.noEnvUser || !env.JIRA_API_TOKEN ? undefined : await ensureCurrentUser(handle.db, site.jira);
  const now = options.now ?? NOW;
  const built = await buildApp({
    env,
    db: handle.db,
    jira: options.noEnvUser || !env.JIRA_API_TOKEN ? undefined : site.jira,
    currentUserId,
    createJira: options.createJira ?? ((opts) => clientForCredential(site, opts)),
    fetchImpl: options.fetchImpl ?? fetch,
    fetchCalendar: options.fetchCalendar ?? (async () => Promise.reject(new Error('no calendar in this test'))),
    logger: false,
    own: options.own,
    now: () => new Date(now), // a copy, so moving the clock does not rewrite the past
  });
  await built.app.ready();
  /** The service context of the env owner acting in the bootstrap team. */
  const ctx = contextFor(built.core, { jira: site.jira, teamId: DEFAULT_TEAM_ID, userId: currentUserId ?? ME.accountId });
  return {
    ...built,
    ctx,
    site,
    db: handle.db,
    close: async () => {
      await built.app.close();
      await handle.close();
    },
  };
}
