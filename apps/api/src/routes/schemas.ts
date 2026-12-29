/** TypeBox schemas shared by the routes; they also drive the OpenAPI document and the typed client. */
import { Type, type TBoolean, type TInteger, type TNull, type TNumber, type TSchema, type TUnion } from '@sinclair/typebox';
import { CORE_TEAM_LIMIT } from '@workberry/core/planning';

export const Nullable = <T extends TSchema>(schema: T) => Type.Union([schema, Type.Null()]);

/**
 * A number, or yes or no, or null in a request. As a union, the server would turn an incoming null into 0 or false before
 * looking at the null half; a type list takes each as it is.
 */
const nullable = <T>(type: 'integer' | 'number' | 'boolean', limits: { minimum?: number; maximum?: number } = {}) => Type.Unsafe<number | boolean | null>({ type: [type, 'null'], ...limits }) as unknown as T;
const NullableIntegerInput = (limits: { minimum?: number; maximum?: number } = {}) => nullable<TUnion<[TInteger, TNull]>>('integer', limits);
const NullableNumberInput = (limits: { minimum?: number; maximum?: number } = {}) => nullable<TUnion<[TNumber, TNull]>>('number', limits);
const NullableBooleanInput = () => nullable<TUnion<[TBoolean, TNull]>>('boolean');

export const ErrorSchema = Type.Object(
  {
    statusCode: Type.Integer(),
    error: Type.String(),
    message: Type.String(),
    details: Type.Optional(Type.Unknown()),
  },
);

export const SprintSchema = Type.Object(
  {
    id: Type.Integer(),
    name: Type.String(),
    state: Type.String(),
    goal: Nullable(Type.String()),
    startAt: Nullable(Type.String()),
    endAt: Nullable(Type.String()),
    completeAt: Nullable(Type.String()),
  },
);

export const IssueSchema = Type.Object(
  {
    id: Type.String(),
    key: Type.String(),
    summary: Type.String(),
    type: Nullable(Type.String()),
    typeIconUrl: Nullable(Type.String()),
    status: Nullable(Type.String()),
    statusCategory: Nullable(Type.String()),
    assigneeAccountId: Nullable(Type.String()),
    assigneeDisplayName: Nullable(Type.String()),
    priority: Nullable(Type.String()),
    sprintId: Nullable(Type.Integer()),
    parentKey: Nullable(Type.String()),
    storyPoints: Nullable(Type.Number()),
    /** The points as time, by the team's own rate. */
    pointsMinutes: Nullable(Type.Number()),
    estimateMinutes: Nullable(Type.Number()),
    startDate: Nullable(Type.String()),
    dueDate: Nullable(Type.String()),
    jiraUpdatedAt: Nullable(Type.String()),
    jiraUrl: Type.String(),
    loggedInSprintSeconds: Type.Integer(),
    loggedTotalSeconds: Type.Integer(),
    myLoggedSeconds: Type.Integer(),
    lastLoggedAt: Nullable(Type.String()),
  },
);

export const WorklogSchema = Type.Object(
  {
    id: Type.String(),
    issueId: Type.String(),
    issueKey: Type.String(),
    authorAccountId: Type.String(),
    authorDisplayName: Type.String(),
    startedAt: Type.String(),
    startedDate: Type.String(),
    startedTime: Type.String(),
    timeSpentSeconds: Type.Integer(),
    timeSpent: Type.String(),
    commentText: Nullable(Type.String()),
    mine: Type.Boolean(),
    jiraUpdatedAt: Nullable(Type.String()),
  },
);

export const DayWorklogSchema = Type.Intersect([WorklogSchema, Type.Object({ issueSummary: Type.String() })]);

export const DateParams = Type.Object({ date: Type.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' }) });

/** Minutes since midnight in the team's zone. */
const MinuteSpanFields = { start: Type.Integer(), end: Type.Integer() };

/** What Jira says the viewer worked on during one day. */
export const DayHintsSchema = Type.Object({
  date: Type.String(),
  targetMinutes: Type.Number(),
  /** When they were at work. */
  spans: Type.Array(Type.Object(MinuteSpanFields)),
  spansFrom: Type.Union([Type.Literal('marked'), Type.Literal('planned'), Type.Literal('guess')]),
  /** The team's status for work in hand. */
  workStatus: Type.String(),
  tickets: Type.Array(
    Type.Object({
      key: Type.String(),
      summary: Type.String(),
      type: Nullable(Type.String()),
      status: Nullable(Type.String()),
      jiraUrl: Type.String(),
      stretches: Type.Array(Type.Object({ ...MinuteSpanFields, status: Type.String(), working: Type.Boolean(), since: Type.String() })),
      moments: Type.Array(Type.Object({ at: Type.Integer(), kind: Type.Union([Type.Literal('moved'), Type.Literal('commented')]), text: Type.String() })),
    }),
  ),
  /** A ticket may be missing. */
  partial: Type.Boolean(),
});

export const WriteResultSchema = Type.Object({
  worklog: WorklogSchema,
  warnings: Type.Array(Type.String()),
});

export const LogWorkBody = Type.Object({
  /** Either a Jira-style duration (`1h 30m`, `1.5`) or seconds; one is required. */
  duration: Type.Optional(Type.String({ minLength: 1 })),
  timeSpentSeconds: Type.Optional(Type.Integer({ minimum: 60, maximum: 86400 })),
  date: Type.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' }),
  time: Type.String({ pattern: '^([01]\\d|2[0-3]):[0-5]\\d$', default: '10:00' }),
  comment: Type.Optional(Type.String({ maxLength: 5000 })),
});

export const EditWorkBody = Type.Partial(LogWorkBody);

const MeetingId = Type.String({ pattern: '^[0-9a-f]{24}-\\d{1,15}$' });

/** `meetingId` names the meeting this entry is for, so it is not offered again. */
export const CreateWorkBody = Type.Composite([LogWorkBody, Type.Object({ meetingId: Type.Optional(MeetingId) })]);

const MeetingCalendarSchema = Nullable(
  Type.Object({
    source: Type.Union([Type.Literal('file'), Type.Literal('link')]),
    host: Nullable(Type.String()),
    /** When the file was exported, or the link last read. */
    asOf: Type.String(),
    error: Nullable(Type.String()),
    /** Off: meetings are only shown. */
    logging: Type.Boolean(),
    remindDays: Nullable(Type.Integer()),
    old: Type.Boolean(),
    from: Type.String(),
    to: Type.String(),
  }),
);

export const MeetingSettingsSchema = Type.Object({
  /** False when the API has no APP_SECRET to encrypt a link with. */
  canLink: Type.Boolean(),
  calendar: MeetingCalendarSchema,
  rules: Type.Array(Type.Object({ series: Type.String(), title: Type.String(), issueKey: Nullable(Type.String()), issueSummary: Nullable(Type.String()), never: Type.Boolean() })),
});

/** A calendar file or a private link, one of the two. */
const MeetingSourceFields = {
  /** The .ics or .zip file, base64. */
  file: Type.Optional(Type.Object({ name: Type.String({ maxLength: 300 }), data: Type.String({ minLength: 1 }) })),
  url: Type.Optional(Type.String({ minLength: 1, maxLength: 2000 })),
};
export const MeetingSourceBody = Type.Object(MeetingSourceFields);
export const MeetingCalendarBody = Type.Object({ ...MeetingSourceFields, logging: Type.Optional(Type.Boolean()) });
export const MeetingSettingsBody = Type.Object({ logging: Type.Optional(Type.Boolean()), remindDays: Type.Optional(NullableIntegerInput({ minimum: 1, maximum: 60 })) });

const LeftOutSchema = Type.Object({ declined: Type.Integer(), cancelled: Type.Integer(), allDay: Type.Integer() });

export const MeetingPreviewSchema = Type.Object({
  name: Nullable(Type.String()),
  sameAsJira: Nullable(Type.Boolean()),
  madeAt: Nullable(Type.String()),
  from: Type.String(),
  to: Type.String(),
  count: Type.Integer(),
  examples: Type.Array(Type.Object({ title: Type.String(), when: Type.String(), start: Type.String(), end: Type.String() })),
  leftOut: LeftOutSchema,
});

export const DayMeetingsSchema = Type.Object({
  date: Type.String(),
  calendar: MeetingCalendarSchema,
  meetings: Type.Array(
    Type.Object({
      id: Type.String(),
      series: Type.String(),
      title: Type.String(),
      ...MinuteSpanFields,
      startsAt: Type.String(),
      endsAt: Type.String(),
      answer: Type.Union([Type.Literal('accepted'), Type.Literal('tentative'), Type.Literal('waiting'), Type.Literal('own')]),
      join: Nullable(Type.Object({ url: Type.String(), site: Type.String() })),
      repeats: Type.Boolean(),
      confidential: Type.Boolean(),
      issueKey: Nullable(Type.String()),
      issueSummary: Nullable(Type.String()),
      /** Whether to log it this time; null while they have not said. */
      counted: Nullable(Type.Boolean()),
      never: Type.Boolean(),
      logged: Nullable(Type.Object({ worklogId: Type.String(), key: Type.String(), minutes: Type.Integer() })),
    }),
  ),
  /** Events that are not shown, counted only. */
  leftOut: LeftOutSchema,
});

export const MeetingParams = Type.Object({ id: MeetingId });
const MeetingIssueKey = Type.String({ pattern: '^[A-Za-z][A-Za-z0-9_]*-\\d+$' });
export const MeetingChoiceBody = Type.Object({
  counted: Type.Optional(NullableBooleanInput()),
  issueKey: Type.Optional(MeetingIssueKey),
  /** Use the ticket for every occurrence. */
  remember: Type.Optional(Type.Boolean()),
  never: Type.Optional(Type.Boolean()),
});
export const MeetingRuleBody = Type.Object({ issueKey: Type.Optional(MeetingIssueKey), never: Type.Optional(Type.Boolean()) });

export const SummarySchema = Type.Object({
  date: Type.String(),
  timeZone: Type.String(),
  today: Type.Object({
    loggedMinutes: Type.Number(),
    targetMinutes: Type.Number(),
    remainingMinutes: Type.Number(),
    status: Type.Union([
      Type.Literal('good'),
      Type.Literal('warning'),
      Type.Literal('critical'),
      Type.Literal('off'),
    ]),
  }),
  week: Type.Array(
    Type.Object({
      date: Type.String(),
      loggedMinutes: Type.Number(),
      capacityMinutes: Type.Number(),
      isToday: Type.Boolean(),
      /** A weekday the team never works. */
      weekend: Type.Boolean(),
    }),
  ),
  sprint: Nullable(
    Type.Object({
      id: Type.Integer(),
      name: Type.String(),
      /** `closed` when no sprint is running and this is the one that ended last. */
      state: Type.String(),
      firstDay: Type.String(),
      lastDay: Type.String(),
      loggedMinutes: Type.Number(),
      expectedMinutes: Type.Number(),
      expectedToDateMinutes: Type.Number(),
      missingToDateMinutes: Type.Number(),
      outsideWindowMinutes: Type.Number(),
    }),
  ),
});

export const GridDaySchema = Type.Object({
  date: Type.String(),
  kind: Type.Union([
    Type.Literal('full'),
    Type.Literal('half'),
    Type.Literal('weekend'),
    Type.Literal('holiday'),
  ]),
  capacityMinutes: Type.Number(),
});

export const GridRowSchema = Type.Object({
  accountId: Type.String(),
  displayName: Type.String(),
  minutesByDay: Type.Record(Type.String(), Type.Number()),
  capacityByDay: Type.Record(Type.String(), Type.Number()),
  timeOff: Type.Record(Type.String(), Type.Union([Type.Literal('leave'), Type.Literal('half')])),
  loggedMinutes: Type.Number(),
  expectedMinutes: Type.Number(),
  missingMinutes: Type.Number(),
  outsideWindowMinutes: Type.Number(),
});

export const GridTotalsSchema = Type.Object({
  expectedMinutes: Type.Number(),
  loggedMinutes: Type.Number(),
  missingMinutes: Type.Number(),
  outsideWindowMinutes: Type.Number(),
});

export const SprintGridSchema = Type.Object({
  sprint: SprintSchema,
  today: Type.String(),
  grid: Type.Object({
    timeZone: Type.String(),
    days: Type.Array(GridDaySchema),
    rows: Type.Array(GridRowSchema),
    totals: GridTotalsSchema,
  }),
  toDate: Type.Object({
    expectedMinutes: Type.Number(),
    loggedMinutes: Type.Number(),
    missingMinutes: Type.Number(),
    perPerson: Type.Array(
      Type.Object({
        accountId: Type.String(),
        expectedMinutes: Type.Number(),
        loggedMinutes: Type.Number(),
        missingMinutes: Type.Number(),
      }),
    ),
  }),
});

export const CalendarDaySchema = Type.Object({
  date: Type.String(),
  kind: Type.Union([Type.Literal('full'), Type.Literal('half'), Type.Literal('holiday')]),
  note: Nullable(Type.String()),
});

/** The ids of `JOBS` in @workberry/core. */
const JobSchema = Type.Union([
  Type.Literal('developer'),
  Type.Literal('data_engineer'),
  Type.Literal('qa'),
  Type.Literal('devops'),
  Type.Literal('designer'),
  Type.Literal('business_analyst'),
  Type.Literal('scrum_master'),
  Type.Literal('product_owner'),
  Type.Literal('lead'),
]);
const RoleSchema = Type.Union([Type.Literal('developer'), Type.Literal('lead'), Type.Literal('viewer')]);
/** One person's working day, in minutes. 0 is a real answer: on the team, with no hours for it. */
const PersonalTargetSchema = NullableIntegerInput({ minimum: 0, maximum: 1440 });

export const MemberSchema = Type.Object({
  accountId: Type.String(),
  displayName: Type.String(),
  avatarUrl: Nullable(Type.String()),
  /** Access: who may edit Workberry. */
  role: RoleSchema,
  /** What they do; null while nobody has said. */
  job: Nullable(JobSchema),
  /** In the core team the planning screens are about. */
  inCore: Type.Boolean(),
  color: Nullable(Type.String()),
  /** Their own hours a day in this team, 0 included; null = the team's default. */
  dailyTargetMinutes: Nullable(Type.Integer()),
  me: Type.Boolean(),
});

export const MemberPatchSchema = Type.Object({
  role: Type.Optional(RoleSchema),
  job: Type.Optional(Nullable(JobSchema)),
  dailyTargetMinutes: Type.Optional(PersonalTargetSchema),
});

export const SettingsSchema = Type.Object({
  teamName: Type.String(),
  projectKey: Nullable(Type.String()),
  boardId: Nullable(Type.Integer()),
  timeZone: Type.String(),
  dailyTargetMinutes: Type.Integer(),
  /** Weekdays nobody works, 0 = Sunday. */
  weekendDays: Type.Array(Type.Integer()),
  /** What a story point stands for; 0 = not time. */
  minutesPerPoint: Type.Integer(),
  /** Where "Start work" moves a ticket. */
  startStatus: Type.String(),
  /** False when the board has no sprints: the team is shown week by week. */
  usesSprints: Type.Boolean(),
  myDailyTargetMinutes: Nullable(Type.Integer()),
  siteUrl: Type.String(),
  timeClockUrl: Nullable(Type.String()),
});

/** Someone has to work at some time, so not all seven. */
const WeekendDaysInput = Type.Array(Type.Integer({ minimum: 0, maximum: 6 }), { maxItems: 6, uniqueItems: true });
/** Up to a 40-hour week. */
const MinutesPerPointInput = Type.Integer({ minimum: 0, maximum: 2400 });
const StartStatusInput = Type.String({ minLength: 1, maxLength: 100 });

export const SettingsPatchSchema = Type.Object({
  teamName: Type.Optional(Type.String({ minLength: 1, maxLength: 80 })),
  timeZone: Type.Optional(Type.String({ minLength: 1 })),
  dailyTargetMinutes: Type.Optional(Type.Integer({ minimum: 60, maximum: 1440 })),
  weekendDays: Type.Optional(WeekendDaysInput),
  minutesPerPoint: Type.Optional(MinutesPerPointInput),
  startStatus: Type.Optional(StartStatusInput),
  boardId: Type.Optional(NullableIntegerInput()),
  myDailyTargetMinutes: Type.Optional(PersonalTargetSchema),
  timeClockUrl: Type.Optional(Nullable(Type.String({ maxLength: 500 }))),
});

export const SyncRunSchema = Type.Object({
  id: Type.Integer(),
  kind: Type.String(),
  status: Type.String(),
  startedAt: Type.String(),
  finishedAt: Nullable(Type.String()),
  issues: Nullable(Type.Integer()),
  worklogs: Nullable(Type.Integer()),
  requests: Nullable(Type.Integer()),
  error: Nullable(Type.String()),
});

export const SyncStatusSchema = Type.Object({
  running: Type.Boolean(),
  lastOkAt: Nullable(Type.String()),
  runs: Type.Array(SyncRunSchema),
});

export const SyncResultSchema = Type.Object({
  kind: Type.String(),
  runId: Type.Integer(),
  issues: Type.Integer(),
  worklogs: Type.Integer(),
  requests: Type.Integer(),
  ms: Type.Integer(),
});

export const MeSchema = Type.Object({
  accountId: Type.String(),
  displayName: Type.String(),
  avatarUrl: Nullable(Type.String()),
  role: Type.String(),
  timeZone: Type.String(),
  dailyTargetMinutes: Type.Integer(),
  siteUrl: Type.String(),
});

// ---------------------------------------------------------------------------------------------
// Tickets, reports, reminders and Confluence

export const PathStepSchema = Type.Object({
  from: Type.String(),
  to: Type.String(),
  transitionId: Type.String(),
  transitionName: Type.String(),
});

export const TransitionPlanSchema = Type.Object({
  key: Type.String(),
  summary: Type.String(),
  type: Type.String(),
  from: Type.String(),
  target: Type.String(),
  status: Type.Union([Type.Literal('already'), Type.Literal('ready'), Type.Literal('unknown')]),
  path: Type.Array(PathStepSchema),
  note: Nullable(Type.String()),
});

export const TransitionResultSchema = Type.Object({
  key: Type.String(),
  ok: Type.Boolean(),
  from: Type.String(),
  to: Type.String(),
  hops: Type.Array(PathStepSchema),
  error: Nullable(Type.String()),
});

export const StartPlanSchema = Type.Object({
  key: Type.String(),
  summary: Type.String(),
  from: Type.String(),
  target: Type.String(),
  move: Type.Union([Type.Literal('ready'), Type.Literal('already'), Type.Literal('past'), Type.Literal('unknown')]),
  path: Type.Array(PathStepSchema),
  note: Nullable(Type.String()),
  branch: Type.Object({ name: Type.String(), base: Type.String(), repo: Nullable(Type.String()), automatic: Type.Boolean() }),
});

export const StartBody = Type.Object({
  /** Null = only move the ticket. */
  branch: Nullable(Type.Object({ name: Type.String({ minLength: 1, maxLength: 200 }), base: Type.String({ minLength: 1, maxLength: 200 }) })),
});

export const StartResultSchema = Type.Object({
  key: Type.String(),
  move: Nullable(TransitionResultSchema),
  branch: Nullable(
    Type.Object({
      name: Type.String(),
      base: Type.String(),
      status: Type.Union([Type.Literal('created'), Type.Literal('exists'), Type.Literal('manual'), Type.Literal('failed')]),
      url: Nullable(Type.String()),
      error: Nullable(Type.String()),
    }),
  ),
});

export const TransitionBody = Type.Object({
  keys: Type.Array(Type.String({ minLength: 1 }), { minItems: 1, maxItems: 200 }),
  target: Type.String({ minLength: 1 }),
});

export const CommentSchema = Type.Object({
  id: Type.String(),
  authorAccountId: Nullable(Type.String()),
  authorDisplayName: Type.String(),
  authorAvatarUrl: Nullable(Type.String()),
  created: Type.String(),
  updated: Type.String(),
  body: Type.Unknown(),
  text: Type.String(),
  mine: Type.Boolean(),
});

export const CommentBody = Type.Object({ text: Type.String({ minLength: 1, maxLength: 32_000 }) });

export const PersonSchema = Type.Object({ accountId: Type.String(), displayName: Type.String() });

export const BugHolderSchema = Type.Object({
  accountId: Type.String(),
  displayName: Type.String(),
  fromAt: Type.String(),
  toAt: Nullable(Type.String()),
});

export const BugRowSchema = Type.Object({
  key: Type.String(),
  summary: Type.String(),
  status: Nullable(Type.String()),
  statusCategory: Nullable(Type.String()),
  priority: Nullable(Type.String()),
  currentAssigneeAccountId: Nullable(Type.String()),
  currentAssigneeDisplayName: Nullable(Type.String()),
  heldBy: Type.Array(BugHolderSchema),
  jiraUpdatedAt: Nullable(Type.String()),
  jiraUrl: Type.String(),
});

export const BugsReportSchema = Type.Object({
  accountId: Nullable(Type.String()),
  people: Type.Array(PersonSchema),
  bugs: Type.Array(BugRowSchema),
});

export const TicketTimeRowSchema = Type.Object({
  key: Type.String(),
  summary: Type.String(),
  status: Nullable(Type.String()),
  statusCategory: Nullable(Type.String()),
  assigneeDisplayName: Nullable(Type.String()),
  inWindowMinutes: Type.Number(),
  outsideWindowMinutes: Type.Number(),
  byAuthor: Type.Array(Type.Object({ accountId: Type.String(), displayName: Type.String(), minutes: Type.Number() })),
  jiraUrl: Type.String(),
});

export const TicketTimeReportSchema = Type.Object({
  sprint: SprintSchema,
  window: Type.Object({ firstDay: Type.String(), lastDay: Type.String() }),
  authors: Type.Array(PersonSchema),
  totals: Type.Object({ inWindowMinutes: Type.Number(), outsideWindowMinutes: Type.Number() }),
  tickets: Type.Array(TicketTimeRowSchema),
});

export const ReminderSettingsSchema = Type.Object({
  enabled: Type.Boolean(),
  time: Type.String(),
  inApp: Type.Boolean(),
  slackWebhookUrl: Nullable(Type.String()),
  lastSentOn: Nullable(Type.String()),
});

export const ReminderPatchSchema = Type.Object({
  enabled: Type.Optional(Type.Boolean()),
  time: Type.Optional(Type.String({ pattern: '^([01]\\d|2[0-3]):[0-5]\\d$' })),
  inApp: Type.Optional(Type.Boolean()),
  slackWebhookUrl: Type.Optional(Nullable(Type.String())),
});

const ClockTime = Type.String({ pattern: '^([01]\\d|2[0-3]):[0-5]\\d$' });
const PunchKindSchema = Type.Union([Type.Literal('in'), Type.Literal('out')]);
const WorkWindowSchema = Type.Object({ start: Type.String(), end: Type.String() });
const WorkWindowsBody = Type.Array(Type.Object({ start: ClockTime, end: ClockTime }), { maxItems: 6 });

/** An empty list means no usual day: nothing is followed or announced. */
export const UsualDayBody = Type.Object({ windows: WorkWindowsBody, notify: Type.Boolean() });
/** Null goes back to the usual times. */
export const TodayWindowsBody = Type.Object({ windows: Nullable(WorkWindowsBody) });
/** `time` for a punch made earlier today; otherwise it is now. */
export const PunchBody = Type.Object({ kind: PunchKindSchema, time: Type.Optional(ClockTime) });

// ---- The time clock's own API (Settings → Time clock) --------------------------------------------

const ClockHeaderName = Type.String({ pattern: '^[A-Za-z0-9-]{1,80}$' });
const ClockHeaderSchema = Type.Object({ name: ClockHeaderName, value: Type.String({ maxLength: 1000 }) });
/** One request template; url, header values and body may use {{date}}, {{time}}, {{kind}}, {{token}} and {{env:KEY}}. */
export const ClockRequestSchema = Type.Object({
  method: Type.Union([Type.Literal('GET'), Type.Literal('POST'), Type.Literal('PUT')]),
  url: Type.String({ minLength: 1, maxLength: 500 }),
  headers: Type.Array(ClockHeaderSchema, { maxItems: 10 }),
  body: Nullable(Type.String({ maxLength: 4000 })),
});
const EnvKeyInput = Type.String({ pattern: '^[A-Z][A-Z0-9_]{0,63}$' });
export const ClockAuthSchema = Type.Union([
  Type.Object({ kind: Type.Literal('none') }),
  Type.Object({ kind: Type.Literal('apiKey'), header: ClockHeaderName, envKey: EnvKeyInput }),
  Type.Object({ kind: Type.Literal('bearer'), envKey: EnvKeyInput }),
  Type.Object({ kind: Type.Literal('cookie'), envKey: EnvKeyInput }),
  Type.Object({
    kind: Type.Literal('token'),
    request: ClockRequestSchema,
    /** Dot path to the token in the JSON answer; empty = the whole body. */
    tokenPath: Type.String({ maxLength: 200 }),
    lifetimeMinutes: Type.Integer({ minimum: 1, maximum: 1440 }),
  }),
]);
export const TimeClockConfigSchema = Type.Object({
  mode: Type.Union([Type.Literal('open'), Type.Literal('direct')]),
  auth: ClockAuthSchema,
  checkIn: Nullable(ClockRequestSchema),
  checkOut: Nullable(ClockRequestSchema),
});
export const TimeClockPutBody = Type.Object({ config: Nullable(TimeClockConfigSchema) });
export const TimeClockSettingsSchema = Type.Object({
  config: Nullable(TimeClockConfigSchema),
  /** The env names the templates mention, and whether each is set. */
  envKeys: Type.Array(Type.Object({ key: Type.String(), set: Type.Boolean() })),
});
const RenderedClockSchema = Type.Object({
  method: Type.String(),
  url: Type.String(),
  headers: Type.Array(Type.Object({ name: Type.String(), value: Type.String() })),
  body: Nullable(Type.String()),
});
/** The request as it would go out, secrets masked. */
export const ClockPreviewSchema = Type.Composite([
  RenderedClockSchema,
  Type.Object({
    kind: PunchKindSchema,
    missing: Type.Array(Type.String()),
    tokenStep: Nullable(RenderedClockSchema),
  }),
]);
export const ClockAttemptSchema = Type.Object({
  ok: Type.Boolean(),
  /** HTTP status; 0 when the clock could not be reached at all. */
  status: Type.Integer(),
  reason: Nullable(Type.String()),
  body: Nullable(Type.String()),
  ms: Type.Integer(),
});
export const ClockKindBody = Type.Object({ kind: PunchKindSchema });

export const WorkdaySchema = Type.Object({
  date: Type.String(),
  timeZone: Type.String(),
  now: Type.String(),
  /** The page where the punch itself is made; null when the team has none. */
  clockUrl: Nullable(Type.String()),
  /** Which punches Workberry sends to the clock itself; null = the buttons open `clockUrl`. */
  clockDirect: Nullable(Type.Object({ in: Type.Boolean(), out: Type.Boolean() })),
  usual: Type.Array(WorkWindowSchema),
  notify: Type.Boolean(),
  /** Today's windows; empty on a day off or before any are set up. */
  windows: Type.Array(WorkWindowSchema),
  /** Today differs from the usual day. */
  own: Type.Boolean(),
  off: Nullable(Type.Union([Type.Literal('leave'), Type.Literal('holiday'), Type.Literal('weekend')])),
  /** Half of today is off, which the usual windows do not know. */
  half: Type.Boolean(),
  day: Nullable(
    Type.Object({
      steps: Type.Array(
        Type.Object({
          kind: PunchKindSchema,
          time: Type.String(),
          state: Type.Union([Type.Literal('marked'), Type.Literal('assumed'), Type.Literal('due'), Type.Literal('planned')]),
        }),
      ),
      due: Nullable(Type.Object({ kind: PunchKindSchema, time: Type.String(), id: Type.String() })),
      working: Type.Boolean(),
      since: Nullable(Type.String()),
      sure: Type.Boolean(),
      workedMinutes: Type.Integer(),
      targetMinutes: Type.Integer(),
      finish: Nullable(Type.String()),
      spanMinutes: Nullable(Type.Integer()),
      over: Type.Boolean(),
    }),
  ),
  /** The last punch marked today, which can be taken back. */
  lastPunch: Nullable(Type.Object({ kind: PunchKindSchema, time: Type.String() })),
  /** What a phone is to announce in the coming week, soonest first; empty while that is off. */
  reminders: Type.Array(Type.Object({ at: Type.String(), date: Type.String(), time: Type.String(), kind: PunchKindSchema })),
});

/** A direct punch: how the clock answered and, when it took the punch, the day as marked. */
export const ClockPunchSchema = Type.Object({ workday: WorkdaySchema, attempt: ClockAttemptSchema });

export const PendingReminderSchema = Type.Object({
  date: Type.String(),
  due: Type.Boolean(),
  acknowledged: Type.Boolean(),
  loggedMinutes: Type.Number(),
  targetMinutes: Type.Number(),
  message: Nullable(Type.String()),
});

export const SpaceSchema = Type.Object({ id: Type.String(), key: Type.String(), name: Type.String(), url: Type.String() });

export const SpacePagesSchema = Type.Object({
  space: SpaceSchema,
  homePageId: Nullable(Type.String()),
  entries: Type.Array(
    Type.Object({
      id: Type.String(),
      kind: Type.Union([Type.Literal('page'), Type.Literal('folder')]),
      title: Type.String(),
      parentId: Nullable(Type.String()),
      depth: Type.Integer(),
      url: Type.String(),
      updatedAt: Nullable(Type.String()),
      updatedBy: Nullable(Type.String()),
    }),
  ),
  truncated: Type.Boolean(),
});

export const ConfluenceSettingsSchema = Type.Object({
  spaceId: Nullable(Type.String()),
  spaceKey: Nullable(Type.String()),
  spaceName: Nullable(Type.String()),
  parentPageId: Nullable(Type.String()),
  configured: Type.Boolean(),
});

export const ConfluencePatchSchema = Type.Object({
  spaceId: Type.Optional(Nullable(Type.String())),
  parentPageId: Type.Optional(Nullable(Type.String())),
});

export const PublishedPageSchema = Type.Object({
  pageId: Type.String(),
  title: Type.String(),
  url: Type.String(),
  version: Type.Integer(),
  created: Type.Boolean(),
});

export const ReportStatusSchema = Nullable(
  Type.Object({ pageId: Type.String(), title: Type.String(), url: Type.String(), version: Type.Integer(), publishedAt: Type.String() }),
);

export const FoundPageSchema = Type.Object({
  id: Type.String(),
  title: Type.String(),
  url: Type.String(),
  lastUpdated: Nullable(Type.String()),
});

export const LinkedPageSchema = Type.Object({
  title: Type.String(),
  url: Type.String(),
  space: Nullable(Type.String()),
  lastUpdated: Nullable(Type.String()),
  source: Type.Union([Type.Literal('link'), Type.Literal('search')]),
});

export const WebhookOutcomeSchema = Type.Object({
  event: Type.String(),
  applied: Type.Boolean(),
  reason: Nullable(Type.String()),
});

export const WebhookInfoSchema = Type.Object({
  configured: Type.Boolean(),
  url: Nullable(Type.String()),
  events: Type.Array(Type.String()),
  lastEventAt: Nullable(Type.String()),
  eventsLast24h: Type.Integer(),
});

// ---------------------------------------------------------------------------------------------
// Sign-in, teams, onboarding, devices

export const AuthConfigSchema = Type.Object({
  siteUrl: Type.String(),
  /** Email + API token sign-in is available (APP_SECRET is set). */
  tokenSignIn: Type.Boolean(),
  /** "Sign in with Atlassian" (OAuth 3LO) is configured. */
  oauth: Type.Boolean(),
  /** Requests without a session act as the env token owner (local single-user mode). */
  envUser: Type.Boolean(),
});

export const TokenSignInBody = Type.Object({
  siteUrl: Type.Optional(Type.String({ pattern: '^https://' })),
  email: Type.String({ minLength: 3, maxLength: 200 }),
  apiToken: Type.String({ minLength: 10, maxLength: 2000 }),
  /** `web` gets a cookie; `mobile` gets a bearer token in the body. */
  client: Type.Optional(Type.Union([Type.Literal('web'), Type.Literal('mobile')])),
});

export const TeamSummarySchema = Type.Object({
  id: Type.String(),
  name: Type.String(),
  projectKey: Nullable(Type.String()),
  role: Type.String(),
});

export const SignInResultSchema = Type.Object({
  accountId: Type.String(),
  displayName: Type.String(),
  teamId: Nullable(Type.String()),
  teams: Type.Array(TeamSummarySchema),
  /** Only for `client: mobile`; the web keeps its session in an HttpOnly cookie. */
  token: Nullable(Type.String()),
  expiresAt: Type.String(),
});

export const ConnectionInfoSchema = Type.Object({
  type: Type.Union([Type.Literal('token'), Type.Literal('oauth'), Type.Literal('env'), Type.Literal('none')]),
  siteUrl: Type.String(),
  createdAt: Nullable(Type.String()),
  expiresAt: Nullable(Type.String()),
});

export const MeSchemaV3 = Type.Object({
  accountId: Type.String(),
  displayName: Type.String(),
  avatarUrl: Nullable(Type.String()),
  role: Type.String(),
  timeZone: Type.String(),
  dailyTargetMinutes: Type.Integer(),
  siteUrl: Type.String(),
  teamId: Nullable(Type.String()),
  teamName: Nullable(Type.String()),
  teams: Type.Array(TeamSummarySchema),
  /** Whether they finished the setup guide of this team; false without a team. */
  onboarded: Type.Boolean(),
  /** `cookie`, `bearer` or `env`. */
  auth: Type.String(),
  connection: ConnectionInfoSchema,
});

export const SetupReportSchema = Type.Object({
  ready: Type.Boolean(),
  /** What the env file still needs, in the order to do it. Empty once the server runs. */
  steps: Type.Array(
    Type.Object({
      id: Type.Union([Type.Literal('file'), Type.Literal('jira'), Type.Literal('database'), Type.Literal('other')]),
      state: Type.Union([Type.Literal('done'), Type.Literal('missing'), Type.Literal('wrong')]),
      missing: Type.Array(Type.String()),
      problem: Nullable(Type.String()),
    }),
  ),
});

export const ExtraSchema = Type.Object({
  id: Type.Union([Type.Literal('github'), Type.Literal('oauth'), Type.Literal('webhooks')]),
  on: Type.Boolean(),
  /** Names of the settings still to add to the env file. */
  missing: Type.Array(Type.String()),
});

export const ProjectOptionSchema = Type.Object({
  id: Type.String(),
  key: Type.String(),
  name: Type.String(),
  avatarUrl: Nullable(Type.String()),
});

export const BoardOptionSchema = Type.Object({
  id: Type.Integer(),
  name: Type.String(),
  /** Jira's `scrum` or `kanban`, or `simple` for a team-managed board, which may have sprints or not. */
  kind: Type.String(),
});

export const StartStatusesSchema = Type.Object({ statuses: Type.Array(Type.String()), suggested: Nullable(Type.String()) });

export const CreateTeamBody = Type.Object({
  name: Type.String({ minLength: 2, maxLength: 60 }),
  projectKey: Type.String({ minLength: 2, maxLength: 20 }),
  boardId: Type.Optional(Type.Integer()),
  timeZone: Type.Optional(Type.String({ maxLength: 64 })),
  dailyTargetMinutes: Type.Optional(Type.Integer({ minimum: 60, maximum: 1440 })),
  weekendDays: Type.Optional(WeekendDaysInput),
  minutesPerPoint: Type.Optional(MinutesPerPointInput),
  startStatus: Type.Optional(StartStatusInput),
});

export const CreatedTeamSchema = Type.Object({
  id: Type.String(),
  name: Type.String(),
  projectKey: Type.String(),
  boardId: Nullable(Type.Integer()),
  timeZone: Type.String(),
  dailyTargetMinutes: Type.Integer(),
  usesSprints: Type.Boolean(),
  role: Type.Literal('lead'),
  syncStarted: Type.Boolean(),
});

export const DeviceBody = Type.Object({
  pushToken: Type.String({ minLength: 10, maxLength: 200 }),
  platform: Type.Optional(Type.Union([Type.Literal('ios'), Type.Literal('android'), Type.Literal('web')])),
  name: Type.Optional(Type.String({ maxLength: 80 })),
});

// ---------------------------------------------------------------------------------------------
// Planning: core team, time off, sprint capacity, timeline, hierarchy

const DateString = Type.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' });
const TimeOffKindSchema = Type.Union([Type.Literal('leave'), Type.Literal('half')]);

export const CoreTeamBody = Type.Object({
  members: Type.Array(
    Type.Object({
      accountId: Type.String({ minLength: 1 }),
      job: JobSchema,
      color: Type.Optional(Type.String({ minLength: 1 })),
    }),
    { maxItems: CORE_TEAM_LIMIT },
  ),
});

export const PlanSprintSchema = Type.Object({
  id: Type.Integer(),
  name: Type.String(),
  state: Type.String(),
  goal: Nullable(Type.String()),
  startDate: Nullable(Type.String()),
  endDate: Nullable(Type.String()),
  datesFrom: Nullable(Type.Union([Type.Literal('jira'), Type.Literal('planned'), Type.Literal('suggested')])),
});

/** While no sprint is running: what ended, and what comes next. */
export const BetweenSprintsSchema = Type.Object({
  last: Nullable(Type.Composite([PlanSprintSchema, Type.Object({ leftOver: Type.Integer(), myLeftOver: Type.Integer() })])),
  next: Nullable(Type.Composite([PlanSprintSchema, Type.Object({ tickets: Type.Integer(), mine: Type.Integer(), unassigned: Type.Integer(), withoutPoints: Type.Integer() })])),
});

export const SprintDatesBody = Type.Object({ dates: Nullable(Type.Object({ startDate: DateString, endDate: DateString })) });

export const TimeOffDaySchema = Type.Object({
  accountId: Type.String(),
  date: Type.String(),
  kind: TimeOffKindSchema,
  reason: Nullable(Type.String()),
  /** `calendar` was read from the person's calendar link; `manual` was set in Workberry and wins. */
  source: Type.Union([Type.Literal('manual'), Type.Literal('calendar')]),
});

export const TimeOffBody = Type.Object({
  accountId: Type.String({ minLength: 1 }),
  from: DateString,
  to: DateString,
  kind: Type.Union([Type.Literal('leave'), Type.Literal('half'), Type.Literal('none')]),
  reason: Type.Optional(Type.String({ maxLength: 120 })),
  /** The leave being changed; its days are cleared first. */
  replaces: Type.Optional(Type.Object({ from: DateString, to: DateString })),
});

export const CalendarFeedSchema = Type.Object({
  id: Type.Integer(),
  /** Null for the team's holidays. */
  accountId: Nullable(Type.String()),
  host: Type.String(),
  /** Why the last check failed; null while it works. */
  error: Nullable(Type.String()),
  checkedAt: Nullable(Type.String()),
  okAt: Nullable(Type.String()),
  daysAhead: Type.Integer(),
});

export const CalendarFeedsSchema = Type.Object({
  /** False when the API has no APP_SECRET to encrypt links with. */
  available: Type.Boolean(),
  feeds: Type.Array(CalendarFeedSchema),
});

export const CalendarFeedBody = Type.Object({
  accountId: Nullable(Type.String({ minLength: 1 })),
  url: Type.String({ minLength: 1, maxLength: 2000 }),
});

export const CalendarPreviewSchema = Type.Object({
  host: Type.String(),
  days: Type.Array(
    Type.Object({
      date: Type.String(),
      kind: Type.Union([Type.Literal('off'), Type.Literal('half')]),
      note: Nullable(Type.String()),
    }),
  ),
});

export const PlanIssueSchema = Type.Object({
  id: Type.String(),
  key: Type.String(),
  summary: Type.String(),
  type: Nullable(Type.String()),
  typeIconUrl: Nullable(Type.String()),
  status: Nullable(Type.String()),
  statusCategory: Nullable(Type.String()),
  assigneeAccountId: Nullable(Type.String()),
  assigneeDisplayName: Nullable(Type.String()),
  priority: Nullable(Type.String()),
  sprintIds: Type.Array(Type.Integer()),
  parentKey: Nullable(Type.String()),
  hierarchyLevel: Type.Integer(),
  storyPoints: Nullable(Type.Number()),
  pointsMinutes: Nullable(Type.Number()),
  estimateMinutes: Nullable(Type.Number()),
  startDate: Nullable(Type.String()),
  dueDate: Nullable(Type.String()),
  doneOn: Nullable(Type.String()),
  loggedMinutes: Type.Number(),
  jiraUrl: Type.String(),
});

export const PlanFieldsBody = Type.Object({
  dueDate: Type.Optional(Nullable(DateString)),
  startDate: Type.Optional(Nullable(DateString)),
  storyPoints: Type.Optional(NullableNumberInput({ minimum: 0, maximum: 1000 })),
});

export const PlanSchema = Type.Object({
  today: Type.String(),
  timeZone: Type.String(),
  dailyTargetMinutes: Type.Integer(),
  weekendDays: Type.Array(Type.Integer()),
  minutesPerPoint: Type.Integer(),
  /** False: `sprints` are weeks. */
  usesSprints: Type.Boolean(),
  sprint: Nullable(PlanSprintSchema),
  sprints: Type.Array(PlanSprintSchema),
  people: Type.Array(
    Type.Object({
      accountId: Type.String(),
      displayName: Type.String(),
      avatarUrl: Nullable(Type.String()),
      job: JobSchema,
      color: Nullable(Type.String()),
      dailyTargetMinutes: Type.Integer(),
      me: Type.Boolean(),
    }),
  ),
  calendar: Type.Array(CalendarDaySchema),
  timeOff: Type.Array(TimeOffDaySchema),
  issues: Type.Array(PlanIssueSchema),
  logged: Type.Array(Type.Object({ accountId: Type.String(), date: Type.String(), minutes: Type.Number() })),
});
