/** Core team, time off, sprint capacity and ticket dates: what the planning screens read and change. */
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context';
import { connectFeed, disconnectFeed, listFeeds, previewFeed, syncFeeds } from '../services/calendarFeeds';
import { listTimeOff } from '../services/capacity';
import { betweenSprints, getPlan, setSprintDates, setTimeOff, updatePlanFields } from '../services/planning';
import { setCoreTeam } from '../services/team';
import { clockPunch, previewClock, saveTimeClock, testClock, timeClockSettings } from '../services/timeclock';
import { getWorkday, markPunch, setTodayWindows, setUsualDay, undoPunch } from '../services/workday';
import {
  BetweenSprintsSchema,
  ClockAttemptSchema,
  ClockKindBody,
  ClockPreviewSchema,
  ClockPunchSchema,
  CalendarFeedBody,
  CalendarFeedSchema,
  CalendarFeedsSchema,
  CalendarPreviewSchema,
  CoreTeamBody,
  MemberSchema,
  Nullable,
  PlanFieldsBody,
  PlanIssueSchema,
  PlanSchema,
  PlanSprintSchema,
  PunchBody,
  SprintDatesBody,
  TimeClockPutBody,
  TimeClockSettingsSchema,
  TimeOffBody,
  TimeOffDaySchema,
  TodayWindowsBody,
  UsualDayBody,
  WorkdaySchema,
} from './schemas';

export function registerPlanningRoutes(fastify: FastifyInstance): void {
  const app = fastify.withTypeProvider<TypeBoxTypeProvider>();

  app.get(
    '/plan',
    { schema: { tags: ['planning'], querystring: Type.Object({ sprintId: Type.Optional(Type.Integer()) }), response: { 200: PlanSchema } } },
    async (request) => getPlan(request.ctx, request.query.sprintId),
  );

  // ---- Work times: when to check in and out. Always the caller's own ------------------------------

  app.get('/me/workday', { schema: { tags: ['me'], response: { 200: WorkdaySchema } } }, async (request) => getWorkday(request.ctx));

  app.put('/me/workday/usual', { schema: { tags: ['me'], body: UsualDayBody, response: { 200: WorkdaySchema } } }, async (request) => setUsualDay(request.ctx, request.body));

  app.put('/me/workday/today', { schema: { tags: ['me'], body: TodayWindowsBody, response: { 200: WorkdaySchema } } }, async (request) => setTodayWindows(request.ctx, request.body.windows));

  app.post('/me/workday/punches', { schema: { tags: ['me'], body: PunchBody, response: { 200: WorkdaySchema } } }, async (request) => markPunch(request.ctx, request.body.kind, request.body.time));

  app.delete('/me/workday/punches/last', { schema: { tags: ['me'], response: { 200: WorkdaySchema } } }, async (request) => undoPunch(request.ctx));

  // ---- The time clock's own API: set up by a lead, punched by a button press -----------------------

  app.post(
    '/me/workday/clock',
    { schema: { tags: ['me'], body: ClockKindBody, response: { 200: ClockPunchSchema } } },
    async (request) => clockPunch(request.ctx, request.body.kind),
  );

  app.get('/team/timeclock', { schema: { tags: ['team'], response: { 200: TimeClockSettingsSchema } } }, async (request) => timeClockSettings(request.ctx));

  app.put(
    '/team/timeclock',
    { schema: { tags: ['team'], body: TimeClockPutBody, response: { 200: TimeClockSettingsSchema } } },
    async (request) => saveTimeClock(request.ctx, request.body.config),
  );

  app.get(
    '/team/timeclock/preview',
    { schema: { tags: ['team'], querystring: ClockKindBody, response: { 200: ClockPreviewSchema } } },
    async (request) => previewClock(request.ctx, request.query.kind),
  );

  app.post(
    '/team/timeclock/test',
    { schema: { tags: ['team'], body: ClockKindBody, response: { 200: ClockAttemptSchema } } },
    async (request) => testClock(request.ctx, request.body.kind),
  );

  app.get('/sprints/between', { schema: { tags: ['planning'], response: { 200: Nullable(BetweenSprintsSchema) } } }, async (request) => betweenSprints(request.ctx));

  app.put(
    '/team/core',
    { schema: { tags: ['planning'], body: CoreTeamBody, response: { 200: Type.Array(MemberSchema) } } },
    async (request) => setCoreTeam(request.ctx, request.body.members),
  );

  app.get(
    '/team/time-off',
    {
      schema: {
        tags: ['planning'],
        querystring: Type.Object({ from: Type.Optional(Type.String()), to: Type.Optional(Type.String()) }),
        response: { 200: Type.Array(TimeOffDaySchema) },
      },
    },
    async (request) => {
      const { from, to } = request.query;
      return listTimeOff(request.ctx, { ...(from ? { from } : {}), ...(to ? { to } : {}) });
    },
  );

  app.put(
    '/team/time-off',
    { schema: { tags: ['planning'], body: TimeOffBody, response: { 200: Type.Array(TimeOffDaySchema) } } },
    async (request) => setTimeOff(request.ctx, request.body),
  );

  const feeds = async (ctx: AppContext) => ({ available: ctx.secrets !== null, feeds: await listFeeds(ctx) });

  app.get(
    '/team/calendar-feeds',
    { schema: { tags: ['planning'], response: { 200: CalendarFeedsSchema } } },
    async (request) => feeds(request.ctx),
  );

  app.post(
    '/team/calendar-feeds/preview',
    { schema: { tags: ['planning'], body: CalendarFeedBody, response: { 200: CalendarPreviewSchema } } },
    async (request) => previewFeed(request.ctx, request.body),
  );

  app.put(
    '/team/calendar-feeds',
    { schema: { tags: ['planning'], body: CalendarFeedBody, response: { 200: CalendarFeedSchema } } },
    async (request) => connectFeed(request.ctx, request.body),
  );

  app.post(
    '/team/calendar-feeds/sync',
    { schema: { tags: ['planning'], response: { 200: CalendarFeedsSchema } } },
    async (request) => {
      await syncFeeds(request.ctx, request.ctx.teamId);
      return feeds(request.ctx);
    },
  );

  app.delete(
    '/team/calendar-feeds/:id',
    { schema: { tags: ['planning'], params: Type.Object({ id: Type.Integer() }), response: { 200: CalendarFeedsSchema } } },
    async (request) => {
      await disconnectFeed(request.ctx, request.params.id);
      return feeds(request.ctx);
    },
  );

  app.put(
    '/sprints/:id/dates',
    { schema: { tags: ['planning'], params: Type.Object({ id: Type.Integer() }), body: SprintDatesBody, response: { 200: PlanSprintSchema } } },
    async (request) => setSprintDates(request.ctx, request.params.id, request.body.dates),
  );

  app.put(
    '/issues/:key/plan',
    {
      schema: {
        tags: ['planning'],
        params: Type.Object({ key: Type.String({ pattern: '^[A-Za-z][A-Za-z0-9_]*-\\d+$' }) }),
        body: PlanFieldsBody,
        response: { 200: PlanIssueSchema },
      },
    },
    async (request) => updatePlanFields(request.ctx, request.params.key, request.body),
  );
}
