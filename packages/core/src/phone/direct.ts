/**
 * Workberry on a phone without a server: reads and writes Jira as the person whose token it has, and
 * keeps the rest (work times, choices) on the phone. Everything shown is read from Jira when asked.
 *
 * An entry is never sent twice. Before one is sent, the phone notes what it is about to send; the note
 * goes away only once Jira says yes or no. When the answer is lost, the ticket's day stays closed for
 * new entries until `settle` has looked in Jira, also after the app was closed.
 */
import { adfToText, textToAdf } from '../adf/index';
import { AtlassianHttpError, type AtlassianHttp } from '../atlassian/http';
import { createWorklog, deleteWorklog, getBoardSprints, getIssue, getIssueWorklogs, searchIssues, updateWorklog, type JiraIssue, type JiraWorklog } from '../atlassian/jira';
import { formatDuration } from '../time/duration';
import { isValidTime } from '../time/clock';
import { addDays, eachDate, firstWeekday, formatDateLabel, isValidDate, isWeekend, localDate, localTime, parseAtlassianInstant, startOfWeek, todayIn, toAtlassianInstant, zonedToInstant } from '../time/zone';
import { readDay, type DayTicket } from '../workday/evidence';
import type { AtWork } from '../workday/today';
import { JiraUnreachable, PhoneError } from './connection';
import type { PhoneChoices, PhonePerson } from './setup';
import { readJson, writeJson, type PhoneStore } from './store';
import { createWorkTimes } from './worktimes';

const ATTEMPTS = 'attempts';
const RECENT = 'recent';
/** Jira's search needs a while to know of a new entry; by then it does. */
const RECENT_MS = 2 * 86_400_000;
const MAX_RECENT = 20;
const HOUR = 3_600_000;
/** An answer is shared for this long, so one screen does not ask the same thing twice. */
const SHARE_MS = 5000;
const MAX_FOUND = 20;
const LONG_DAY = 12 * 60;

export interface PhoneEntry {
  id: string;
  issueId: string;
  issueKey: string;
  issueSummary: string;
  authorAccountId: string;
  authorDisplayName: string;
  startedAt: string;
  startedDate: string;
  startedTime: string;
  timeSpentSeconds: number;
  timeSpent: string;
  commentText: string | null;
  mine: boolean;
  jiraUpdatedAt: string | null;
}

export interface PhoneTicket {
  id: string;
  key: string;
  summary: string;
  type: string | null;
  status: string | null;
  statusCategory: string | null;
}

export interface PhoneLog {
  timeSpentSeconds: number;
  date: string;
  time: string;
  comment?: string;
}

/** An entry that was sent and never answered. */
export interface Attempt {
  key: string;
  date: string;
  time: string;
  timeSpentSeconds: number;
  /** ISO */
  startedAt: string;
  /** Equal entries that were there before. */
  known: string[];
}

export class Unconfirmed extends Error {
  constructor(
    readonly attempt: Attempt,
    message: string,
  ) {
    super(message);
    this.name = 'Unconfirmed';
  }
}

export interface PhoneDay extends AtWork {
  date: string;
  targetMinutes: number;
  workStatus: string;
  tickets: DayTicket[];
  partial: boolean;
}

interface TicketFields {
  summary: string;
  status?: { name: string; statusCategory?: { key: string } } | null;
  issuetype?: { name: string } | null;
  assignee?: { accountId: string } | null;
}
const TICKET_FIELDS = ['summary', 'status', 'issuetype', 'assignee'] as const;

export interface DirectOptions {
  jira: AtlassianHttp;
  store: PhoneStore;
  person: PhonePerson;
  choices: PhoneChoices;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
}

export type Direct = ReturnType<typeof createDirect>;

export function createDirect({ jira, store, person, choices, now = () => new Date(), sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }: DirectOptions) {
  const { timeZone, projectKey, dailyTargetMinutes, weekendDays, workStatus } = choices;
  const isOff = (date: string) => isWeekend(date, weekendDays);
  const target = (date: string) => (isOff(date) ? 0 : dailyTargetMinutes);
  const today = () => todayIn(timeZone, now());
  const midnight = (date: string) => zonedToInstant(date, '00:00', timeZone);
  const project = `project = "${projectKey}"`;
  const workdays = createWorkTimes({ store, timeZone, isWeekend: isOff, now });

  // ---- What is logged ---------------------------------------------------------------------

  const entryOf = (issue: { id: string; key: string; summary: string }, w: JiraWorklog): PhoneEntry => {
    const at = parseAtlassianInstant(w.started);
    return {
      id: w.id,
      issueId: issue.id,
      issueKey: issue.key,
      issueSummary: issue.summary,
      authorAccountId: w.author.accountId,
      authorDisplayName: w.author.displayName,
      startedAt: at.toISOString(),
      startedDate: localDate(at, timeZone),
      startedTime: localTime(at, timeZone),
      timeSpentSeconds: w.timeSpentSeconds,
      timeSpent: formatDuration(w.timeSpentSeconds),
      commentText: w.comment ? adfToText(w.comment) || null : null,
      mine: w.author.accountId === person.accountId,
      jiraUpdatedAt: w.updated ? parseAtlassianInstant(w.updated).toISOString() : null,
    };
  };

  const recent = async () => ((await readJson<Array<{ key: string; at: number }>>(store, RECENT)) ?? []).filter((r) => now().getTime() - r.at < RECENT_MS);
  /** Only spares the wait for Jira's search, so failing to keep it is no reason to call a saved entry failed. */
  async function remember(key: string): Promise<void> {
    const others = (await recent()).filter((r) => r.key !== key);
    await writeJson(store, RECENT, [{ key, at: now().getTime() }, ...others].slice(0, MAX_RECENT)).catch(() => undefined);
  }

  /** Everything the person logged from one day to another, on any ticket, newest first. */
  async function readEntries(first: string, last: string): Promise<PhoneEntry[]> {
    const from = midnight(first);
    const to = midnight(addDays(last, 1));
    const found = new Map<string, { id: string; key: string; summary: string }>();
    // Jira reads dates in the zone of the person's own profile, so ask for a day more on each side.
    const jql = `worklogAuthor = currentUser() AND worklogDate >= "${addDays(first, -1)}" AND worklogDate <= "${addDays(last, 1)}"`;
    for await (const issue of searchIssues<{ summary: string }>(jira, { jql, fields: ['summary'] })) found.set(issue.key, { id: issue.id, key: issue.key, summary: issue.fields.summary });
    const unknown = (await recent()).filter((r) => !found.has(r.key));
    await Promise.all(
      unknown.map(async ({ key }) => {
        try {
          const issue = await getIssue<{ summary: string }>(jira, key, { fields: ['summary'] });
          found.set(issue.key, { id: issue.id, key: issue.key, summary: issue.fields.summary });
        } catch (error) {
          if (!(error instanceof AtlassianHttpError && error.status === 404)) throw error; // deleted since
        }
      }),
    );
    const between = { from: new Date(from.getTime() - HOUR), to };
    const lists = await Promise.all(
      [...found.values()].map(async (issue) =>
        (await getIssueWorklogs(jira, issue.key, undefined, between))
          .filter((w) => {
            const at = parseAtlassianInstant(w.started);
            return w.author.accountId === person.accountId && at >= from && at < to;
          })
          .map((w) => entryOf(issue, w)),
      ),
    );
    return lists.flat().sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  const shared = new Map<string, { at: number; entries: Promise<PhoneEntry[]> }>();
  function weekEntries(date: string): { first: string; entries: Promise<PhoneEntry[]> } {
    const first = startOfWeek(date, firstWeekday(weekendDays));
    const kept = shared.get(first);
    if (kept && now().getTime() - kept.at < SHARE_MS) return { first, entries: kept.entries };
    const entries = readEntries(first, addDays(first, 6));
    shared.set(first, { at: now().getTime(), entries });
    entries.catch(() => shared.get(first)?.entries === entries && shared.delete(first));
    return { first, entries };
  }

  const dayEntries = async (date: string) => (await weekEntries(date).entries).filter((e) => e.startedDate === date);
  const minutesOf = (entries: readonly PhoneEntry[]) => entries.reduce((sum, e) => sum + e.timeSpentSeconds / 60, 0);

  async function summary() {
    const date = today();
    const { first, entries } = weekEntries(date);
    const all = await entries;
    const on = (day: string) => minutesOf(all.filter((e) => e.startedDate === day));
    const loggedMinutes = on(date);
    const targetMinutes = target(date);
    const status: 'good' | 'warning' | 'critical' | 'off' =
      targetMinutes === 0 ? 'off' : loggedMinutes >= targetMinutes ? 'good' : localTime(now(), timeZone) >= '15:00' && loggedMinutes < targetMinutes / 2 ? 'critical' : 'warning';
    return {
      date,
      timeZone,
      today: { loggedMinutes, targetMinutes, remainingMinutes: Math.max(0, targetMinutes - loggedMinutes), status },
      week: eachDate(first, addDays(first, 6)).map((day) => ({ date: day, loggedMinutes: on(day), capacityMinutes: target(day), isToday: day === date, weekend: isOff(day) })),
      sprint: null,
    };
  }

  // ---- Tickets ----------------------------------------------------------------------------

  const ticketOf = ({ id, key, fields }: JiraIssue<TicketFields>): PhoneTicket => ({
    id,
    key,
    summary: fields.summary,
    type: fields.issuetype?.name ?? null,
    status: fields.status?.name ?? null,
    statusCategory: fields.status?.statusCategory?.key ?? null,
  });
  async function find(jql: string, limit = 200): Promise<PhoneTicket[]> {
    const out: PhoneTicket[] = [];
    for await (const issue of searchIssues<TicketFields>(jira, { jql, fields: TICKET_FIELDS, pageSize: Math.min(limit, 100) })) {
      out.push(ticketOf(issue));
      if (out.length >= limit) break;
    }
    return out;
  }

  /** The person's tickets in the running sprint; without one, what is open or was touched this week. */
  async function myTickets(): Promise<{ sprint: { name: string; state: string; goal: string | null } | null; issues: PhoneTicket[] }> {
    const mine = `${project} AND assignee = currentUser()`;
    const [sprint] = choices.sprintBoardId === null ? [] : (await getBoardSprints(jira, choices.sprintBoardId, 'active')).filter((s) => s.state === 'active');
    if (sprint) return { sprint: { name: sprint.name, state: sprint.state, goal: sprint.goal || null }, issues: await find(`${mine} AND sprint = ${sprint.id} ORDER BY updated DESC`) };
    return { sprint: null, issues: await find(`${mine} AND (statusCategory != 3 OR updated >= "${startOfWeek(today(), firstWeekday(weekendDays))}") ORDER BY updated DESC`) };
  }

  /** By key or number, or by the words of the summary. */
  async function searchTickets(text: string): Promise<PhoneTicket[]> {
    const typed = text.trim();
    const key = /^[a-z][a-z0-9_]*-\d+$/i.test(typed) ? typed.toUpperCase() : /^\d+$/.test(typed) ? `${projectKey}-${typed}` : null;
    if (key) {
      try {
        return [ticketOf(await getIssue<TicketFields>(jira, key, { fields: TICKET_FIELDS }))];
      } catch (error) {
        if (!(error instanceof AtlassianHttpError && error.status === 404)) throw error;
        return [];
      }
    }
    // Only letters and digits go into the question; the rest means something to Jira's search.
    const words = typed.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    if (!words.length) return [];
    return find(`(${project} OR assignee = currentUser()) AND ${words.map((word) => `summary ~ "${word}*"`).join(' AND ')} ORDER BY updated DESC`, MAX_FOUND);
  }

  /** What Jira says the person did on a day, for "Fill this day". */
  async function day(date: string): Promise<PhoneDay> {
    if (!isValidDate(date) || date > today()) throw new PhoneError(`${date} is still to come`);
    const targetMinutes = target(date);
    const [spans, { tickets, partial }] = await Promise.all([
      workdays.on(date, targetMinutes),
      readDay(jira, { accountId: person.accountId, projectKey, date, timeZone, now: now(), workStatus, siteUrl: jira.siteUrl }),
    ]);
    return { date, targetMinutes, ...spans, workStatus, tickets, partial };
  }

  // ---- Writing ----------------------------------------------------------------------------

  /** One write at a time, so each sees what the one before it left. */
  let last: Promise<unknown> = Promise.resolve();
  function inTurn<T>(write: () => Promise<T>): Promise<T> {
    const next = last.then(write, write);
    last = next.catch(() => undefined);
    return next.finally(() => shared.clear());
  }

  const attempts = async () => (await readJson<Attempt[]>(store, ATTEMPTS)) ?? [];
  const same = (a: { key: string; date: string }, b: { key: string; date: string }) => a.key === b.key && a.date === b.date;
  async function forget(attempt: { key: string; date: string }): Promise<void> {
    await writeJson(store, ATTEMPTS, (await attempts()).filter((a) => !same(a, attempt)));
  }

  /** The person's entries on a ticket that look exactly like this one. */
  async function equals({ key, startedAt, timeSpentSeconds }: Pick<Attempt, 'key' | 'startedAt' | 'timeSpentSeconds'>): Promise<JiraWorklog[]> {
    const at = Date.parse(startedAt);
    const list = await getIssueWorklogs(jira, key, undefined, { from: new Date(at - HOUR), to: new Date(at + HOUR) });
    return list.filter((w) => w.author.accountId === person.accountId && w.timeSpentSeconds === timeSpentSeconds && parseAtlassianInstant(w.started).getTime() === at);
  }

  function check({ timeSpentSeconds: seconds, date, time }: Partial<PhoneLog>): void {
    if (seconds !== undefined && !(seconds >= 60 && seconds <= 24 * 3600)) throw new PhoneError('One entry is between 1m and 24h');
    if (date !== undefined && !isValidDate(date)) throw new PhoneError(`${date} is not a date`);
    if (time !== undefined && !isValidTime(time)) throw new PhoneError('Use 24h time, like 14:30');
  }
  const refuseFuture = (date: string) => {
    if (date > today()) throw new PhoneError(`${formatDateLabel(date)} is still to come. Pick today or an earlier day.`);
  };
  /** Jira keeps whole minutes. */
  const wholeMinutes = (seconds: number) => Math.round(seconds / 60) * 60;

  async function warnings(date: string): Promise<string[]> {
    shared.clear();
    const minutes = await dayEntries(date).then(minutesOf, () => 0);
    return minutes > LONG_DAY ? [`${formatDateLabel(date)} now has ${formatDuration(minutes * 60)} logged`] : [];
  }

  const logWork = (issueKey: string, input: PhoneLog) =>
    inTurn(async (): Promise<{ worklog: { timeSpent: string }; warnings: string[] }> => {
      check(input);
      refuseFuture(input.date);
      const key = issueKey.toUpperCase();
      const waiting = (await attempts()).find((a) => same(a, { key, date: input.date }));
      if (waiting) throw new Unconfirmed(waiting, 'An earlier entry on this ticket and day may already be saved. Check first, so it is not logged twice.');

      const startedAt = zonedToInstant(input.date, input.time, timeZone);
      const about = { key, date: input.date, time: input.time, timeSpentSeconds: wholeMinutes(input.timeSpentSeconds), startedAt: startedAt.toISOString() };
      let known: string[];
      try {
        known = (await equals(about)).map((w) => w.id);
      } catch (error) {
        if (error instanceof JiraUnreachable) throw new PhoneError('Jira could not be reached, so nothing was logged. Try again when you are online.');
        throw error;
      }
      const attempt: Attempt = { ...about, known };
      await writeJson(store, ATTEMPTS, [...(await attempts()), attempt]);
      const comment = input.comment?.trim();
      try {
        await createWorklog(jira, key, { timeSpentSeconds: attempt.timeSpentSeconds, started: toAtlassianInstant(startedAt, timeZone), ...(comment ? { comment: textToAdf(comment) } : {}) });
      } catch (error) {
        const refused = error instanceof AtlassianHttpError && error.status >= 400 && error.status < 500 && error.status !== 408;
        if (!refused) {
          throw new Unconfirmed(
            attempt,
            error instanceof JiraUnreachable
              ? 'The connection dropped before Jira answered, so this may already be saved. Check first, so it is not logged twice.'
              : 'Jira had a problem and did not say whether this was saved. Check first, so it is not logged twice.',
          );
        }
        await forget(attempt);
        throw error;
      }
      await remember(key);
      await forget(attempt);
      return { worklog: { timeSpent: formatDuration(attempt.timeSpentSeconds) }, warnings: await warnings(input.date) };
    });

  /** Looks in Jira for an entry that was never answered, and opens the ticket's day again. */
  const settle = (attempt: { key: string; date: string }) =>
    inTurn(async (): Promise<{ saved: boolean; timeSpent: string }> => {
      const waiting = (await attempts()).find((a) => same(a, attempt));
      if (!waiting) throw new PhoneError('This was already checked.');
      const look = async () => {
        try {
          return (await equals(waiting)).some((w) => !waiting.known.includes(w.id));
        } catch (error) {
          if (error instanceof AtlassianHttpError && error.status === 404) return false; // the ticket is gone, and the entry with it
          throw error;
        }
      };
      // A request can still be on its way when its answer is given up on, so "no" is asked twice.
      const saved = (await look()) || (await sleep(3000).then(look));
      if (saved) await remember(waiting.key);
      await forget(waiting);
      return { saved, timeSpent: formatDuration(waiting.timeSpentSeconds) };
    });

  async function own(key: string, id: string): Promise<JiraWorklog> {
    const entry = (await getIssueWorklogs(jira, key)).find((w) => w.id === id);
    if (!entry) throw new PhoneError('This entry is no longer in Jira.');
    if (entry.author.accountId !== person.accountId) throw new PhoneError('You can only change your own entries.');
    return entry;
  }

  /** Changing or deleting twice does no harm, so a lost answer only means trying again. */
  function again(error: unknown): never {
    if (error instanceof JiraUnreachable) throw new PhoneError('The connection dropped before Jira answered. Trying again is safe.');
    throw error;
  }

  const editWork = (key: string, id: string, input: PhoneLog) =>
    inTurn(async (): Promise<{ warnings: string[] }> => {
      check(input);
      const entry = entryOf({ id: '', key, summary: '' }, await own(key, id));
      if (input.date !== entry.startedDate) refuseFuture(input.date);
      const moved = input.date !== entry.startedDate || input.time !== entry.startedTime;
      const startedAt = moved ? zonedToInstant(input.date, input.time, timeZone) : new Date(entry.startedAt);
      const comment = (input.comment ?? '').trim();
      await updateWorklog(jira, key, id, {
        timeSpentSeconds: wholeMinutes(input.timeSpentSeconds),
        started: toAtlassianInstant(startedAt, timeZone),
        // Unchanged, it stays out, so links and formatting made in Jira survive.
        ...(comment !== (entry.commentText ?? '').trim() ? { comment: textToAdf(comment) } : {}),
      }).catch(again);
      await remember(key);
      return { warnings: await warnings(input.date) };
    });

  const deleteWork = (key: string, id: string) =>
    inTurn(async (): Promise<void> => {
      await own(key, id);
      try {
        await deleteWorklog(jira, key, id);
      } catch (error) {
        // It was there a moment ago: an earlier try got through.
        if (!(error instanceof AtlassianHttpError && error.status === 404)) again(error);
      }
    });

  return { person, choices, summary, dayEntries, day, myTickets, searchTickets, attempts, logWork, settle, editWork, deleteWork, workTimes: workdays };
}

