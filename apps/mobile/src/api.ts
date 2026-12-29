/**
 * React Query hooks for the screens. Each asks Jira itself, or the Workberry server this phone is
 * signed in to; the screens do not need to know which.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import {
  ApiError,
  createApiClient,
  errorMessage as serverMessage,
  isUnreachable as serverUnreachable,
  unwrap,
  type DayHints,
  type DayWorklog,
  type LogWorkBody,
  type PunchBody,
  type ReminderPatch,
  type Settings,
  type Summary,
  type TimeOffBody,
  type TokenSignInBody,
  type UsualDayBody,
  type Workday,
} from '@workberry/api-client';
import { isRefused, JiraUnreachable, phoneErrorMessage, type Attempt, type PhoneLog, type PhoneTicket } from '@workberry/core/phone';
import { API_BASE_URL } from './config';
import { phoneSession } from './direct';

let bearerToken: string | null = null;

export function setBearerToken(token: string | null): void {
  bearerToken = token;
}

export const api = createApiClient(API_BASE_URL, [
  {
    onRequest({ request }) {
      // A phone on its own must not ask a server anything, not even by mistake.
      if (phoneSession()) throw new Error('This phone works without a Workberry server');
      if (bearerToken) request.headers.set('authorization', `Bearer ${bearerToken}`);
      return request;
    },
  },
]);

/** The shared logic that reads Jira itself, or null while a server does the work. */
const direct = () => phoneSession()?.direct ?? null;

export function isUnauthenticated(error: unknown): boolean {
  return isRefused(error) || (error instanceof ApiError && error.status === 401);
}

export function needsTeam(error: unknown): boolean {
  return error instanceof ApiError && error.status === 409 && (error.body?.details as { code?: string } | undefined)?.code === 'no_team';
}

export const isUnreachable = (error: unknown): boolean => error instanceof JiraUnreachable || serverUnreachable(error);
/** An error in words for the person using the app. */
export const errorMessage = (error: unknown): string => (phoneSession() ? phoneErrorMessage(error) : serverMessage(error));
/** Who could not be reached. */
export const otherEnd = (): string => (phoneSession() ? 'Jira' : 'Workberry');

function defined<T extends object>(value: T): { [K in keyof T]-?: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as never;
}

export function useAuthConfig() {
  return useQuery({
    queryKey: ['auth', 'config'],
    queryFn: async () => unwrap(await api.GET('/auth/config')),
    staleTime: Infinity,
    retry: 2,
    retryDelay: 1500,
  });
}

/** The person's account on the server; a phone on its own has its `phone` session instead. */
export function useMe(enabled = true) {
  return useQuery({
    queryKey: ['me'],
    queryFn: async () => unwrap(await api.GET('/me')),
    enabled: enabled && !phoneSession(),
    staleTime: 5 * 60_000,
    retry: (count, error) => count < 1 && !isUnauthenticated(error),
  });
}

export function useSummary(enabled = true) {
  return useQuery({
    queryKey: ['summary'],
    queryFn: async (): Promise<Summary> => direct()?.summary() ?? unwrap(await api.GET('/me/summary')),
    enabled,
    refetchInterval: 60_000,
    retry: (count, error) => count < 1 && !needsTeam(error) && !isUnauthenticated(error),
  });
}

export function useDayWorklogs(date: string | undefined) {
  return useQuery({
    queryKey: ['day', date ?? ''],
    queryFn: async (): Promise<DayWorklog[]> => direct()?.dayEntries(date!) ?? unwrap(await api.GET('/me/days/{date}/worklogs', { params: { path: { date: date! } } })),
    enabled: date !== undefined,
  });
}

/** What Jira says the person did on a day. Read when asked for, as it takes many questions. */
export function useDayHints(date: string, enabled = true) {
  return useQuery({
    queryKey: ['hints', date],
    queryFn: async (): Promise<DayHints> => direct()?.day(date) ?? unwrap(await api.GET('/me/days/{date}/hints', { params: { path: { date } } })),
    staleTime: 5 * 60_000,
    enabled,
  });
}

/** Entries that were sent and never answered. Only a phone on its own keeps such notes. */
export function useAttempts() {
  return useQuery({ queryKey: ['attempts'], queryFn: async (): Promise<Attempt[]> => direct()?.attempts() ?? [] });
}

/** Looks in Jira whether one of those was saved. */
export function useSettle() {
  const refresh = useWorkChanged();
  return useMutation({
    mutationFn: async (attempt: Attempt) => {
      const phone = direct();
      if (!phone) throw new Error('This phone is not connected to Jira');
      return phone.settle(attempt);
    },
    onSettled: refresh,
  });
}

/** A ticket as the lists show it; what was logged on it is only known to a server. */
export type Ticket = PhoneTicket & { myLoggedSeconds?: number; loggedInSprintSeconds?: number };
interface TicketList {
  sprint: { name: string; state: string; goal: string | null } | null;
  issues: Ticket[];
}

export function useMySprint() {
  return useQuery({
    queryKey: ['issues', 'my-sprint'],
    queryFn: async (): Promise<TicketList> => direct()?.myTickets() ?? unwrap(await api.GET('/issues', { params: { query: { view: 'my-sprint' } } })),
    placeholderData: keepPreviousData,
    retry: (count, error) => count < 1 && !needsTeam(error) && !isUnauthenticated(error),
  });
}

export function useSearchIssues(q: string) {
  return useQuery({
    queryKey: ['issues', 'search', q],
    queryFn: async (): Promise<Ticket[]> => direct()?.searchTickets(q) ?? unwrap(await api.GET('/issues', { params: { query: defined({ view: 'search' as const, q, limit: 20 }) } })).issues,
    enabled: q.trim().length >= 2,
    placeholderData: keepPreviousData,
  });
}

/** Reads again whatever shows logged time. */
function useWorkChanged() {
  const qc = useQueryClient();
  return () => Promise.all([['summary'], ['day'], ['issues'], ['attempts']].map((queryKey) => qc.invalidateQueries({ queryKey })));
}

export function useLogWork() {
  const refresh = useWorkChanged();
  return useMutation({
    mutationFn: async ({ key, body }: { key: string; body: PhoneLog }): Promise<{ worklog: { timeSpent: string }; warnings: string[] }> =>
      direct()?.logWork(key, body) ?? unwrap(await api.POST('/issues/{key}/worklogs', { params: { path: { key } }, body: defined(body) as LogWorkBody })),
    // Also after a failure: when only the answer was lost, the entry is there.
    onSettled: refresh,
  });
}

export function useEditWork() {
  const refresh = useWorkChanged();
  return useMutation({
    mutationFn: async ({ key, id, body }: { key: string; id: string; body: PhoneLog }): Promise<{ warnings: string[] }> =>
      direct()?.editWork(key, id, body) ?? unwrap(await api.PUT('/issues/{key}/worklogs/{id}', { params: { path: { key, id } }, body: defined(body) as LogWorkBody })),
    onSettled: refresh,
  });
}

export function useDeleteWork() {
  const refresh = useWorkChanged();
  return useMutation({
    mutationFn: async ({ key, id }: { key: string; id: string }): Promise<void> => {
      const phone = direct();
      if (phone) return phone.deleteWork(key, id);
      const result = await api.DELETE('/issues/{key}/worklogs/{id}', { params: { path: { key, id } } });
      if (!result.response.ok) unwrap(result as never);
    },
    onSettled: refresh,
  });
}

/** Everyone's leave, past and planned. */
export function useTimeOff() {
  return useQuery({ queryKey: ['time-off'], queryFn: async () => unwrap(await api.GET('/team/time-off', { params: { query: {} } })), enabled: !phoneSession() });
}

/** The team's holidays and half days. */
export function useTeamCalendar() {
  return useQuery({ queryKey: ['calendar'], queryFn: async () => unwrap(await api.GET('/team/calendar', { params: { query: {} } })) });
}

export function useMembers(enabled: boolean) {
  return useQuery({ queryKey: ['members'], queryFn: async () => unwrap(await api.GET('/team/members')), enabled });
}

export function useSettings(enabled = true) {
  return useQuery({
    queryKey: ['settings'],
    queryFn: async (): Promise<Pick<Settings, 'usesSprints' | 'weekendDays' | 'dailyTargetMinutes'>> => {
      const choices = direct()?.choices;
      return choices ? { usesSprints: choices.sprintBoardId !== null, weekendDays: choices.weekendDays, dailyTargetMinutes: choices.dailyTargetMinutes } : unwrap(await api.GET('/settings'));
    },
    enabled,
  });
}

/** Marks, changes or removes leave. It stays in Workberry and changes what is expected of that person. */
export function useSetTimeOff() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: TimeOffBody) => unwrap(await api.PUT('/team/time-off', { body })),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: ['time-off'] }), qc.invalidateQueries({ queryKey: ['summary'] }), qc.invalidateQueries({ queryKey: ['workday'] })]),
  });
}

export function useSignIn() {
  return useMutation({
    mutationFn: async (body: Omit<TokenSignInBody, 'client'>) => unwrap(await api.POST('/auth/token', { body: { ...body, client: 'mobile' } })),
  });
}

/** Single-user servers: a session for the configured token owner, no credentials needed. */
export function useEnvSignIn() {
  return useMutation({
    mutationFn: async () => unwrap(await api.POST('/auth/env-user', { body: { client: 'mobile' } })),
  });
}

export function useSignOut() {
  return useMutation({
    mutationFn: async () => {
      const result = await api.POST('/auth/sign-out');
      if (!result.response.ok && result.response.status !== 401) unwrap(result);
    },
  });
}

/**
 * The session now works in another team, so nothing cached applies. `clear()` is not enough: it
 * empties the cache but leaves the old data on every screen that is still mounted behind this one.
 */
export async function startOver(qc: QueryClient) {
  await qc.cancelQueries();
  qc.removeQueries({ type: 'inactive' });
  await qc.resetQueries();
}

export function useSwitchTeam() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (teamId: string) => unwrap(await api.PUT('/me/team', { body: { teamId } })),
    onSuccess: () => startOver(qc),
  });
}

export function useReminder() {
  return useQuery({ queryKey: ['reminder'], queryFn: async () => unwrap(await api.GET('/me/reminders')), enabled: !phoneSession() });
}

export function useUpdateReminder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: ReminderPatch) => unwrap(await api.PUT('/me/reminders', { body })),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['reminder'] }),
  });
}

export function useRegisterDevice() {
  return useMutation({
    mutationFn: async (body: { pushToken: string; platform: 'ios' | 'android'; name?: string }) => {
      const result = await api.POST('/me/devices', { body: defined(body) });
      if (!result.response.ok) unwrap(result);
    },
  });
}

/** Today's check-ins and check-outs, and what to be reminded of in the coming week. */
export function useWorkday(enabled = true) {
  return useQuery({
    queryKey: ['workday'],
    queryFn: async (): Promise<Workday> => direct()?.workTimes.get() ?? unwrap(await api.GET('/me/workday')),
    enabled,
    refetchInterval: 30_000,
    retry: (count, error) => count < 1 && !needsTeam(error) && !isUnauthenticated(error),
  });
}

/** Every change answers with the day as it now stands. */
function useWorkdayChange<T>(change: (input: T) => Promise<Workday>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: T) => {
      // An answer still on its way would put the old day back.
      await qc.cancelQueries({ queryKey: ['workday'] });
      return change(input);
    },
    onSuccess: (day) => qc.setQueryData(['workday'], day),
    onError: () => qc.invalidateQueries({ queryKey: ['workday'] }),
  });
}

export const useSetUsualDay = () => useWorkdayChange(async (body: UsualDayBody) => direct()?.workTimes.setUsual(body) ?? unwrap(await api.PUT('/me/workday/usual', { body })));
export const useSetTodayWindows = () => useWorkdayChange(async (windows: UsualDayBody['windows'] | null) => direct()?.workTimes.setToday(windows) ?? unwrap(await api.PUT('/me/workday/today', { body: { windows } })));
export const usePunch = () => useWorkdayChange(async (body: PunchBody) => direct()?.workTimes.punch(body) ?? unwrap(await api.POST('/me/workday/punches', { body })));
export const useUndoPunch = () => useWorkdayChange(async (_: void) => direct()?.workTimes.undo() ?? unwrap(await api.DELETE('/me/workday/punches/last')));
