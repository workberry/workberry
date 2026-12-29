/** React Query hooks over the generated API client. Every write invalidates what it can change. */
import { DEFAULT_START_STATUS } from '@workberry/core/planning';
import { keepPreviousData, useMutation, useQueries, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useRef } from 'react';
import {
  ApiError,
  createApiClient,
  isUnreachable,
  unwrap,
  type CalendarFeedBody,
  type ConfluencePatch,
  type CoreTeamBody,
  type CreateTeamBody,
  type IssueView,
  type LogWorkBody,
  type Me,
  type MeetingChoice,
  type MeetingSettings,
  type MeetingSource,
  type MemberPatch,
  type Paths,
  type PlanFieldsBody,
  type PunchBody,
  type ReminderPatch,
  type StartResult,
  type TimeClockConfig,
  type TimeOffBody,
  type TokenSignInBody,
  type UsualDayBody,
  type Workday,
} from '@workberry/api-client';
import { desktop } from './lib/desktop';
import { clearDrafts } from './lib/drafts';

export const api = createApiClient('/api/v1');

export interface IssueParams {
  view: IssueView;
  q?: string;
  sprintId?: number;
  status?: string;
  assignee?: string;
}

export const keys = {
  me: ['me'] as const,
  summary: (date?: string) => ['summary', date ?? 'today'] as const,
  issues: (params: IssueParams) => ['issues', params] as const,
  issue: (key: string) => ['issue', key] as const,
  day: (date: string) => ['day', date] as const,
  /** Not under `day`: logging work changes none of it, and reading it again costs Jira requests. */
  dayHints: (date: string) => ['day-hints', date] as const,
  /** Everything about the viewer's own meetings. */
  meetings: ['meetings'] as const,
  meetingSettings: ['meetings', 'settings'] as const,
  dayMeetings: (date: string) => ['meetings', 'day', date] as const,
  sprints: ['sprints'] as const,
  /** Under `sprints`, so whatever refreshes those refreshes this. */
  between: ['sprints', 'between'] as const,
  grid: (id: number) => ['grid', id] as const,
  members: ['members'] as const,
  calendar: ['calendar'] as const,
  calendarFeeds: ['calendar-feeds'] as const,
  timeOff: ['time-off'] as const,
  settings: ['settings'] as const,
  sync: ['sync'] as const,
  comments: (key: string) => ['comments', key] as const,
  pages: (key: string) => ['pages', key] as const,
  statuses: (keys: string) => ['statuses', keys] as const,
  bugs: (accountId?: string) => ['bugs', accountId ?? 'all'] as const,
  ticketTime: (id: number) => ['ticket-time', id] as const,
  reminder: ['reminder'] as const,
  pendingReminder: ['reminder', 'pending'] as const,
  workday: ['workday'] as const,
  timeclock: ['timeclock'] as const,
  spaces: ['spaces'] as const,
  confluence: ['confluence'] as const,
  pageSearch: (q: string) => ['page-search', q] as const,
  spacePages: (spaceId: string) => ['space-pages', spaceId] as const,
  report: (id: number) => ['report', id] as const,
  webhook: ['webhook'] as const,
  plan: (sprintId?: number) => ['plan', sprintId ?? 'default'] as const,
};

/** Drops undefined values so optional query params satisfy exactOptionalPropertyTypes. */
function defined<T extends object>(value: T): { [K in keyof T]-?: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as never;
}

export function useMe() {
  return useQuery({
    queryKey: keys.me,
    queryFn: async () => unwrap(await api.GET('/me')),
    staleTime: 5 * 60_000,
    // A 401 means "sign in", not "try again".
    retry: (count, error) => count < 1 && authRedirect(error) === null,
  });
}

export function useSummary(date?: string) {
  return useQuery({
    queryKey: keys.summary(date),
    queryFn: async () => unwrap(await api.GET('/me/summary', { params: { query: defined({ date }) } })),
    refetchInterval: 60_000,
  });
}

export function useIssues(params: IssueParams) {
  return useQuery({
    queryKey: keys.issues(params),
    queryFn: async () => unwrap(await api.GET('/issues', { params: { query: defined(params) } })),
    placeholderData: keepPreviousData,
  });
}

export function useIssue(key: string | null) {
  return useQuery({
    queryKey: keys.issue(key ?? ''),
    queryFn: async () => unwrap(await api.GET('/issues/{key}', { params: { path: { key: key! } } })),
    enabled: key !== null,
  });
}

export function useDayWorklogs(date: string | null) {
  return useQuery({
    queryKey: keys.day(date ?? ''),
    queryFn: async () => unwrap(await api.GET('/me/days/{date}/worklogs', { params: { path: { date: date! } } })),
    enabled: date !== null,
  });
}

/** What Jira says happened on a day. Read when asked for, not on every change. */
export function useDayHints(date: string) {
  return useQuery({
    queryKey: keys.dayHints(date),
    queryFn: async () => unwrap(await api.GET('/me/days/{date}/hints', { params: { path: { date } } })),
    staleTime: 5 * 60_000,
  });
}

export function useSprints() {
  return useQuery({ queryKey: keys.sprints, queryFn: async () => unwrap(await api.GET('/sprints')) });
}

/** What ended and what comes next while no sprint is running; null when one is. */
export function useBetweenSprints() {
  return useQuery({ queryKey: keys.between, queryFn: async () => unwrap(await api.GET('/sprints/between')) });
}

export function useGrid(sprintId: number | undefined) {
  return useQuery({
    queryKey: keys.grid(sprintId ?? 0),
    queryFn: async () => unwrap(await api.GET('/sprints/{id}/grid', { params: { path: { id: sprintId! } } })),
    enabled: sprintId !== undefined,
    placeholderData: keepPreviousData,
  });
}

export function useMembers() {
  return useQuery({ queryKey: keys.members, queryFn: async () => unwrap(await api.GET('/team/members')) });
}

export function useCalendar() {
  return useQuery({ queryKey: keys.calendar, queryFn: async () => unwrap(await api.GET('/team/calendar')) });
}

export function useSettings() {
  return useQuery({ queryKey: keys.settings, queryFn: async () => unwrap(await api.GET('/settings')) });
}

export function useSyncStatus() {
  return useQuery({
    queryKey: keys.sync,
    queryFn: async () => unwrap(await api.GET('/sync/status')),
    refetchInterval: (query) => (query.state.status === 'error' ? 5_000 : query.state.data?.running || query.state.data?.lastOkAt === null ? 2_000 : 30_000),
  });
}

/** Anything derived from worklogs or issues, including whether today's reminder is still due. */
export async function invalidateWorkData(qc: QueryClient) {
  await Promise.all([
    qc.invalidateQueries({ queryKey: ['issues'] }),
    qc.invalidateQueries({ queryKey: ['issue'] }),
    qc.invalidateQueries({ queryKey: ['summary'] }),
    qc.invalidateQueries({ queryKey: ['day'] }),
    qc.invalidateQueries({ queryKey: ['grid'] }),
    qc.invalidateQueries({ queryKey: ['bugs'] }),
    qc.invalidateQueries({ queryKey: ['ticket-time'] }),
    qc.invalidateQueries({ queryKey: ['plan'] }),
    qc.invalidateQueries({ queryKey: keys.between }),
    qc.invalidateQueries({ queryKey: keys.pendingReminder }),
    // Whether a meeting is logged.
    qc.invalidateQueries({ queryKey: ['meetings', 'day'] }),
  ]);
}

/** Everything a sync can bring in. */
async function invalidateSynced(qc: QueryClient) {
  await Promise.all([invalidateWorkData(qc), qc.invalidateQueries({ queryKey: keys.sprints }), qc.invalidateQueries({ queryKey: keys.members })]);
}

/**
 * Keeps the page current without anyone touching it: after a sync it did not start, when the
 * team's day turns, and once the server answers again. Returns whether the server is out of reach.
 */
export function useLiveUpdates(): boolean {
  const qc = useQueryClient();
  const sync = useSyncStatus();
  const lastOkAt = sync.data?.lastOkAt;
  const today = usePendingReminder().data?.date;
  const seen = useRef({ lastOkAt, today });

  useEffect(() => {
    const before = seen.current;
    seen.current = { lastOkAt, today };
    // `undefined` is "not known yet"; `null` is a team that has never synced.
    const changed = <T,>(from: T | undefined, to: T | undefined) => from !== undefined && to !== undefined && from !== to;
    if (changed(before.lastOkAt, lastOkAt) || changed(before.today, today)) void invalidateSynced(qc);
  }, [qc, lastOkAt, today]);

  const lost = isUnreachable(sync.error);
  const wasLost = useRef(lost);
  useEffect(() => {
    if (wasLost.current && !lost) void qc.refetchQueries({ predicate: (query) => query.state.status === 'error' });
    wasLost.current = lost;
  }, [qc, lost]);
  return lost;
}

/**
 * The session now works in another team, so nothing cached applies. `clear()` is not enough: it
 * empties the cache but leaves the old data on screen in every mounted component.
 */
async function startOver(qc: QueryClient) {
  clearDrafts();
  await qc.cancelQueries();
  qc.removeQueries({ type: 'inactive' });
  await qc.resetQueries();
}

export function useLogWork() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ key, body }: { key: string; body: LogWorkBody }) =>
      unwrap(await api.POST('/issues/{key}/worklogs', { params: { path: { key } }, body })),
    // Also after a failure: when only the answer was lost, the entry is there.
    onSettled: () => invalidateWorkData(qc),
  });
}

export function useEditWork() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ key, id, body }: { key: string; id: string; body: Partial<LogWorkBody> }) =>
      unwrap(await api.PUT('/issues/{key}/worklogs/{id}', { params: { path: { key, id } }, body: defined(body) })),
    onSuccess: () => invalidateWorkData(qc),
  });
}

export function useDeleteWork() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ key, id }: { key: string; id: string }) => {
      const result = await api.DELETE('/issues/{key}/worklogs/{id}', { params: { path: { key, id } } });
      if (!result.response.ok) unwrap(result);
    },
    onSuccess: () => invalidateWorkData(qc),
  });
}

/** Anything that depends on who can work when. */
async function invalidateCapacity(qc: QueryClient) {
  await Promise.all([
    qc.invalidateQueries({ queryKey: ['plan'] }),
    qc.invalidateQueries({ queryKey: keys.timeOff }),
    qc.invalidateQueries({ queryKey: keys.workday }),
    qc.invalidateQueries({ queryKey: ['grid'] }),
    qc.invalidateQueries({ queryKey: ['summary'] }),
    qc.invalidateQueries({ queryKey: keys.pendingReminder }),
  ]);
}

export function useSetCalendarDay() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ date, kind, note }: { date: string; kind: 'full' | 'half' | 'holiday'; note?: string }) =>
      unwrap(await api.PUT('/team/calendar/{date}', { params: { path: { date } }, body: defined({ kind, note }) })),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: keys.calendar }),
        invalidateCapacity(qc),
      ]);
    },
  });
}

/** A person's access, job or hours a day. */
export function useUpdateMember() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ accountId, patch }: { accountId: string; patch: MemberPatch }) =>
      unwrap(await api.PUT('/team/members/{accountId}', { params: { path: { accountId } }, body: patch })),
    onSuccess: async () => {
      // It may be oneself, which decides what this browser may edit and what a day should hold.
      await Promise.all([
        qc.invalidateQueries({ queryKey: keys.members }),
        qc.invalidateQueries({ queryKey: keys.me }),
        qc.invalidateQueries({ queryKey: keys.settings }),
        invalidateCapacity(qc),
      ]);
    },
  });
}

export type SettingsPatch = NonNullable<Paths['/settings']['put']['requestBody']>['content']['application/json'];

export function useUpdateSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: SettingsPatch) => unwrap(await api.PUT('/settings', { body })),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: keys.settings }),
        qc.invalidateQueries({ queryKey: keys.me }),
        qc.invalidateQueries({ queryKey: keys.members }),
        invalidateCapacity(qc),
      ]);
    },
  });
}

export function useRefreshSync() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (full: boolean) => unwrap(await api.POST('/sync/refresh', { params: { query: { full } } })),
    onSettled: async () => {
      await qc.invalidateQueries({ queryKey: keys.sync });
      await invalidateSynced(qc);
    },
  });
}

// ---------------------------------------------------------------------------------------------
// Tickets, reports, reminders and Confluence

export function useComments(key: string | null) {
  return useQuery({
    queryKey: keys.comments(key ?? ''),
    queryFn: async () => unwrap(await api.GET('/issues/{key}/comments', { params: { path: { key: key! } } })),
    enabled: key !== null,
  });
}

export function usePostComment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ key, text }: { key: string; text: string }) =>
      unwrap(await api.POST('/issues/{key}/comments', { params: { path: { key } }, body: { text } })),
    onSuccess: (_data, { key }) => qc.invalidateQueries({ queryKey: keys.comments(key) }),
  });
}

const issuePagesQuery = (key: string) => ({
  queryKey: keys.pages(key),
  queryFn: async () => unwrap(await api.GET('/issues/{key}/pages', { params: { path: { key } } })),
  staleTime: 5 * 60_000,
});

export function useIssuePages(key: string) {
  return useQuery(issuePagesQuery(key));
}

/** The pages of several tickets, in the order of `issueKeys`. */
export function usePagesOf(issueKeys: readonly string[]) {
  return useQueries({ queries: issueKeys.map(issuePagesQuery) });
}

/** Pages of the team's space with these words in them. */
export function usePageSearch(q: string) {
  return useQuery({
    queryKey: keys.pageSearch(q),
    queryFn: async () => unwrap(await api.GET('/confluence/search', { params: { query: { q } } })),
    enabled: q !== '',
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });
}

export function useStatuses(issueKeys: readonly string[]) {
  const joined = [...issueKeys].sort().join(',');
  return useQuery({
    queryKey: keys.statuses(joined),
    queryFn: async () => unwrap(await api.GET('/transitions/statuses', { params: { query: defined({ keys: joined || undefined }) } })),
    staleTime: 60_000,
  });
}

export function usePlanTransitions() {
  return useMutation({
    mutationFn: async (body: { keys: string[]; target: string }) => unwrap(await api.POST('/transitions/plan', { body })),
  });
}

export function useExecuteTransitions() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: { keys: string[]; target: string }) => unwrap(await api.POST('/transitions/execute', { body })),
    onSettled: async () => {
      await invalidateWorkData(qc);
      await qc.invalidateQueries({ queryKey: ['statuses'] });
    },
  });
}

/** What starting work on a ticket would do, read fresh from Jira each time the dialog opens. */
export function useStartPlan(key: string) {
  return useQuery({
    queryKey: ['start', key],
    queryFn: async () => unwrap(await api.GET('/issues/{key}/start', { params: { path: { key } } })),
    staleTime: Infinity,
    gcTime: 0,
  });
}

/** `note` is something worth knowing about a branch that was made all the same. */
export type StartOutcome = Omit<StartResult, 'branch'> & { branch: (NonNullable<StartResult['branch']> & { note?: string | null }) | null };

export function useStartWork() {
  const qc = useQueryClient();
  return useMutation({
    /** The desktop app makes the branch with git on this computer; otherwise the server does, on GitHub. */
    mutationFn: async ({ key, branch }: { key: string; branch: { name: string; base: string } | null }): Promise<StartOutcome> => {
      const result = unwrap(await api.POST('/issues/{key}/start', { params: { path: { key } }, body: { branch: desktop ? null : branch } }));
      if (!desktop || !branch) return result;
      return { ...result, branch: { ...branch, url: null, ...(await desktop.makeBranch(branch)) } };
    },
    onSettled: async () => {
      await qc.invalidateQueries({ queryKey: ['desktop'] });
      await invalidateWorkData(qc);
      await qc.invalidateQueries({ queryKey: ['statuses'] });
    },
  });
}

export function useBugsReport(accountId?: string) {
  return useQuery({
    queryKey: keys.bugs(accountId),
    queryFn: async () => unwrap(await api.GET('/reports/bugs', { params: { query: defined({ accountId }) } })),
    placeholderData: keepPreviousData,
  });
}

export function useTicketTime(sprintId: number | undefined) {
  return useQuery({
    queryKey: keys.ticketTime(sprintId ?? 0),
    queryFn: async () => unwrap(await api.GET('/reports/sprints/{id}/tickets', { params: { path: { id: sprintId! } } })),
    enabled: sprintId !== undefined,
    placeholderData: keepPreviousData,
  });
}

export function useReminder() {
  return useQuery({ queryKey: keys.reminder, queryFn: async () => unwrap(await api.GET('/me/reminders')) });
}

export function useUpdateReminder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: ReminderPatch) => unwrap(await api.PUT('/me/reminders', { body })),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['reminder'] }),
  });
}

export function usePendingReminder() {
  return useQuery({
    queryKey: keys.pendingReminder,
    queryFn: async () => unwrap(await api.GET('/me/reminders/pending')),
    refetchInterval: 60_000,
  });
}

// ---- Work times ---------------------------------------------------------------------------------

export function useWorkday() {
  return useQuery({
    queryKey: keys.workday,
    queryFn: async () => unwrap(await api.GET('/me/workday')),
    refetchInterval: 30_000,
    // A check-in is announced while people are in another tab; that is the point of it.
    refetchIntervalInBackground: true,
  });
}

/** Every change answers with the day as it now stands. */
function useWorkdayChange<T>(change: (input: T) => Promise<Workday>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: T) => {
      // An answer still on its way would put the old day back.
      await qc.cancelQueries({ queryKey: keys.workday });
      return change(input);
    },
    onSuccess: (day) => qc.setQueryData(keys.workday, day),
    onError: () => qc.invalidateQueries({ queryKey: keys.workday }),
  });
}

export const useSetUsualDay = () => useWorkdayChange(async (body: UsualDayBody) => unwrap(await api.PUT('/me/workday/usual', { body })));
export const useSetTodayWindows = () => useWorkdayChange(async (windows: UsualDayBody['windows'] | null) => unwrap(await api.PUT('/me/workday/today', { body: { windows } })));
/** `keepalive`: the button also opens the time clock, which may take the place of this page. */
export const usePunch = () => useWorkdayChange(async (body: PunchBody) => unwrap(await api.POST('/me/workday/punches', { body, keepalive: true })));
export const useUndoPunch = () => useWorkdayChange(async (_: void) => unwrap(await api.DELETE('/me/workday/punches/last')));

// ---- The time clock's own API (Settings → Time clock) ---------------------------------------------

export function useTimeClock() {
  return useQuery({ queryKey: keys.timeclock, queryFn: async () => unwrap(await api.GET('/team/timeclock')) });
}

export function useSaveTimeClock() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (config: TimeClockConfig | null) => unwrap(await api.PUT('/team/timeclock', { body: { config } })),
    onSuccess: (settings) => {
      qc.setQueryData(keys.timeclock, settings);
      // Direct mode changes what the Check in / Check out buttons do.
      void qc.invalidateQueries({ queryKey: keys.workday });
    },
  });
}

/** The request as it would go out, secrets masked. Nothing is sent anywhere. */
export function useClockPreview() {
  return useMutation({ mutationFn: async (kind: 'in' | 'out') => unwrap(await api.GET('/team/timeclock/preview', { params: { query: { kind } } })) });
}

/** A real request to the clock, for trying the setup out. Only ever behind its own button. */
export function useClockTest() {
  return useMutation({ mutationFn: async (kind: 'in' | 'out') => unwrap(await api.POST('/team/timeclock/test', { body: { kind } })) });
}

/** Direct mode's Check in / Check out: sends the punch to the clock, then marks it here. */
export function useClockPunch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (kind: 'in' | 'out') => {
      await qc.cancelQueries({ queryKey: keys.workday });
      return unwrap(await api.POST('/me/workday/clock', { body: { kind } }));
    },
    onSuccess: (result) => qc.setQueryData(keys.workday, result.workday),
    onError: () => qc.invalidateQueries({ queryKey: keys.workday }),
  });
}

export function useAckReminder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const result = await api.POST('/me/reminders/ack');
      if (!result.response.ok) unwrap(result);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['reminder'] }),
  });
}

export function useTestSlack() {
  return useMutation({
    mutationFn: async () => {
      const result = await api.POST('/me/reminders/test-slack');
      if (!result.response.ok) unwrap(result);
    },
  });
}

export function useSpaces(enabled = true) {
  return useQuery({ queryKey: keys.spaces, queryFn: async () => unwrap(await api.GET('/confluence/spaces')), enabled, staleTime: 10 * 60_000 });
}

export function useSpacePages(spaceId: string) {
  return useQuery({
    queryKey: keys.spacePages(spaceId),
    queryFn: async () => unwrap(await api.GET('/confluence/spaces/{id}/pages', { params: { path: { id: spaceId } } })),
    staleTime: 5 * 60_000,
  });
}

export function useConfluenceSettings() {
  return useQuery({ queryKey: keys.confluence, queryFn: async () => unwrap(await api.GET('/confluence/settings')) });
}

export function useUpdateConfluenceSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: ConfluencePatch) => unwrap(await api.PUT('/confluence/settings', { body })),
    onSuccess: (saved) => qc.setQueryData(keys.confluence, saved),
  });
}

export function useReportStatus(sprintId: number | undefined) {
  return useQuery({
    queryKey: keys.report(sprintId ?? 0),
    queryFn: async () => unwrap(await api.GET('/sprints/{id}/report', { params: { path: { id: sprintId! } } })),
    enabled: sprintId !== undefined,
  });
}

export function usePublishReport() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (sprintId: number) => unwrap(await api.POST('/sprints/{id}/report', { params: { path: { id: sprintId } } })),
    onSuccess: (_data, sprintId) => qc.invalidateQueries({ queryKey: keys.report(sprintId) }),
  });
}

export function useWebhookInfo() {
  return useQuery({ queryKey: keys.webhook, queryFn: async () => unwrap(await api.GET('/webhooks/jira')), refetchInterval: 60_000 });
}

export function gridCsvUrl(sprintId: number): string {
  return `/api/v1/sprints/${sprintId}/grid.csv`;
}

// ---------------------------------------------------------------------------------------------
// Planning

/** One sprint's plan; without an id, the active sprint or the next one with tickets. */
export function usePlan(sprintId?: number, enabled = true) {
  return useQuery({
    queryKey: keys.plan(sprintId),
    queryFn: async () => unwrap(await api.GET('/plan', { params: { query: defined({ sprintId }) } })),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/** Everyone's leave, past and planned. */
export function useTimeOff() {
  return useQuery({ queryKey: keys.timeOff, queryFn: async () => unwrap(await api.GET('/team/time-off', { params: { query: {} } })) });
}

export function useSetTimeOff() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: TimeOffBody) => unwrap(await api.PUT('/team/time-off', { body })),
    onSuccess: () => invalidateCapacity(qc),
  });
}

/** Refreshed on its own: the server reads the calendars whether or not anyone is looking. */
export function useCalendarFeeds() {
  return useQuery({ queryKey: keys.calendarFeeds, queryFn: async () => unwrap(await api.GET('/team/calendar-feeds')), refetchInterval: 5 * 60_000 });
}

/** What a link holds, without saving it. */
export function usePreviewCalendar() {
  return useMutation({ mutationFn: async (body: CalendarFeedBody) => unwrap(await api.POST('/team/calendar-feeds/preview', { body })) });
}

async function invalidateFeeds(qc: QueryClient) {
  await Promise.all([qc.invalidateQueries({ queryKey: keys.calendarFeeds }), qc.invalidateQueries({ queryKey: keys.calendar }), invalidateCapacity(qc)]);
}

export function useConnectCalendar() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: CalendarFeedBody) => unwrap(await api.PUT('/team/calendar-feeds', { body })),
    onSuccess: () => invalidateFeeds(qc),
  });
}

export function useDisconnectCalendar() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: number) => unwrap(await api.DELETE('/team/calendar-feeds/{id}', { params: { path: { id } } })),
    onSuccess: () => invalidateFeeds(qc),
  });
}

export function useSyncCalendars() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => unwrap(await api.POST('/team/calendar-feeds/sync')),
    onSettled: () => invalidateFeeds(qc),
  });
}

// ---------------------------------------------------------------------------------------------
// The viewer's own meetings

export function useMeetingSettings() {
  return useQuery({ queryKey: keys.meetingSettings, queryFn: async () => unwrap(await api.GET('/me/meetings')) });
}

/** Refreshed on its own: a private link is read whether or not anyone is looking. */
export function useDayMeetings(date: string) {
  return useQuery({
    queryKey: keys.dayMeetings(date),
    queryFn: async () => unwrap(await api.GET('/me/days/{date}/meetings', { params: { path: { date } } })),
    refetchInterval: 5 * 60_000,
  });
}

/** What a file or link holds, without keeping it. */
export function usePreviewMeetings() {
  return useMutation({ mutationFn: async (body: MeetingSource) => unwrap(await api.POST('/me/meetings/preview', { body })) });
}

/** A change to the calendar or to how meetings are treated; the answer is the new settings. */
function useMeetingSettingsChange<T>(change: (input: T) => Promise<MeetingSettings>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: change,
    onSuccess: (settings) => {
      qc.setQueryData(keys.meetingSettings, settings);
      return qc.invalidateQueries({ queryKey: ['meetings', 'day'] });
    },
    onError: () => qc.invalidateQueries({ queryKey: keys.meetings }),
  });
}

export const useSetMeetingCalendar = () => useMeetingSettingsChange(async (body: MeetingSource & { logging?: boolean }) => unwrap(await api.PUT('/me/meetings', { body })));
export const useRemoveMeetings = () => useMeetingSettingsChange(async (_: void) => unwrap(await api.DELETE('/me/meetings')));
export const usePatchMeetingSettings = () => useMeetingSettingsChange(async (body: { logging?: boolean; remindDays?: number | null }) => unwrap(await api.PUT('/me/meetings/settings', { body })));
export const useChangeMeetingRule = () =>
  useMeetingSettingsChange(async ({ series, ...body }: { series: string; issueKey?: string; never?: boolean }) => unwrap(await api.PUT('/me/meetings/series/{series}', { params: { path: { series } }, body })));

/** Log it this time or not, on which ticket, or never. */
export function useChooseForMeeting() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, choice }: { id: string; choice: MeetingChoice }) => unwrap(await api.PUT('/me/meetings/occurrences/{id}', { params: { path: { id } }, body: choice })),
    onSuccess: async (day, { choice }) => {
      qc.setQueryData(keys.dayMeetings(day.date), day);
      // A choice for every occurrence shows on other days and in Settings, too.
      if (choice.issueKey !== undefined || choice.never !== undefined) await qc.invalidateQueries({ queryKey: keys.meetings });
    },
    onError: () => qc.invalidateQueries({ queryKey: keys.meetings }),
  });
}

export function useSetCoreTeam() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: CoreTeamBody) => unwrap(await api.PUT('/team/core', { body })),
    onSuccess: async () => {
      await Promise.all([qc.invalidateQueries({ queryKey: keys.members }), qc.invalidateQueries({ queryKey: ['plan'] })]);
    },
  });
}

export function useSetSprintDates() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ sprintId, dates }: { sprintId: number; dates: { startDate: string; endDate: string } | null }) =>
      unwrap(await api.PUT('/sprints/{id}/dates', { params: { path: { id: sprintId } }, body: { dates } })),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['plan'] }),
  });
}

/** Writes a ticket's dates or points to Jira. */
export function useUpdatePlanFields() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ key, body }: { key: string; body: PlanFieldsBody }) =>
      unwrap(await api.PUT('/issues/{key}/plan', { params: { path: { key } }, body })),
    onSuccess: () => invalidateWorkData(qc),
  });
}

// ---------------------------------------------------------------------------------------------
// Sign-in, teams, onboarding

export function useAuthConfig() {
  return useQuery({ queryKey: ['auth', 'config'], queryFn: async () => unwrap(await api.GET('/auth/config')), staleTime: Infinity, retry: 1 });
}

/** Someone else may be signed in from here on; the caller leaves the page. */
function forgetEverything(qc: QueryClient) {
  clearDrafts();
  qc.clear();
}

export function useSignIn() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: TokenSignInBody) => unwrap(await api.POST('/auth/token', { body })),
    onSuccess: () => forgetEverything(qc),
  });
}

export function useSignOut() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const result = await api.POST('/auth/sign-out');
      if (!result.response.ok) unwrap(result);
    },
    onSettled: () => forgetEverything(qc),
  });
}

export function useSwitchTeam() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  return useMutation({
    mutationFn: async (teamId: string) => unwrap(await api.PUT('/me/team', { body: { teamId } })),
    onSuccess: async () => {
      // A sprint or person picked in the address bar belongs to the team we are leaving.
      await navigate({ to: '.', search: {} as never, replace: true });
      await startOver(qc);
    },
  });
}

export function useProjects(q: string) {
  return useQuery({
    queryKey: ['onboarding', 'projects', q],
    queryFn: async () => unwrap(await api.GET('/onboarding/projects', { params: { query: defined({ q: q || undefined }) } })),
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });
}

export function useBoards(projectKey: string | null) {
  return useQuery({
    queryKey: ['onboarding', 'boards', projectKey ?? ''],
    queryFn: async () => unwrap(await api.GET('/onboarding/boards', { params: { query: { projectKey: projectKey! } } })),
    enabled: projectKey !== null,
    staleTime: 60_000,
  });
}

/** The statuses of a project that mean work is in hand, and the usual one of them. */
export function useStartStatuses(projectKey: string | null) {
  return useQuery({
    queryKey: ['onboarding', 'start-statuses', projectKey ?? ''],
    queryFn: async () => unwrap(await api.GET('/onboarding/start-statuses', { params: { query: { projectKey: projectKey! } } })),
    enabled: projectKey !== null,
    staleTime: 60_000,
  });
}

/** The status Start work moves a ticket to in this team. */
export function useStartStatus(): string {
  return useSettings().data?.startStatus ?? DEFAULT_START_STATUS;
}

export function useCreateTeam() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: CreateTeamBody) => unwrap(await api.POST('/teams', { body })),
    onSuccess: () => startOver(qc),
  });
}

/** What the env file still needs. Asks again until Workberry itself has started. */
export function useSetup() {
  return useQuery({
    queryKey: ['setup'],
    queryFn: async () => unwrap(await api.GET('/setup')),
    refetchInterval: (query) => (query.state.status !== 'error' && query.state.data?.ready ? false : 1_500),
    retry: false,
  });
}

export function useExtras() {
  return useQuery({ queryKey: ['onboarding', 'extras'], queryFn: async () => unwrap(await api.GET('/onboarding/extras')), refetchInterval: 3_000, retry: false });
}

export function useFinishOnboarding() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const result = await api.POST('/onboarding/finish');
      if (!result.response.ok) unwrap(result);
    },
    // At once, or the next page would send them straight back to the guide.
    onSuccess: () => qc.setQueryData<Me>(keys.me, (me) => me && { ...me, onboarded: true }),
  });
}

/** Where to send someone whose request the API refused: sign-in, the setup guide, or nowhere. */
export function authRedirect(error: unknown): '/sign-in' | '/welcome' | null {
  if (!(error instanceof ApiError)) return null;
  if (error.status === 401) return '/sign-in';
  const { code } = (error.body?.details ?? {}) as { code?: string };
  if (code === 'no_team' || code === 'setup_needed') return '/welcome';
  return null;
}
