/**
 * What Jira says someone worked on during one day: which tickets were theirs and in hand, when, and
 * what they moved or commented on. Read live, for the "Fill this day" suggestions, by the server and
 * by a phone on its own. It writes nothing to Jira.
 */
import { adfToText } from '../adf';
import { AtlassianHttpError, type AtlassianHttp } from '../atlassian/http';
import { getIssueChangelog, getIssueComments, getProjectStatuses, searchIssues, type JiraChangelogEntry, type JiraIssue } from '../atlassian/jira';
import { toMinutes } from '../time/clock';
import { addDays, localTime, parseAtlassianInstant, todayIn, zonedToInstant } from '../time/zone';
import type { FillMoment, FillStretch } from './fill';

/** What is read of each ticket, whatever else the caller asks for. */
export interface DayIssueFields {
  summary: string;
  status?: { name: string; statusCategory?: { key: string } } | null;
  issuetype?: { name: string; hierarchyLevel?: number } | null;
  assignee?: { accountId: string; displayName: string } | null;
  updated?: string;
  created?: string;
}
export const DAY_ISSUE_FIELDS = ['summary', 'status', 'issuetype', 'assignee', 'updated', 'created'] as const;

type DayIssue<F extends DayIssueFields> = JiraIssue<F>;

export interface DayTicket {
  key: string;
  summary: string;
  type: string | null;
  status: string | null;
  jiraUrl: string;
  /** `since`: when it came into that status, which may be days earlier. */
  stretches: Array<FillStretch & { since: string }>;
  moments: FillMoment[];
}

export interface DayEvidence<F extends DayIssueFields> {
  tickets: DayTicket[];
  /** The issues behind `tickets`. */
  issues: JiraIssue<F>[];
  /** Something could not be asked or was too much to read, so a ticket may be missing. */
  partial: boolean;
}

const MAX_ISSUES = 150;
const MAX_COMMENTED = 40;
const COMMENT_SNIPPET = 90;

export interface AssigneeInterval {
  accountId: string;
  displayName: string | null;
  fromAt: Date;
  toAt: Date | null;
}

/** Turns an issue's changelog into who-held-it-when intervals. */
export function assigneeIntervals(
  issue: { changelog?: JiraIssue['changelog']; fields: Pick<DayIssueFields, 'assignee' | 'created'> },
  fullChangelog?: readonly JiraChangelogEntry[],
): AssigneeInterval[] {
  const histories = [...(fullChangelog ?? issue.changelog?.histories ?? [])].sort(
    (a, b) => parseAtlassianInstant(a.created).getTime() - parseAtlassianInstant(b.created).getTime(),
  );
  const changes: Array<{ at: Date; from: string | null; fromName: string | null; to: string | null; toName: string | null }> = [];
  for (const entry of histories) {
    for (const item of entry.items) {
      if (item.field !== 'assignee') continue;
      changes.push({
        at: parseAtlassianInstant(entry.created),
        from: item.from ?? null,
        fromName: item.fromString ?? null,
        to: item.to ?? null,
        toName: item.toString ?? null,
      });
    }
  }
  const createdAt = issue.fields.created ? parseAtlassianInstant(issue.fields.created) : (changes[0]?.at ?? new Date(0));
  const intervals: AssigneeInterval[] = [];
  if (changes.length === 0) {
    if (issue.fields.assignee) {
      intervals.push({ accountId: issue.fields.assignee.accountId, displayName: issue.fields.assignee.displayName, fromAt: createdAt, toAt: null });
    }
    return intervals;
  }
  // Whoever the first change moved it away from held it from creation.
  const first = changes[0]!;
  if (first.from) intervals.push({ accountId: first.from, displayName: first.fromName, fromAt: createdAt, toAt: first.at });
  changes.forEach((change, index) => {
    if (!change.to) return;
    const next = changes[index + 1];
    intervals.push({ accountId: change.to, displayName: change.toName, fromAt: change.at, toAt: next ? next.at : null });
  });
  return intervals;
}

interface StatusInterval {
  status: string;
  from: Date;
  to: Date | null;
}

/** Turns an issue's changelog into which status it was in when. */
export function statusIntervals(current: string | null, created: Date, histories: readonly JiraChangelogEntry[]): StatusInterval[] {
  const changes = histories
    .flatMap((entry) => entry.items.filter((item) => item.field === 'status').map((item) => ({ at: parseAtlassianInstant(entry.created), from: item.fromString ?? '', to: String(item.toString ?? '') })))
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  if (!changes.length) return current ? [{ status: current, from: created, to: null }] : [];
  return [
    { status: changes[0]!.from, from: created, to: changes[0]!.at },
    ...changes.map((change, i) => ({ status: change.to, from: change.at, to: changes[i + 1]?.at ?? null })),
  ];
}

export interface DayQuestion {
  accountId: string;
  projectKey: string;
  /** `YYYY-MM-DD`, today or earlier. */
  date: string;
  timeZone: string;
  now: Date;
  /** The status that counts as work in hand. */
  workStatus: string;
  /** Where people open the site, for links. */
  siteUrl: string;
  /** Beyond `DAY_ISSUE_FIELDS`. */
  fields?: readonly string[];
}

export async function readDay<F extends DayIssueFields = DayIssueFields>(jira: AtlassianHttp, question: DayQuestion): Promise<DayEvidence<F>> {
  const { accountId, projectKey, date, timeZone, now, workStatus, siteUrl } = question;
  const dayStart = zonedToInstant(date, '00:00', timeZone);
  const dayEnd = zonedToInstant(addDays(date, 1), '00:00', timeZone);
  const until = date === todayIn(timeZone, now) ? now : dayEnd;
  const minuteOf = (at: Date) => (at >= dayEnd ? 24 * 60 : toMinutes(localTime(at, timeZone)));

  let partial = false;
  const fields = [...new Set<string>([...DAY_ISSUE_FIELDS, ...(question.fields ?? [])])];
  const found = new Map<string, DayIssue<F>>();
  const search = async (jql: string) => {
    let read = 0;
    for await (const issue of searchIssues<F>(jira, { jql, fields, expand: 'changelog' })) {
      if (read++ >= MAX_ISSUES) {
        partial = true;
        return;
      }
      found.set(issue.id, issue);
    }
  };
  // Jira reads dates in the zone of the person's own profile, so ask from a day earlier and sort it out here.
  const since = addDays(date, -1);
  const project = `project = "${projectKey}"`;
  await search(`${project} AND assignee = currentUser() AND (statusCategory = 4 OR updated >= "${since}") ORDER BY updated ASC`);
  try {
    // Tickets passed on since, and other people's they did something on.
    await search(`${project} AND updated >= "${since}" AND (assignee WAS currentUser() OR issuekey IN updatedBy("${accountId}", "${since}", "${addDays(date, 2)}")) ORDER BY updated ASC`);
  } catch (error) {
    // Asking about the past is not something every site allows; what is theirs now still helps.
    if (!(error instanceof AtlassianHttpError && error.status === 400)) throw error;
    partial = true;
  }

  const categories = new Map((await getProjectStatuses(jira, projectKey)).map((s) => [s.name.toLowerCase(), s.statusCategory?.key]));
  const isWork = (status: string) => status.trim().toLowerCase() === workStatus.trim().toLowerCase();
  const updatedSince = (issue: DayIssue<F>) => !issue.fields.updated || parseAtlassianInstant(issue.fields.updated) >= dayStart;
  const commented = [...found.values()].filter(updatedSince);
  if (commented.length > MAX_COMMENTED) partial = true;
  const readComments = new Set(commented.slice(0, MAX_COMMENTED).map((i) => i.id));

  const tickets = await Promise.all(
    [...found.values()].map(async (issue): Promise<DayTicket | null> => {
      const log = issue.changelog;
      const histories = log && log.total > log.histories.length ? await getIssueChangelog(jira, issue.key) : (log?.histories ?? []);
      const created = issue.fields.created ? parseAtlassianInstant(issue.fields.created) : new Date(0);
      const mine = assigneeIntervals(issue, histories).filter((i) => i.accountId === accountId);

      const stretches: DayTicket['stretches'] = [];
      // An epic stays in progress for months; that says nothing about a day.
      const container = (issue.fields.issuetype?.hierarchyLevel ?? 0) > 0;
      for (const at of container ? [] : statusIntervals(issue.fields.status?.name ?? null, created, histories)) {
        const working = isWork(at.status);
        if (!working && categories.get(at.status.toLowerCase()) !== 'indeterminate') continue;
        for (const held of mine) {
          const from = Math.max(at.from.getTime(), held.fromAt.getTime(), dayStart.getTime());
          const to = Math.min(at.to?.getTime() ?? Infinity, held.toAt?.getTime() ?? Infinity, until.getTime());
          if (to <= from) continue;
          const span = { start: minuteOf(new Date(from)), end: minuteOf(new Date(to)) };
          if (span.end > span.start) stretches.push({ ...span, status: at.status, working, since: at.from.toISOString() });
        }
      }

      const moments: FillMoment[] = [];
      const onDay = (at: Date) => at >= dayStart && at < dayEnd;
      for (const entry of histories) {
        const at = parseAtlassianInstant(entry.created);
        if (entry.author?.accountId !== accountId || !onDay(at)) continue;
        for (const item of entry.items) if (item.field === 'status') moments.push({ at: minuteOf(at), kind: 'moved', text: `${item.fromString ?? '?'} → ${String(item.toString ?? '?')}` });
      }
      if (readComments.has(issue.id)) {
        for (const comment of await getIssueComments(jira, issue.key)) {
          const at = parseAtlassianInstant(comment.created);
          if (comment.author?.accountId !== accountId || !onDay(at)) continue;
          const text = adfToText(comment.body).replace(/\s+/g, ' ').trim();
          moments.push({ at: minuteOf(at), kind: 'commented', text: text.length > COMMENT_SNIPPET ? `${text.slice(0, COMMENT_SNIPPET)}…` : text });
        }
      }
      if (!stretches.length && !moments.length) return null;
      return {
        key: issue.key,
        summary: issue.fields.summary,
        type: issue.fields.issuetype?.name ?? null,
        status: issue.fields.status?.name ?? null,
        jiraUrl: `${siteUrl.replace(/\/+$/, '')}/browse/${issue.key}`,
        stretches: stretches.sort((a, b) => a.start - b.start),
        moments: moments.sort((a, b) => a.at - b.at),
      };
    }),
  );
  const shown = tickets.filter((t) => t !== null).sort((a, b) => a.key.localeCompare(b.key, 'en', { numeric: true }));
  const keys = new Set(shown.map((t) => t.key));
  return { tickets: shown, issues: [...found.values()].filter((i) => keys.has(i.key)), partial };
}
