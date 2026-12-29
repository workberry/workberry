/**
 * Workberry schema. Rows mirrored from Jira keep Jira's id as the primary key and can be dropped and
 * rebuilt by a full sync; settings, calendar, roles and audit rows are ours.
 */
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  serial,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const syncedAt = () => timestamp('synced_at', { withTimezone: true }).notNull().defaultNow();

/** People: the signed-in user and every Jira account seen as assignee or worklog author. */
export const users = pgTable('users', {
  /** Atlassian accountId. */
  id: text('id').primaryKey(),
  displayName: text('display_name').notNull(),
  emailAddress: text('email_address'),
  avatarUrl: text('avatar_url'),
  timeZone: text('time_zone'),
  /** No longer read: a person's hours are kept per team in `team_members`. */
  dailyTargetMinutes: integer('daily_target_minutes'),
  active: integer('active').notNull().default(1),
  createdAt: createdAt(),
});

/**
 * One person's Atlassian credential. Secrets are AES-256-GCM ciphertext under
 * `APP_SECRET` and never leave the API. One row per user: a new sign-in replaces it.
 */
export const jiraConnections = pgTable('jira_connections', {
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  cloudId: text('cloud_id'),
  siteUrl: text('site_url').notNull(),
  /** `token` (email + API token) or `oauth`. */
  authType: text('auth_type').notNull(),
  /** Token mode: the Atlassian login email (Basic auth needs it); encrypted like the token. */
  loginEnc: text('login_enc'),
  accessTokenEnc: text('access_token_enc'),
  refreshTokenEnc: text('refresh_token_enc'),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  scopes: text('scopes'),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  createdAt: createdAt(),
});

/** App sign-in sessions: a cookie on the web, a bearer token on mobile. Only the hash is stored. */
export const sessions = pgTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    tokenHash: text('token_hash').notNull().unique(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** The team this session acts in; null until the person joins or creates one. */
    teamId: text('team_id').references(() => teams.id, { onDelete: 'set null' }),
    /** `cookie` or `bearer`. */
    kind: text('kind').notNull(),
    userAgent: text('user_agent'),
    createdAt: createdAt(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);

/** Mobile devices registered for push reminders. */
export const devices = pgTable(
  'devices',
  {
    /** The Expo push token, e.g. `ExponentPushToken[...]`. */
    pushToken: text('push_token').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    platform: text('platform'),
    name: text('name'),
    createdAt: createdAt(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    /** Set when Expo reports the token is no longer registered; such rows are skipped. */
    disabledAt: timestamp('disabled_at', { withTimezone: true }),
  },
  (t) => [index('devices_user_idx').on(t.userId)],
);

export const teams = pgTable('teams', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  projectKey: text('project_key'),
  boardId: integer('board_id'),
  timeZone: text('time_zone').notNull().default('UTC'),
  dailyTargetMinutes: integer('daily_target_minutes').notNull().default(360),
  /** Weekdays nobody works, 0 = Sunday. */
  weekendDays: integer('weekend_days').array().notNull().default(sql`'{0,6}'::integer[]`),
  /** What one story point stands for in this team; 0 = points do not stand for time. */
  minutesPerPoint: integer('minutes_per_point').notNull().default(60),
  /** Where "Start work" moves a ticket; null = `DEFAULT_START_STATUS`. */
  startStatus: text('start_status'),
  /** Whether the board has sprints, as the last sync found it. Without them the team is shown week by week. */
  usesSprints: boolean('uses_sprints').notNull().default(true),
  /** Where generated Confluence pages go; null until a lead picks a space. */
  confluenceSpaceId: text('confluence_space_id'),
  confluenceSpaceKey: text('confluence_space_key'),
  confluenceSpaceName: text('confluence_space_name'),
  confluenceParentPageId: text('confluence_parent_page_id'),
  /**
   * Whose Atlassian credential the background sync and webhooks use for this team.
   * Null = the `JIRA_*` env credential (single-user token mode).
   */
  syncUserId: text('sync_user_id'),
  /** The page Check in and Check out open; null = `TIME_CLOCK_URL`, if that is set. */
  timeClockUrl: text('time_clock_url'),
  /** How the clock takes the punch itself (a `TimeClockConfig` from @workberry/core); holds no secrets. */
  timeClockConfig: jsonb('time_clock_config'),
  createdBy: text('created_by'),
  createdAt: createdAt(),
});

export const teamMembers = pgTable(
  'team_members',
  {
    teamId: text('team_id')
      .notNull()
      .references(() => teams.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** `developer`, `lead` or `viewer`; viewers are left out of the capacity grid. */
    role: text('role').notNull().default('developer'),
    /**
     * What they do: a `JOBS` id from @workberry/core, or null while nobody has said. Separate from
     * `role`, which only decides who may edit. The column is older than jobs for everyone.
     */
    job: text('core_role'),
    /** In the core team: the people the planning screens are about. */
    inCore: boolean('in_core').notNull().default(false),
    /** Hours a day in this team, in minutes. 0 = no capacity and nothing expected; null = team default. */
    dailyTargetMinutes: integer('daily_target_minutes'),
    /** Slot name from `PERSON_COLORS` in @workberry/core; a person keeps it on every screen. */
    color: text('color'),
    /** When they finished the setup guide of this team, or chose to skip the rest of it. */
    onboardedAt: timestamp('onboarded_at', { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.teamId, t.userId] })],
);

export const sprints = pgTable('sprints', {
  /** Jira sprint id. */
  id: integer('id').primaryKey(),
  boardId: integer('board_id'),
  name: text('name').notNull(),
  state: text('state').notNull(),
  goal: text('goal'),
  startAt: timestamp('start_at', { withTimezone: true }),
  endAt: timestamp('end_at', { withTimezone: true }),
  completeAt: timestamp('complete_at', { withTimezone: true }),
  /** Ours, for sprints Jira has no dates for yet; ignored as soon as Jira has them. */
  plannedStart: date('planned_start'),
  plannedEnd: date('planned_end'),
  syncedAt: syncedAt(),
});

export const issues = pgTable(
  'issues',
  {
    /** Jira issue id (numeric string). */
    id: text('id').primaryKey(),
    key: text('key').notNull().unique(),
    summary: text('summary').notNull(),
    type: text('type'),
    typeIconUrl: text('type_icon_url'),
    status: text('status'),
    /** `new`, `indeterminate` or `done`. */
    statusCategory: text('status_category'),
    assigneeAccountId: text('assignee_account_id'),
    assigneeDisplayName: text('assignee_display_name'),
    priority: text('priority'),
    /** The sprint the issue currently sits in: the active one if any, else the newest. */
    sprintId: integer('sprint_id'),
    /** Every sprint the issue has been in; carried-over issues count for each sprint's grid. */
    sprintIds: integer('sprint_ids').array().notNull().default(sql`'{}'::integer[]`),
    parentKey: text('parent_key'),
    /** 2 initiative, 1 epic, 0 story/task/bug, -1 sub-task. */
    hierarchyLevel: integer('hierarchy_level').notNull().default(0),
    /** Turned into time by the team's `minutes_per_point`. */
    storyPoints: real('story_points'),
    originalEstimateSeconds: integer('original_estimate_seconds'),
    startDate: date('start_date'),
    dueDate: date('due_date'),
    /** When the issue last entered a done status; null while it is open. */
    doneAt: timestamp('done_at', { withTimezone: true }),
    /** Issue-level sum across all authors, kept for display only; never used in aggregates. */
    timeSpentSeconds: integer('time_spent_seconds'),
    description: jsonb('description'),
    jiraUpdatedAt: timestamp('jira_updated_at', { withTimezone: true }),
    /** When the assignee changelog was last mirrored into `assignee_history`. */
    historySyncedAt: timestamp('history_synced_at', { withTimezone: true }),
    syncedAt: syncedAt(),
  },
  (t) => [
    index('issues_sprint_status_idx').on(t.sprintId, t.status),
    index('issues_sprint_ids_idx').using('gin', t.sprintIds),
    index('issues_assignee_idx').on(t.assigneeAccountId),
  ],
);

export const worklogs = pgTable(
  'worklogs',
  {
    /** Jira worklog id. */
    id: text('id').primaryKey(),
    issueId: text('issue_id').notNull(),
    issueKey: text('issue_key').notNull(),
    authorAccountId: text('author_account_id').notNull(),
    authorDisplayName: text('author_display_name'),
    /** UTC instant of `started`. */
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    /** The offset Jira returned with `started`, e.g. `+0530`, kept for audit. */
    startedOffset: text('started_offset'),
    timeSpentSeconds: integer('time_spent_seconds').notNull(),
    comment: jsonb('comment'),
    commentText: text('comment_text'),
    jiraCreatedAt: timestamp('jira_created_at', { withTimezone: true }),
    jiraUpdatedAt: timestamp('jira_updated_at', { withTimezone: true }),
    syncedAt: syncedAt(),
  },
  (t) => [
    index('worklogs_author_started_idx').on(t.authorAccountId, t.startedAt),
    index('worklogs_issue_idx').on(t.issueId),
    index('worklogs_started_idx').on(t.startedAt),
  ],
);

/**
 * Who said so. What the calendar feed says (`calendar`) and what someone set in Workberry (`manual`)
 * are kept side by side; `manual` wins, and a feed sync only ever touches its own rows.
 */
const daySource = () => text('source').notNull().default('manual');

export const calendarDays = pgTable(
  'calendar_days',
  {
    teamId: text('team_id')
      .notNull()
      .references(() => teams.id, { onDelete: 'cascade' }),
    date: date('date').notNull(),
    /** `half` or `holiday`; a working day has no row, unless `full` overrules the calendar feed. */
    kind: text('kind').notNull(),
    note: text('note'),
    source: daySource(),
  },
  (t) => [primaryKey({ columns: [t.teamId, t.date, t.source] })],
);

/** One person's planned time off, on top of the team calendar. */
export const memberDayOverrides = pgTable(
  'member_day_overrides',
  {
    teamId: text('team_id')
      .notNull()
      .references(() => teams.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    date: date('date').notNull(),
    /** `leave` (the whole day) or `half`; `none` overrules the calendar feed: at work after all. */
    kind: text('kind').notNull().default('leave'),
    reason: text('reason'),
    source: daySource(),
  },
  (t) => [primaryKey({ columns: [t.teamId, t.userId, t.date, t.source] })],
);

/** A calendar link Workberry reads on a schedule: one person's leave, or the team's holidays. */
export const calendarFeeds = pgTable(
  'calendar_feeds',
  {
    id: serial('id').primaryKey(),
    teamId: text('team_id')
      .notNull()
      .references(() => teams.id, { onDelete: 'cascade' }),
    /** Null for the team's holidays. */
    userId: text('user_id').references(() => users.id, { onDelete: 'cascade' }),
    /** Whoever has the link can read the calendar, so it is encrypted and never returned. */
    urlEnc: text('url_enc').notNull(),
    host: text('host').notNull(),
    /** Null while the last check worked. */
    error: text('error'),
    checkedAt: timestamp('checked_at', { withTimezone: true }),
    okAt: timestamp('ok_at', { withTimezone: true }),
    createdBy: text('created_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => [unique('calendar_feeds_owner').on(t.teamId, t.userId).nullsNotDistinct()],
);

/** Where one person's meetings come from, and what they want done with them. Nobody else sees any of it. */
export const meetingCalendars = pgTable('meeting_calendars', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  /** `file` or `link`. */
  source: text('source').notNull(),
  /** Of a link: whoever has it can read the calendar, so it is encrypted and never returned. */
  urlEnc: text('url_enc'),
  host: text('host'),
  /** When the file was exported, or the link last read. */
  asOf: timestamp('as_of', { withTimezone: true }).notNull(),
  /** Why the last check of the link failed; null while it works. */
  error: text('error'),
  /** Off: meetings are only shown, and nothing about them goes to Jira. */
  logging: boolean('logging').notNull().default(false),
  /** After how many days to ask for a newer file; null = never. */
  remindDays: integer('remind_days').default(7),
  /** First and last date the meetings below cover. */
  fromDate: date('from_date').notNull(),
  toDate: date('to_date').notNull(),
  /** How many events were left out and why, by date; never which ones. */
  leftOut: jsonb('left_out').$type<Record<string, Partial<Record<'declined' | 'cancelled' | 'allDay', number>>>>().notNull(),
  createdAt: createdAt(),
});

/** One row per occurrence. Replaced as a whole by a newer file or the next read of the link. */
export const meetings = pgTable(
  'meetings',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    series: text('series').notNull(),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    title: text('title').notNull(),
    /** A `MeetingAnswer` from @workberry/core. */
    answer: text('answer').notNull(),
    joinUrl: text('join_url'),
    repeats: boolean('repeats').notNull(),
    confidential: boolean('confidential').notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.userId, t.series, t.startsAt] })],
);

/** What someone decided for every occurrence of a meeting: the ticket it goes on, or that it is never logged. */
export const meetingRules = pgTable(
  'meeting_rules',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    series: text('series').notNull(),
    /** For the list in Settings, also when no occurrence is left. */
    title: text('title').notNull(),
    issueKey: text('issue_key'),
    never: boolean('never').notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.userId, t.series] })],
);

/** What someone decided or did about one occurrence. Apart from `meetings`, so a newer file keeps it. */
export const meetingMarks = pgTable(
  'meeting_marks',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    series: text('series').notNull(),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    /** Whether to log it this time; null while they have not said. */
    counted: boolean('counted'),
    issueKey: text('issue_key'),
    /** The entry it was logged as. */
    worklogId: text('worklog_id'),
  },
  (t) => [primaryKey({ columns: [t.userId, t.series, t.startsAt] })],
);

export const writeAudit = pgTable('write_audit', {
  id: serial('id').primaryKey(),
  userId: text('user_id').notNull(),
  /** `worklog.create`, `worklog.update`, `worklog.delete`, `transition`, `comment`. */
  action: text('action').notNull(),
  issueKey: text('issue_key'),
  request: jsonb('request'),
  responseStatus: integer('response_status'),
  error: text('error'),
  createdAt: createdAt(),
});

/** Workflow edges learned from every `GET /issue/{key}/transitions` answer (path finding). */
export const workflowEdges = pgTable(
  'workflow_edges',
  {
    projectKey: text('project_key').notNull(),
    issueType: text('issue_type').notNull(),
    fromStatus: text('from_status').notNull(),
    toStatus: text('to_status').notNull(),
    transitionId: text('transition_id').notNull(),
    transitionName: text('transition_name').notNull(),
    learnedAt: timestamp('learned_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.projectKey, t.issueType, t.fromStatus, t.toStatus] })],
);

/** Who held an issue and when, from Jira's changelog ("is or was assigned"). */
export const assigneeHistory = pgTable(
  'assignee_history',
  {
    id: serial('id').primaryKey(),
    issueId: text('issue_id').notNull(),
    accountId: text('account_id').notNull(),
    displayName: text('display_name'),
    fromAt: timestamp('from_at', { withTimezone: true }).notNull(),
    /** Null while the person still holds the issue. */
    toAt: timestamp('to_at', { withTimezone: true }),
  },
  (t) => [index('assignee_history_account_idx').on(t.accountId), index('assignee_history_issue_idx').on(t.issueId)],
);

/** When and where to nudge a person whose day is below target. */
export const reminders = pgTable('reminders', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  enabled: boolean('enabled').notNull().default(false),
  /** `HH:mm` in the user's zone. */
  time: text('time').notNull().default('17:30'),
  inApp: boolean('in_app').notNull().default(true),
  slackWebhookUrl: text('slack_webhook_url'),
  /** Team-zone dates, so each channel fires at most once a day. */
  lastSentOn: date('last_sent_on'),
  lastAcknowledgedOn: date('last_acknowledged_on'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** The windows someone is checked in on a usual day. Theirs alone: no teammate or lead sees them. */
export const workSchedules = pgTable('work_schedules', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  /** `[{ start, end }]` as `HH:MM` in the team's zone. */
  windows: jsonb('windows').$type<Array<{ start: string; end: string }>>().notNull(),
  /** Whether the web app and the phone announce each check-in and check-out. */
  notify: boolean('notify').notNull().default(true),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Windows for one day that differ from the usual ones. */
export const workDays = pgTable(
  'work_days',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    date: date('date').notNull(),
    windows: jsonb('windows').$type<Array<{ start: string; end: string }>>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.date] })],
);

/** Check-ins and check-outs someone marked in Workberry. The time clock keeps the official ones. */
export const workPunches = pgTable(
  'work_punches',
  {
    id: serial('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    date: date('date').notNull(),
    /** `in` or `out`. */
    kind: text('kind').$type<'in' | 'out'>().notNull(),
    /** `HH:MM` in the team's zone. */
    time: text('time').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('work_punches_user_date_idx').on(t.userId, t.date)],
);

/** Pages Workberry created in Confluence, so a re-publish updates instead of duplicating. */
export const confluencePages = pgTable(
  'confluence_pages',
  {
    id: serial('id').primaryKey(),
    teamId: text('team_id')
      .notNull()
      .references(() => teams.id, { onDelete: 'cascade' }),
    /** `sprint-report`. */
    kind: text('kind').notNull(),
    sprintId: integer('sprint_id'),
    pageId: text('page_id').notNull(),
    title: text('title').notNull(),
    url: text('url').notNull(),
    version: integer('version').notNull(),
    publishedAt: timestamp('published_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('confluence_pages_team_kind_sprint_idx').on(t.teamId, t.kind, t.sprintId)],
);

export const syncRuns = pgTable('sync_runs', {
  id: serial('id').primaryKey(),
  teamId: text('team_id'),
  /** `full`, `incremental` or `webhook`. */
  kind: text('kind').notNull(),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
  /** `running`, `ok` or `failed`. */
  status: text('status').notNull().default('running'),
  issues: integer('issues'),
  worklogs: integer('worklogs'),
  requests: integer('requests'),
  /** Jira's `until` from `worklog/updated`; the next incremental run starts here. */
  watermarkMs: bigint('watermark_ms', { mode: 'number' }),
  error: text('error'),
});
