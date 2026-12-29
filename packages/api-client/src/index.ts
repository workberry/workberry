/** Typed fetch client for the Workberry API, generated from the server's OpenAPI document. */
import createClient, { type Middleware } from 'openapi-fetch';
import type { components, paths } from './schema';

export type Schemas = components['schemas'];
export type Paths = paths;

/** Response shapes, by route, for convenience in the UI. */
export type Issue = paths['/issues']['get']['responses']['200']['content']['application/json']['issues'][number];
export type Sprint = NonNullable<paths['/issues']['get']['responses']['200']['content']['application/json']['sprint']>;
export type Worklog = paths['/issues/{key}/worklogs']['get']['responses']['200']['content']['application/json'][number];
export type DayWorklog = paths['/me/days/{date}/worklogs']['get']['responses']['200']['content']['application/json'][number];
export type DayHints = paths['/me/days/{date}/hints']['get']['responses']['200']['content']['application/json'];
export type HintTicket = DayHints['tickets'][number];
export type MeetingSettings = paths['/me/meetings']['get']['responses']['200']['content']['application/json'];
export type MeetingSource = NonNullable<paths['/me/meetings/preview']['post']['requestBody']>['content']['application/json'];
export type MeetingPreview = paths['/me/meetings/preview']['post']['responses']['200']['content']['application/json'];
export type DayMeetings = paths['/me/days/{date}/meetings']['get']['responses']['200']['content']['application/json'];
export type Meeting = DayMeetings['meetings'][number];
export type MeetingChoice = NonNullable<paths['/me/meetings/occurrences/{id}']['put']['requestBody']>['content']['application/json'];
export type Summary = paths['/me/summary']['get']['responses']['200']['content']['application/json'];
export type SprintGrid = paths['/sprints/{id}/grid']['get']['responses']['200']['content']['application/json'];
export type CalendarDay = paths['/team/calendar']['get']['responses']['200']['content']['application/json'][number];
export type MemberPatch = NonNullable<paths['/team/members/{accountId}']['put']['requestBody']>['content']['application/json'];
export type Member = paths['/team/members']['get']['responses']['200']['content']['application/json'][number];
export type Settings = paths['/settings']['get']['responses']['200']['content']['application/json'];
export type SyncStatus = paths['/sync/status']['get']['responses']['200']['content']['application/json'];
export type Me = paths['/me']['get']['responses']['200']['content']['application/json'];
export type IssueDetail = paths['/issues/{key}']['get']['responses']['200']['content']['application/json'];
export type WriteResult = paths['/issues/{key}/worklogs']['post']['responses']['201']['content']['application/json'];
export type LogWorkBody = NonNullable<paths['/issues/{key}/worklogs']['post']['requestBody']>['content']['application/json'];
export type IssueView = NonNullable<paths['/issues']['get']['parameters']['query']>['view'];

// Tickets, reports, reminders and Confluence
export type Comment = paths['/issues/{key}/comments']['get']['responses']['200']['content']['application/json'][number];
export type LinkedPage = paths['/issues/{key}/pages']['get']['responses']['200']['content']['application/json'][number];
export type TransitionPlan = paths['/transitions/plan']['post']['responses']['200']['content']['application/json'][number];
export type TransitionResult = paths['/transitions/execute']['post']['responses']['200']['content']['application/json'][number];
export type PathStep = TransitionPlan['path'][number];
export type BugsReport = paths['/reports/bugs']['get']['responses']['200']['content']['application/json'];
export type BugRow = BugsReport['bugs'][number];
export type TicketTimeReport = paths['/reports/sprints/{id}/tickets']['get']['responses']['200']['content']['application/json'];
export type TicketTimeRow = TicketTimeReport['tickets'][number];
export type ReminderSettings = paths['/me/reminders']['get']['responses']['200']['content']['application/json'];
export type ReminderPatch = NonNullable<paths['/me/reminders']['put']['requestBody']>['content']['application/json'];
export type PendingReminder = paths['/me/reminders/pending']['get']['responses']['200']['content']['application/json'];
export type Workday = paths['/me/workday']['get']['responses']['200']['content']['application/json'];
export type UsualDayBody = NonNullable<paths['/me/workday/usual']['put']['requestBody']>['content']['application/json'];
export type PunchBody = NonNullable<paths['/me/workday/punches']['post']['requestBody']>['content']['application/json'];
export type TimeClockSettings = paths['/team/timeclock']['get']['responses']['200']['content']['application/json'];
export type TimeClockConfig = NonNullable<TimeClockSettings['config']>;
export type ClockRequestShape = NonNullable<TimeClockConfig['checkIn']>;
export type ClockAuth = TimeClockConfig['auth'];
export type ClockPreview = paths['/team/timeclock/preview']['get']['responses']['200']['content']['application/json'];
export type ClockAttempt = paths['/team/timeclock/test']['post']['responses']['200']['content']['application/json'];
export type ClockPunchResult = paths['/me/workday/clock']['post']['responses']['200']['content']['application/json'];
export type Space = paths['/confluence/spaces']['get']['responses']['200']['content']['application/json'][number];
export type StartPlan = paths['/issues/{key}/start']['get']['responses']['200']['content']['application/json'];
export type StartBody = NonNullable<paths['/issues/{key}/start']['post']['requestBody']>['content']['application/json'];
export type StartResult = paths['/issues/{key}/start']['post']['responses']['200']['content']['application/json'];
export type SpacePages = paths['/confluence/spaces/{id}/pages']['get']['responses']['200']['content']['application/json'];
export type SpaceEntry = SpacePages['entries'][number];
export type ConfluenceSettings = paths['/confluence/settings']['get']['responses']['200']['content']['application/json'];
export type ConfluencePatch = NonNullable<paths['/confluence/settings']['put']['requestBody']>['content']['application/json'];
export type FoundPage = paths['/confluence/search']['get']['responses']['200']['content']['application/json'][number];
export type PublishedPage = paths['/sprints/{id}/report']['post']['responses']['200']['content']['application/json'];
export type ReportStatus = paths['/sprints/{id}/report']['get']['responses']['200']['content']['application/json'];
export type WebhookInfo = paths['/webhooks/jira']['get']['responses']['200']['content']['application/json'];

export interface ApiErrorBody {
  statusCode: number;
  error: string;
  message: string;
  details?: unknown;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: ApiErrorBody | undefined,
  ) {
    super(body?.message ?? (status >= 500 ? UNREACHABLE : `Request failed with HTTP ${status}`));
    this.name = 'ApiError';
  }
}

const UNREACHABLE = 'Workberry could not be reached. Check the connection and try again.';

/**
 * Whether no answer came from Workberry itself: the network is down, the server is, or a proxy
 * replied in its place. What it would have said is unknown.
 */
export function isUnreachable(error: unknown): boolean {
  if (error instanceof ApiError) return error.status >= 500 && !error.body?.message;
  // Every engine words a failed fetch its own way: Chrome, Safari, Firefox, React Native, Expo.
  return error instanceof Error && /failed to fetch|load failed|networkerror|network request failed|fetch failed|could not connect|failed to connect|unable to resolve host|connection was lost|appears to be offline|timed out/i.test(error.message);
}

/** An error in words for the person using the app. */
export function errorMessage(error: unknown): string {
  if (isUnreachable(error)) return UNREACHABLE;
  return error instanceof Error ? error.message : String(error);
}

export function createApiClient(baseUrl = '/api/v1', middleware: Middleware[] = []) {
  const client = createClient<paths>({ baseUrl });
  for (const m of middleware) client.use(m);
  return client;
}

export type ApiClient = ReturnType<typeof createApiClient>;

/** Unwraps an openapi-fetch result, throwing `ApiError` on a non-2xx response. */
export function unwrap<T>(result: { data?: T; error?: unknown; response: Response }): T {
  if (result.error !== undefined || !result.response.ok) {
    throw new ApiError(result.response.status, result.error as ApiErrorBody | undefined);
  }
  return result.data as T;
}

// Sign-in, teams, onboarding, devices
export type AuthConfig = paths['/auth/config']['get']['responses']['200']['content']['application/json'];
export type SetupReport = paths['/setup']['get']['responses']['200']['content']['application/json'];
export type SetupStep = SetupReport['steps'][number];
export type Extra = paths['/onboarding/extras']['get']['responses']['200']['content']['application/json'][number];
export type TokenSignInBody = NonNullable<paths['/auth/token']['post']['requestBody']>['content']['application/json'];
export type SignInResult = paths['/auth/token']['post']['responses']['200']['content']['application/json'];
export type TeamSummary = Me['teams'][number];
export type ProjectOption = paths['/onboarding/projects']['get']['responses']['200']['content']['application/json'][number];
export type BoardOption = paths['/onboarding/boards']['get']['responses']['200']['content']['application/json'][number];
export type CreateTeamBody = NonNullable<paths['/teams']['post']['requestBody']>['content']['application/json'];
export type CreatedTeam = paths['/teams']['post']['responses']['201']['content']['application/json'];
export type DeviceBody = NonNullable<paths['/me/devices']['post']['requestBody']>['content']['application/json'];

// Planning: core team, time off, sprint capacity, timeline, hierarchy
export type Plan = paths['/plan']['get']['responses']['200']['content']['application/json'];
export type PlanIssue = Plan['issues'][number];
export type PlanPerson = Plan['people'][number];
export type BetweenSprints = NonNullable<paths['/sprints/between']['get']['responses']['200']['content']['application/json']>;
export type PlanSprint = Plan['sprints'][number];
export type TimeOffDay = Plan['timeOff'][number];
export type CalendarFeeds = NonNullable<paths['/team/calendar-feeds']['get']['responses']['200']>['content']['application/json'];
export type CalendarFeed = CalendarFeeds['feeds'][number];
export type CalendarFeedBody = NonNullable<paths['/team/calendar-feeds']['put']['requestBody']>['content']['application/json'];
export type CalendarPreview = NonNullable<paths['/team/calendar-feeds/preview']['post']['responses']['200']>['content']['application/json'];
export type TimeOffBody = NonNullable<paths['/team/time-off']['put']['requestBody']>['content']['application/json'];
export type CoreTeamBody = NonNullable<paths['/team/core']['put']['requestBody']>['content']['application/json'];
export type PlanFieldsBody = NonNullable<paths['/issues/{key}/plan']['put']['requestBody']>['content']['application/json'];
