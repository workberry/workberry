import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import { parseDuration, DurationParseError } from '@workberry/core';
import { teamMembers, users } from '@workberry/db';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { AppCore } from '../context';
import { connectionInfo } from '../services/connections';
import { teamsOf } from '../services/auth';
import { registerAuthRoutes } from './auth';
import {
  currentSprint,
  listCalendar,
  listSprints,
  setCalendarDay,
  sprintDto,
  sprintGrid,
  userTarget,
} from '../services/capacity';
import { dayHints } from '../services/dayHints';
import { badRequest } from '../services/errors';
import {
  dayWorklogs,
  issueDetail,
  listIssueWorklogs,
  listIssues,
  mySummary,
  type IssueView,
} from '../services/queries';
import { assertNotLogged, markLogged } from '../services/meetings';
import { runSync, syncStatus } from '../services/sync';
import { getSettings, listMembers, requireLead, updateMember, updateSettings } from '../services/team';
import { editWork, logWork, removeWork, type LogWorkInput } from '../services/worklogs';
import { registerMeetingRoutes } from './meetings';
import { registerWorkRoutes } from './work';
import { registerPlanningRoutes } from './planning';
import {
  CalendarDaySchema,
  CreateWorkBody,
  DateParams,
  DayHintsSchema,
  DayWorklogSchema,
  EditWorkBody,
  IssueSchema,
  MeSchemaV3,
  MemberPatchSchema,
  MemberSchema,
  Nullable,
  SettingsPatchSchema,
  SettingsSchema,
  SprintGridSchema,
  SprintSchema,
  SummarySchema,
  SyncResultSchema,
  SyncStatusSchema,
  WorklogSchema,
  WriteResultSchema,
} from './schemas';

const IssueKeyParams = Type.Object({ key: Type.String({ pattern: '^[A-Za-z][A-Za-z0-9_]*-\\d+$' }) });
const WorklogParams = Type.Intersect([IssueKeyParams, Type.Object({ id: Type.String() })]);

function toLogInput(body: {
  duration?: string;
  timeSpentSeconds?: number;
  date?: string;
  time?: string;
  comment?: string;
}): Partial<LogWorkInput> {
  let seconds = body.timeSpentSeconds;
  if (seconds === undefined && body.duration !== undefined) {
    try {
      seconds = parseDuration(body.duration);
    } catch (error) {
      if (error instanceof DurationParseError) throw badRequest(error.message);
      throw error;
    }
  }
  const out: Partial<LogWorkInput> = {};
  if (seconds !== undefined) out.timeSpentSeconds = seconds;
  if (body.date !== undefined) out.date = body.date;
  if (body.time !== undefined) out.time = body.time;
  if (body.comment !== undefined) out.comment = body.comment;
  return out;
}

export function registerRoutes(fastify: FastifyInstance, core: AppCore): void {
  const app = fastify.withTypeProvider<TypeBoxTypeProvider>();

  app.get(
    '/health',
    { config: { public: true }, schema: { tags: ['system'], response: { 200: Type.Object({ status: Type.Literal('ok'), uptimeSeconds: Type.Integer() }) } } },
    async () => ({ status: 'ok' as const, uptimeSeconds: Math.round(process.uptime()) }),
  );

  app.get('/me', { config: { teamOptional: true }, schema: { tags: ['me'], response: { 200: MeSchemaV3 } } }, async (request) => {
    const ctx = request.ctx;
    const userId = ctx.currentUserId;
    const [user] = await ctx.db.select().from(users).where(eq(users.id, userId));
    const teams = await teamsOf(core, userId);
    const current = teams.find((t) => t.id === ctx.teamId) ?? null;
    const target = ctx.teamId
      ? await userTarget(request.ctx, userId)
      : { timeZone: user?.timeZone ?? core.env.TEAM_TIMEZONE, dailyTargetMinutes: core.env.DAILY_TARGET_MINUTES };
    const [membership] = ctx.teamId
      ? await ctx.db
          .select({ role: teamMembers.role, onboardedAt: teamMembers.onboardedAt })
          .from(teamMembers)
          .where(and(eq(teamMembers.userId, userId), eq(teamMembers.teamId, ctx.teamId)))
      : [];
    return {
      accountId: userId,
      displayName: user?.displayName ?? userId,
      avatarUrl: user?.avatarUrl ?? null,
      role: membership?.role ?? 'developer',
      timeZone: target.timeZone,
      dailyTargetMinutes: target.dailyTargetMinutes,
      siteUrl: core.env.JIRA_SITE_URL,
      teamId: ctx.teamId || null,
      teamName: current?.name ?? null,
      teams: teams.map((t) => ({ id: t.id, name: t.name, projectKey: t.projectKey, role: t.role })),
      onboarded: Boolean(membership?.onboardedAt),
      auth: request.auth.kind,
      connection: await connectionInfo(core, userId),
    };
  });

  app.get(
    '/me/summary',
    {
      schema: {
        tags: ['me'],
        querystring: Type.Object({ date: Type.Optional(Type.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' })) }),
        response: { 200: SummarySchema },
      },
    },
    async (request) => mySummary(request.ctx, request.query.date),
  );

  app.get(
    '/me/days/:date/worklogs',
    { schema: { tags: ['me'], params: DateParams, response: { 200: Type.Array(DayWorklogSchema) } } },
    async (request) => dayWorklogs(request.ctx, request.params.date),
  );

  app.get(
    '/me/days/:date/hints',
    { schema: { tags: ['me'], params: DateParams, response: { 200: DayHintsSchema } } },
    async (request) => dayHints(request.ctx, request.params.date),
  );

  app.get(
    '/sprints',
    { schema: { tags: ['sprints'], response: { 200: Type.Object({ current: Nullable(SprintSchema), sprints: Type.Array(SprintSchema) }) } } },
    async (request) => {
      const current = await currentSprint(request.ctx);
      return { current: current ? sprintDto(current) : null, sprints: await listSprints(request.ctx) };
    },
  );

  app.get(
    '/sprints/:id/grid',
    { schema: { tags: ['sprints'], params: Type.Object({ id: Type.Integer() }), response: { 200: SprintGridSchema } } },
    async (request) => sprintGrid(request.ctx, request.params.id),
  );

  app.get(
    '/issues',
    {
      schema: {
        tags: ['issues'],
        querystring: Type.Object({
          view: Type.Union(
            [Type.Literal('my-sprint'), Type.Literal('my-open'), Type.Literal('team-sprint'), Type.Literal('search')],
            { default: 'my-sprint' },
          ),
          sprintId: Type.Optional(Type.Integer()),
          q: Type.Optional(Type.String()),
          status: Type.Optional(Type.String()),
          type: Type.Optional(Type.String()),
          assignee: Type.Optional(Type.String()),
          limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 1000 })),
        }),
        response: { 200: Type.Object({ sprint: Nullable(SprintSchema), issues: Type.Array(IssueSchema) }) },
      },
    },
    async (request) => {
      const { view, ...rest } = request.query;
      const params: Parameters<typeof listIssues>[1] = { view: view as IssueView };
      if (rest.sprintId !== undefined) params.sprintId = rest.sprintId;
      if (rest.q !== undefined) params.q = rest.q;
      if (rest.status !== undefined) params.status = rest.status;
      if (rest.type !== undefined) params.type = rest.type;
      if (rest.assignee !== undefined) params.assignee = rest.assignee;
      if (rest.limit !== undefined) params.limit = rest.limit;
      return listIssues(request.ctx, params);
    },
  );

  app.get(
    '/issues/:key',
    {
      schema: {
        tags: ['issues'],
        params: IssueKeyParams,
        response: {
          200: Type.Object({
            issue: IssueSchema,
            descriptionText: Type.String(),
            sprint: Nullable(SprintSchema),
            worklogs: Type.Array(WorklogSchema),
          }),
        },
      },
    },
    async (request) => issueDetail(request.ctx, request.params.key),
  );

  app.get(
    '/issues/:key/worklogs',
    { schema: { tags: ['worklogs'], params: IssueKeyParams, response: { 200: Type.Array(WorklogSchema) } } },
    async (request) => listIssueWorklogs(request.ctx, request.params.key),
  );

  app.post(
    '/issues/:key/worklogs',
    { schema: { tags: ['worklogs'], params: IssueKeyParams, body: CreateWorkBody, response: { 201: WriteResultSchema } } },
    async (request, reply) => {
      const input = toLogInput(request.body);
      if (input.timeSpentSeconds === undefined) throw badRequest('Give a duration such as 2h, 1h 30m or 1.5');
      const { meetingId } = request.body;
      if (meetingId) await assertNotLogged(request.ctx, meetingId);
      const result = await logWork(request.ctx, request.params.key, {
        timeSpentSeconds: input.timeSpentSeconds,
        date: request.body.date,
        time: request.body.time,
        ...(input.comment !== undefined ? { comment: input.comment } : {}),
      });
      // The entry is in Jira by now, so nothing here may turn it into a failure.
      if (meetingId) await markLogged(request.ctx, meetingId, result.worklog.id).catch((error: unknown) => request.log.error({ err: error }, 'meeting not marked as logged'));
      reply.code(201);
      return result;
    },
  );

  app.put(
    '/issues/:key/worklogs/:id',
    { schema: { tags: ['worklogs'], params: WorklogParams, body: EditWorkBody, response: { 200: WriteResultSchema } } },
    async (request) => editWork(request.ctx, request.params.key, request.params.id, toLogInput(request.body)),
  );

  app.delete(
    '/issues/:key/worklogs/:id',
    { schema: { tags: ['worklogs'], params: WorklogParams, response: { 204: Type.Null() } } },
    async (request, reply) => {
      await removeWork(request.ctx, request.params.key, request.params.id);
      reply.code(204);
      return null;
    },
  );

  app.get('/team/members', { schema: { tags: ['team'], response: { 200: Type.Array(MemberSchema) } } }, async (request) =>
    listMembers(request.ctx),
  );

  app.put(
    '/team/members/:accountId',
    {
      schema: {
        tags: ['team'],
        params: Type.Object({ accountId: Type.String() }),
        body: MemberPatchSchema,
        response: { 200: MemberSchema },
      },
    },
    async (request) => updateMember(request.ctx, request.params.accountId, request.body),
  );

  app.get(
    '/team/calendar',
    {
      schema: {
        tags: ['team'],
        querystring: Type.Object({ from: Type.Optional(Type.String()), to: Type.Optional(Type.String()) }),
        response: { 200: Type.Array(CalendarDaySchema) },
      },
    },
    async (request) => listCalendar(request.ctx, request.query.from, request.query.to),
  );

  app.put(
    '/team/calendar/:date',
    {
      schema: {
        tags: ['team'],
        params: DateParams,
        body: Type.Object({
          kind: Type.Union([Type.Literal('full'), Type.Literal('half'), Type.Literal('holiday')]),
          note: Type.Optional(Type.String({ maxLength: 200 })),
        }),
        response: { 200: CalendarDaySchema },
      },
    },
    async (request) => {
      await requireLead(request.ctx, 'change the calendar');
      return setCalendarDay(request.ctx, request.params.date, request.body.kind, request.body.note);
    },
  );

  app.get('/settings', { schema: { tags: ['team'], response: { 200: SettingsSchema } } }, async (request) => getSettings(request.ctx));

  app.put(
    '/settings',
    { schema: { tags: ['team'], body: SettingsPatchSchema, response: { 200: SettingsSchema } } },
    async (request) => updateSettings(request.ctx, request.body),
  );

  app.get('/sync/status', { schema: { tags: ['sync'], response: { 200: SyncStatusSchema } } }, async (request) => syncStatus(request.ctx));

  app.post(
    '/sync/refresh',
    {
      schema: {
        tags: ['sync'],
        querystring: Type.Object({ full: Type.Optional(Type.Boolean({ default: false })) }),
        response: { 200: SyncResultSchema },
      },
    },
    async (request) => runSync(request.ctx, request.query.full ? 'full' : 'incremental'),
  );

  registerWorkRoutes(fastify, core);
  registerAuthRoutes(fastify, core);
  registerPlanningRoutes(fastify);
  registerMeetingRoutes(fastify);

  app.get('/openapi.json', { config: { public: true }, schema: { hide: true } }, async () => fastify.swagger());
}
