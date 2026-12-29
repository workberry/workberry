/** Someone's own meetings. Always the caller's: no route here takes another person. */
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import type { FastifyInstance } from 'fastify';
import { changeMeetingRule, chooseForMeeting, dayMeetings, MAX_CALENDAR_BYTES, meetingSettings, patchMeetingSettings, previewMeetings, removeMeetings, setMeetingCalendar } from '../services/meetings';
import { DateParams, DayMeetingsSchema, MeetingCalendarBody, MeetingChoiceBody, MeetingParams, MeetingPreviewSchema, MeetingRuleBody, MeetingSettingsBody, MeetingSettingsSchema, MeetingSourceBody } from './schemas';

/** A file travels as base64, a third larger, in a little JSON. */
const bodyLimit = Math.ceil((MAX_CALENDAR_BYTES * 4) / 3) + 10_000;

export function registerMeetingRoutes(fastify: FastifyInstance): void {
  const app = fastify.withTypeProvider<TypeBoxTypeProvider>();
  const settings = { 200: MeetingSettingsSchema };

  app.get('/me/meetings', { schema: { tags: ['me'], response: settings } }, async (request) => meetingSettings(request.ctx));

  app.post('/me/meetings/preview', { bodyLimit, schema: { tags: ['me'], body: MeetingSourceBody, response: { 200: MeetingPreviewSchema } } }, async (request) => previewMeetings(request.ctx, request.body));

  app.put('/me/meetings', { bodyLimit, schema: { tags: ['me'], body: MeetingCalendarBody, response: settings } }, async (request) => setMeetingCalendar(request.ctx, request.body, request.body.logging));

  app.delete('/me/meetings', { schema: { tags: ['me'], response: settings } }, async (request) => removeMeetings(request.ctx));

  app.put('/me/meetings/settings', { schema: { tags: ['me'], body: MeetingSettingsBody, response: settings } }, async (request) => patchMeetingSettings(request.ctx, request.body));

  app.put(
    '/me/meetings/series/:series',
    { schema: { tags: ['me'], params: Type.Object({ series: Type.String({ pattern: '^[0-9a-f]{24}$' }) }), body: MeetingRuleBody, response: settings } },
    async (request) => changeMeetingRule(request.ctx, request.params.series, request.body),
  );

  app.put(
    '/me/meetings/occurrences/:id',
    { schema: { tags: ['me'], params: MeetingParams, body: MeetingChoiceBody, response: { 200: DayMeetingsSchema } } },
    async (request) => chooseForMeeting(request.ctx, request.params.id, request.body),
  );

  app.get('/me/days/:date/meetings', { schema: { tags: ['me'], params: DateParams, response: { 200: DayMeetingsSchema } } }, async (request) => dayMeetings(request.ctx, request.params.date));
}
