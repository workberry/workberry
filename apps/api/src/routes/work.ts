/** Transitions, comments, reports, reminders, export, Confluence, webhooks. */
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import { syncRuns } from '@workberry/db';
import { and, desc, eq, gte, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { DEFAULT_TEAM_ID, type AppCore } from '../context';
import { listAllTeams, teamContext } from '../services/connections';
import { sprintGrid } from '../services/capacity';
import { listComments, postComment } from '../services/comments';
import {
  getConfluenceSettings,
  issuePages,
  listSpaces,
  publishSprintReport,
  searchPages,
  spacePages,
  sprintReportStatus,
  updateConfluenceSettings,
} from '../services/confluence';
import { forbidden } from '../services/errors';
import { gridCsv, gridCsvFilename } from '../services/export';
import { acknowledgeReminder, getReminder, pendingReminder, testSlackReminder, updateReminder } from '../services/reminders';
import { bugsByPerson, sprintTicketTime } from '../services/reports';
import { planStart, startWork } from '../services/start';
import { requireLead } from '../services/team';
import { executeTransitions, knownStatuses, planTransitions } from '../services/transitions';
import { handleJiraWebhook, type JiraWebhookPayload } from '../services/webhooks';
import {
  BugsReportSchema,
  CommentBody,
  CommentSchema,
  ConfluencePatchSchema,
  ConfluenceSettingsSchema,
  FoundPageSchema,
  LinkedPageSchema,
  PendingReminderSchema,
  PublishedPageSchema,
  ReminderPatchSchema,
  ReminderSettingsSchema,
  ReportStatusSchema,
  SpacePagesSchema,
  SpaceSchema,
  StartBody,
  StartPlanSchema,
  StartResultSchema,
  TicketTimeReportSchema,
  TransitionBody,
  TransitionPlanSchema,
  TransitionResultSchema,
  WebhookInfoSchema,
  WebhookOutcomeSchema,
} from './schemas';

const WEBHOOK_EVENTS = ['worklog_created', 'worklog_updated', 'worklog_deleted', 'jira:issue_created', 'jira:issue_updated', 'jira:issue_deleted'];

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function registerWorkRoutes(fastify: FastifyInstance, core: AppCore): void {
  const app = fastify.withTypeProvider<TypeBoxTypeProvider>();
  const keyParams = Type.Object({ key: Type.String() });
  const sprintParams = Type.Object({ id: Type.Integer() });

  // ---- Transitions -----------------------------------------------------------------------

  app.get(
    '/transitions/statuses',
    {
      schema: {
        tags: ['transitions'],
        querystring: Type.Object({ keys: Type.Optional(Type.String({ description: 'Comma-separated issue keys' })) }),
        response: { 200: Type.Array(Type.String()) },
      },
    },
    async (request) => knownStatuses(request.ctx, request.query.keys?.split(',').map((k) => k.trim()).filter(Boolean)),
  );

  app.post(
    '/transitions/plan',
    { schema: { tags: ['transitions'], body: TransitionBody, response: { 200: Type.Array(TransitionPlanSchema) } } },
    async (request) => planTransitions(request.ctx, request.body.keys, request.body.target),
  );

  app.post(
    '/transitions/execute',
    { schema: { tags: ['transitions'], body: TransitionBody, response: { 200: Type.Array(TransitionResultSchema) } } },
    async (request) => executeTransitions(request.ctx, request.body.keys, request.body.target),
  );

  // ---- Start work: the move to In Progress and the branch ------------------------------------

  app.get(
    '/issues/:key/start',
    { schema: { tags: ['transitions'], params: keyParams, response: { 200: StartPlanSchema } } },
    async (request) => planStart(request.ctx, request.params.key),
  );

  app.post(
    '/issues/:key/start',
    { schema: { tags: ['transitions'], params: keyParams, body: StartBody, response: { 200: StartResultSchema } } },
    async (request) => startWork(request.ctx, request.params.key, request.body.branch),
  );

  // ---- Comments ---------------------------------------------------------------------------

  app.get(
    '/issues/:key/comments',
    { schema: { tags: ['issues'], params: keyParams, response: { 200: Type.Array(CommentSchema) } } },
    async (request) => listComments(request.ctx, request.params.key),
  );

  app.post(
    '/issues/:key/comments',
    { schema: { tags: ['issues'], params: keyParams, body: CommentBody, response: { 201: CommentSchema } } },
    async (request, reply) => {
      const created = await postComment(request.ctx, request.params.key, request.body.text);
      return reply.code(201).send(created);
    },
  );

  // ---- Pages linked to a ticket -------------------------------------------------------------

  app.get(
    '/issues/:key/pages',
    { schema: { tags: ['issues'], params: keyParams, response: { 200: Type.Array(LinkedPageSchema) } } },
    async (request) => issuePages(request.ctx, request.params.key),
  );

  // ---- Reports ------------------------------------------------------------------------------

  app.get(
    '/reports/bugs',
    {
      schema: {
        tags: ['reports'],
        querystring: Type.Object({ accountId: Type.Optional(Type.String()) }),
        response: { 200: BugsReportSchema },
      },
    },
    async (request) => bugsByPerson(request.ctx, request.query.accountId),
  );

  app.get(
    '/reports/sprints/:id/tickets',
    { schema: { tags: ['reports'], params: sprintParams, response: { 200: TicketTimeReportSchema } } },
    async (request) => sprintTicketTime(request.ctx, request.params.id),
  );

  // ---- Export -----------------------------------------------------------------------------

  app.get(
    '/sprints/:id/grid.csv',
    {
      schema: {
        tags: ['sprints'],
        params: sprintParams,
        produces: ['text/csv'],
        response: { 200: Type.String({ description: 'CSV, one row per person plus a Team row' }) },
      },
    },
    async (request, reply) => {
      const data = await sprintGrid(request.ctx, request.params.id);
      return reply
        .header('content-type', 'text/csv; charset=utf-8')
        .header('content-disposition', `attachment; filename="${gridCsvFilename(data.sprint.name)}"`)
        .send(gridCsv(data));
    },
  );

  // ---- Reminders --------------------------------------------------------------------------

  app.get('/me/reminders', { schema: { tags: ['me'], response: { 200: ReminderSettingsSchema } } }, async (request) => getReminder(request.ctx));

  app.put(
    '/me/reminders',
    { schema: { tags: ['me'], body: ReminderPatchSchema, response: { 200: ReminderSettingsSchema } } },
    async (request) => updateReminder(request.ctx, request.body),
  );

  app.get('/me/reminders/pending', { schema: { tags: ['me'], response: { 200: PendingReminderSchema } } }, async (request) => pendingReminder(request.ctx));

  app.post(
    '/me/reminders/ack',
    { schema: { tags: ['me'], response: { 204: Type.Null() } } },
    async (request, reply) => {
      await acknowledgeReminder(request.ctx);
      return reply.code(204).send(null);
    },
  );

  app.post(
    '/me/reminders/test-slack',
    { schema: { tags: ['me'], response: { 204: Type.Null() } } },
    async (request, reply) => {
      await testSlackReminder(request.ctx);
      return reply.code(204).send(null);
    },
  );

  // ---- Confluence --------------------------------------------------------------------

  app.get('/confluence/spaces', { schema: { tags: ['confluence'], response: { 200: Type.Array(SpaceSchema) } } }, async (request) => listSpaces(request.ctx));

  app.get(
    '/confluence/spaces/:id/pages',
    { schema: { tags: ['confluence'], params: Type.Object({ id: Type.String({ pattern: '^[0-9]+$' }) }), response: { 200: SpacePagesSchema } } },
    async (request) => spacePages(request.ctx, request.params.id),
  );

  app.get(
    '/confluence/search',
    { schema: { tags: ['confluence'], querystring: Type.Object({ q: Type.String({ minLength: 1, maxLength: 100 }) }), response: { 200: Type.Array(FoundPageSchema) } } },
    async (request) => searchPages(request.ctx, request.query.q),
  );

  app.get(
    '/confluence/settings',
    { schema: { tags: ['confluence'], response: { 200: ConfluenceSettingsSchema } } },
    async (request) => getConfluenceSettings(request.ctx),
  );

  app.put(
    '/confluence/settings',
    { schema: { tags: ['confluence'], body: ConfluencePatchSchema, response: { 200: ConfluenceSettingsSchema } } },
    async (request) => {
      await requireLead(request.ctx, 'change where Confluence pages go');
      return updateConfluenceSettings(request.ctx, request.body);
    },
  );

  app.get(
    '/sprints/:id/report',
    { schema: { tags: ['confluence'], params: sprintParams, response: { 200: ReportStatusSchema } } },
    async (request) => sprintReportStatus(request.ctx, request.params.id),
  );

  app.post(
    '/sprints/:id/report',
    { schema: { tags: ['confluence'], params: sprintParams, response: { 200: PublishedPageSchema } } },
    async (request) => publishSprintReport(request.ctx, request.params.id),
  );

  // ---- Webhooks ---------------------------------------------------------------------------

  app.get('/webhooks/jira', { schema: { tags: ['sync'], response: { 200: WebhookInfoSchema } } }, async (request) => {
    const ctx = request.ctx;
    const secret = ctx.env.JIRA_WEBHOOK_SECRET;
    const since = new Date(ctx.now().getTime() - 24 * 3600_000);
    const [last] = await ctx.db
      .select({ at: syncRuns.startedAt })
      .from(syncRuns)
      .where(and(eq(syncRuns.kind, 'webhook'), eq(syncRuns.teamId, ctx.teamId)))
      .orderBy(desc(syncRuns.id))
      .limit(1);
    const [count] = await ctx.db
      .select({ n: sql<number>`count(*)::int` })
      .from(syncRuns)
      .where(and(eq(syncRuns.kind, 'webhook'), eq(syncRuns.teamId, ctx.teamId), gte(syncRuns.startedAt, since)));
    return {
      configured: Boolean(secret),
      url: secret && ctx.env.PUBLIC_URL ? `${ctx.env.PUBLIC_URL.replace(/\/+$/, '')}/api/v1/webhooks/jira?team=${encodeURIComponent(ctx.teamId)}&secret=<JIRA_WEBHOOK_SECRET>` : null,
      events: WEBHOOK_EVENTS,
      lastEventAt: last?.at.toISOString() ?? null,
      eventsLast24h: count?.n ?? 0,
    };
  });

  app.post(
    '/webhooks/jira',
    {
      config: { public: true, rateLimit: false },
      schema: {
        tags: ['sync'],
        querystring: Type.Object({ secret: Type.Optional(Type.String()), team: Type.Optional(Type.String()) }),
        body: Type.Unknown(),
        response: { 200: WebhookOutcomeSchema },
      },
    },
    async (request) => {
      const expected = core.env.JIRA_WEBHOOK_SECRET;
      if (!expected) throw forbidden('Webhooks are not enabled: set JIRA_WEBHOOK_SECRET');
      if (!request.query.secret || !timingSafeEqual(request.query.secret, expected)) throw forbidden('Bad webhook secret');
      const body = request.body;
      if (!body || typeof body !== 'object') return { event: 'unknown', applied: false, reason: 'body is not an object' };
      // Webhooks carry no session: they run with the team's sync credential.
      const teamId = request.query.team ?? (await listAllTeams(core)).find((t) => t.id === DEFAULT_TEAM_ID)?.id ?? (await listAllTeams(core))[0]?.id;
      if (!teamId) return { event: 'unknown', applied: false, reason: 'no team exists yet' };
      return handleJiraWebhook(await teamContext(core, teamId), body as JiraWebhookPayload);
    },
  );
}
