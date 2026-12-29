/**
 * Someone's meetings, from a calendar file they add or a private link they paste. They are shown to
 * that person only, and nothing is logged by itself: logging starts switched off, and even switched
 * on each meeting is a form they check and save. Kept are the title, the time, their own answer and
 * the link to join; never notes, guests or the file.
 */
import { addDays, isValidDate, joinSite, localDate, localTime, repeatWords, todayIn, toMinutes, zonedToInstant, type MeetingAnswer } from '@workberry/core';
import { issues, meetingCalendars, meetingMarks, meetingRules, meetings, teamMembers, teams, users, worklogs } from '@workberry/db';
import { and, asc, eq, gte, inArray, isNull, lt, or } from 'drizzle-orm';
import { CalendarLinkError, calendarUrl } from '../calendar/fetch';
import { FeedFormatError } from '../calendar/ics';
import { readMeetings, type LeftOutKind, type ReadMeetings } from '../calendar/meetings';
import { calendarsInZip, isZip } from '../calendar/unzip';
import type { AppContext, AppCore } from '../context';
import { getTeam, teamCapacity } from './capacity';
import { badRequest, conflict, HttpError, notFound } from './errors';
import { mirrorIssue } from './sync';

const DAYS_BACK = 30;
const DAYS_AHEAD = 60;
/** The preview tells about this many days. */
const PREVIEW_DAYS = 7;
const PREVIEW_EXAMPLES = 4;
export const MAX_CALENDAR_BYTES = 10 * 1024 * 1024;
const DAY_MS = 86_400_000;

type MeetingCore = Pick<AppCore, 'db' | 'env' | 'envUserId' | 'log' | 'now' | 'secrets' | 'fetchCalendar'>;

export interface MeetingSource {
  /** The calendar file, base64. */
  file?: { name: string; data: string } | undefined;
  url?: string | undefined;
}

export interface MeetingRuleDto {
  series: string;
  title: string;
  issueKey: string | null;
  issueSummary: string | null;
  never: boolean;
}

export interface MeetingSettingsDto {
  /** False when the API has no APP_SECRET to encrypt a link with. */
  canLink: boolean;
  /** Null while no calendar was added. */
  calendar: {
    source: 'file' | 'link';
    host: string | null;
    asOf: string;
    error: string | null;
    logging: boolean;
    remindDays: number | null;
    /** The file is older than they want. */
    old: boolean;
    from: string;
    to: string;
  } | null;
  rules: MeetingRuleDto[];
}

export interface MeetingPreviewDto {
  name: string | null;
  /** Whether that is their address in Jira; null when either is unknown. */
  sameAsJira: boolean | null;
  madeAt: string | null;
  from: string;
  to: string;
  /** In the next seven days. */
  count: number;
  examples: Array<{ title: string; when: string; start: string; end: string }>;
  leftOut: Record<LeftOutKind, number>;
}

export interface MeetingDto {
  id: string;
  series: string;
  title: string;
  /** Minutes since midnight in the team's zone; past 1440 when it runs into the next day. */
  start: number;
  end: number;
  startsAt: string;
  endsAt: string;
  answer: MeetingAnswer;
  join: { url: string; site: string } | null;
  repeats: boolean;
  confidential: boolean;
  issueKey: string | null;
  issueSummary: string | null;
  counted: boolean | null;
  never: boolean;
  logged: { worklogId: string; key: string; minutes: number } | null;
}

export interface DayMeetingsDto {
  date: string;
  calendar: MeetingSettingsDto['calendar'];
  meetings: MeetingDto[];
  leftOut: Record<LeftOutKind, number>;
}

export interface MeetingChoice {
  /** Whether to log it this time; null = as Workberry suggests. */
  counted?: boolean | null | undefined;
  issueKey?: string | undefined;
  /** Use the ticket for every occurrence. */
  remember?: boolean | undefined;
  never?: boolean | undefined;
}

const NOTHING_LEFT_OUT: Record<LeftOutKind, number> = { declined: 0, cancelled: 0, allDay: 0 };

// ---- Reading ---------------------------------------------------------------------------------------

/** The addresses they may be invited by, to find their own answer. */
async function addressesOf(core: MeetingCore, userId: string): Promise<string[]> {
  const [user] = await core.db.select({ email: users.emailAddress }).from(users).where(eq(users.id, userId));
  const own = userId === core.envUserId ? core.env.JIRA_EMAIL : undefined;
  return [user?.email, own].filter((a): a is string => Boolean(a));
}

function linkSecrets(core: MeetingCore) {
  if (!core.secrets) throw new HttpError(503, 'Calendar links are stored encrypted: set APP_SECRET on the API first');
  return core.secrets;
}

/** The calendar in an uploaded file. Of several in one zip, only their own can be told apart, by its address. */
function textOf(file: { name: string; data: string }, addresses: readonly string[]): string {
  const bytes = Buffer.from(file.data, 'base64');
  if (bytes.length > MAX_CALENDAR_BYTES) throw new FeedFormatError('The calendar is larger than 10 MB');
  const wrong = new FeedFormatError(`“${file.name.slice(0, 80)}” is not a calendar. Choose the .zip or .ics file that Export calendar saved.`);
  if (!isZip(bytes)) {
    const text = bytes.toString('utf8');
    if (!/^\uFEFF?\s*BEGIN:VCALENDAR/i.test(text)) throw wrong;
    return text;
  }
  const found = calendarsInZip(bytes, MAX_CALENDAR_BYTES);
  if (found.length === 0) throw wrong;
  const own = found.filter((f) => addresses.some((a) => f.name.toLowerCase().startsWith(a.toLowerCase())));
  const only = found.length === 1 ? found[0] : own.length === 1 ? own[0] : undefined;
  if (!only) throw new FeedFormatError(`That zip holds ${found.length} calendars. Unzip it and choose the one with your own meetings.`);
  return only.text;
}

interface Read extends ReadMeetings {
  from: string;
  to: string;
  today: string;
  addresses: string[];
}

async function read(core: MeetingCore, userId: string, timeZone: string, source: { file: { name: string; data: string } } | { url: URL }): Promise<Read> {
  const addresses = await addressesOf(core, userId);
  const text = 'file' in source ? textOf(source.file, addresses) : await core.fetchCalendar(source.url);
  const today = todayIn(timeZone, core.now());
  const [from, to] = [addDays(today, -DAYS_BACK), addDays(today, DAYS_AHEAD)];
  return { ...readMeetings(text, { timeZone, from, to, addresses }), from, to, today, addresses };
}

function problemOf(error: unknown): string | null {
  return error instanceof CalendarLinkError || error instanceof FeedFormatError ? error.message : null;
}

/** Reads what they gave, with whatever is wrong with it as a plain message. */
async function readSource(ctx: AppContext, { file, url }: MeetingSource): Promise<{ found: Read; link: URL | null }> {
  if (Boolean(file) === Boolean(url)) throw badRequest('Give a calendar file or a link');
  const { timeZone } = await teamCapacity(ctx);
  try {
    const link = url ? calendarUrl(url) : null;
    return { found: await read(ctx, ctx.currentUserId, timeZone, link ? { url: link } : { file: file! }), link };
  } catch (error) {
    const problem = problemOf(error);
    throw problem ? badRequest(problem) : error;
  }
}

/** What a file or link holds. Nothing of it is kept. */
export async function previewMeetings(ctx: AppContext, source: MeetingSource): Promise<MeetingPreviewDto> {
  const { found } = await readSource(ctx, source);
  const { timeZone } = await teamCapacity(ctx);
  const { weekendDays } = await getTeam(ctx);
  const last = addDays(found.today, PREVIEW_DAYS - 1);
  const dateOf = (m: { startsAt: Date }) => localDate(m.startsAt, timeZone);
  const week = found.meetings.filter((m) => dateOf(m) >= found.today && dateOf(m) <= last);

  const shown = new Map<string, MeetingPreviewDto['examples'][number]>();
  for (const m of week) {
    if (shown.has(m.series)) continue;
    // Whether it is on every week shows in the four weeks from today.
    const dates = found.meetings.filter((o) => o.series === m.series && dateOf(o) >= found.today && dateOf(o) < addDays(found.today, 28)).map(dateOf);
    shown.set(m.series, { title: m.title, when: repeatWords(dates, m.repeats, weekendDays), start: localTime(m.startsAt, timeZone), end: localTime(m.endsAt, timeZone) });
  }
  const leftOut = { ...NOTHING_LEFT_OUT };
  for (const one of found.leftOut) if (one.to >= found.today && one.from <= last) leftOut[one.kind] += 1;

  const name = found.name?.toLowerCase();
  return {
    name: found.name,
    sameAsJira: name?.includes('@') && found.addresses.length ? found.addresses.some((a) => a.toLowerCase() === name) : null,
    madeAt: found.madeAt?.toISOString() ?? null,
    from: found.from,
    to: found.to,
    count: week.length,
    examples: [...shown.values()].slice(0, PREVIEW_EXAMPLES),
    leftOut,
  };
}

// ---- Keeping ---------------------------------------------------------------------------------------

type Db = Pick<AppCore['db'], 'select' | 'insert' | 'delete' | 'update'>;

/** Makes someone's meetings exactly what was read. What they decided about earlier ones is only kept while it can be seen. */
async function replaceMeetings(db: Db, userId: string, found: Read, timeZone: string): Promise<void> {
  await db.delete(meetings).where(eq(meetings.userId, userId));
  const rows = found.meetings.map((m) => ({ userId, ...m }));
  for (let i = 0; i < rows.length; i += 500) await db.insert(meetings).values(rows.slice(i, i + 500));
  await db.delete(meetingMarks).where(and(eq(meetingMarks.userId, userId), lt(meetingMarks.startsAt, zonedToInstant(found.from, '00:00', timeZone))));
}

function leftOutByDate(found: Read) {
  const days: Record<string, Partial<Record<LeftOutKind, number>>> = {};
  for (const { kind, from, to } of found.leftOut)
    for (let date = from < found.from ? found.from : from; date <= to && date <= found.to; date = addDays(date, 1)) {
      const day = (days[date] ??= {});
      day[kind] = (day[kind] ?? 0) + 1;
    }
  return days;
}

/** Adds or replaces their calendar. Logging stays as it was, and off the first time, unless they say. */
export async function setMeetingCalendar(ctx: AppContext, source: MeetingSource, logging?: boolean): Promise<MeetingSettingsDto> {
  if (source.url) linkSecrets(ctx);
  const { found, link } = await readSource(ctx, source);
  const { timeZone } = await teamCapacity(ctx);
  const now = ctx.now();
  const values = {
    source: link ? 'link' : 'file',
    urlEnc: link ? linkSecrets(ctx).encrypt(link.href) : null,
    host: link?.hostname ?? null,
    asOf: !link && found.madeAt && found.madeAt < now ? found.madeAt : now,
    error: null,
    fromDate: found.from,
    toDate: found.to,
    leftOut: leftOutByDate(found),
    ...(logging === undefined ? {} : { logging }),
  };
  await ctx.db.transaction(async (tx) => {
    await tx.insert(meetingCalendars).values({ userId: ctx.currentUserId, ...values }).onConflictDoUpdate({ target: meetingCalendars.userId, set: values });
    await replaceMeetings(tx, ctx.currentUserId, found, timeZone);
  });
  return meetingSettings(ctx);
}

/** Forgets everything about their meetings. Their calendar, and what they logged in Jira, stay as they are. */
export async function removeMeetings(ctx: AppContext): Promise<MeetingSettingsDto> {
  await ctx.db.transaction(async (tx) => {
    for (const table of [meetings, meetingMarks, meetingRules, meetingCalendars]) await tx.delete(table).where(eq(table.userId, ctx.currentUserId));
  });
  return meetingSettings(ctx);
}

export async function patchMeetingSettings(ctx: AppContext, patch: { logging?: boolean | undefined; remindDays?: number | null | undefined }): Promise<MeetingSettingsDto> {
  const set = { ...(patch.logging === undefined ? {} : { logging: patch.logging }), ...(patch.remindDays === undefined ? {} : { remindDays: patch.remindDays }) };
  if (Object.keys(set).length) {
    const changed = await ctx.db.update(meetingCalendars).set(set).where(eq(meetingCalendars.userId, ctx.currentUserId)).returning({ userId: meetingCalendars.userId });
    if (!changed.length) throw notFound('Your calendar');
  }
  return meetingSettings(ctx);
}

async function calendarOf(ctx: AppContext) {
  const [row] = await ctx.db.select().from(meetingCalendars).where(eq(meetingCalendars.userId, ctx.currentUserId));
  return row;
}

function calendarDto(row: typeof meetingCalendars.$inferSelect | undefined, now: Date): MeetingSettingsDto['calendar'] {
  if (!row) return null;
  return {
    source: row.source === 'link' ? 'link' : 'file',
    host: row.host,
    asOf: row.asOf.toISOString(),
    error: row.error,
    logging: row.logging,
    remindDays: row.remindDays,
    old: row.source === 'file' && row.remindDays !== null && now.getTime() - row.asOf.getTime() >= row.remindDays * DAY_MS,
    from: row.fromDate,
    to: row.toDate,
  };
}

async function summaries(ctx: AppContext, keys: Array<string | null | undefined>): Promise<Map<string, string>> {
  const wanted = [...new Set(keys.filter((k): k is string => Boolean(k)))];
  if (!wanted.length) return new Map();
  const rows = await ctx.db.select({ key: issues.key, summary: issues.summary }).from(issues).where(inArray(issues.key, wanted));
  return new Map(rows.map((r) => [r.key, r.summary]));
}

export async function meetingSettings(ctx: AppContext): Promise<MeetingSettingsDto> {
  const rules = await ctx.db.select().from(meetingRules).where(eq(meetingRules.userId, ctx.currentUserId)).orderBy(asc(meetingRules.title), asc(meetingRules.series));
  const known = await summaries(ctx, rules.map((r) => r.issueKey));
  return {
    canLink: ctx.secrets !== null,
    calendar: calendarDto(await calendarOf(ctx), ctx.now()),
    rules: rules.map(({ series, title, issueKey, never }) => ({ series, title, issueKey, issueSummary: known.get(issueKey ?? '') ?? null, never })),
  };
}

// ---- One day ---------------------------------------------------------------------------------------

const idOf = (m: { series: string; startsAt: Date }) => `${m.series}-${m.startsAt.getTime()}`;

function parseId(id: string): { series: string; startsAt: Date } {
  const [series, at] = id.split('-');
  return { series: series!, startsAt: new Date(Number(at)) };
}

export async function dayMeetings(ctx: AppContext, date: string): Promise<DayMeetingsDto> {
  if (!isValidDate(date)) throw badRequest(`Invalid date ${date}`);
  const calendar = await calendarOf(ctx);
  const empty: DayMeetingsDto = { date, calendar: calendarDto(calendar, ctx.now()), meetings: [], leftOut: { ...NOTHING_LEFT_OUT, ...calendar?.leftOut[date] } };
  if (!calendar) return empty;

  const userId = ctx.currentUserId;
  const { timeZone } = await teamCapacity(ctx);
  const [from, to] = [zonedToInstant(date, '00:00', timeZone), zonedToInstant(addDays(date, 1), '00:00', timeZone)];
  const within = (table: typeof meetings | typeof meetingMarks) => and(eq(table.userId, userId), gte(table.startsAt, from), lt(table.startsAt, to));
  const rows = await ctx.db.select().from(meetings).where(within(meetings)).orderBy(asc(meetings.startsAt), asc(meetings.endsAt), asc(meetings.title));
  if (!rows.length) return empty;
  const marks = new Map((await ctx.db.select().from(meetingMarks).where(within(meetingMarks))).map((m) => [idOf(m), m]));
  const rules = new Map((await ctx.db.select().from(meetingRules).where(eq(meetingRules.userId, userId))).map((r) => [r.series, r]));

  const loggedAs = [...marks.values()].flatMap((m) => (m.worklogId ? [m.worklogId] : []));
  const entries = await ctx.db
    .select({ id: worklogs.id, key: worklogs.issueKey, startedAt: worklogs.startedAt, seconds: worklogs.timeSpentSeconds })
    .from(worklogs)
    .where(and(eq(worklogs.authorAccountId, userId), or(and(gte(worklogs.startedAt, from), lt(worklogs.startedAt, to)), loggedAs.length ? inArray(worklogs.id, loggedAs) : undefined)));

  const keyOf = (m: (typeof rows)[number]) => marks.get(idOf(m))?.issueKey ?? rules.get(m.series)?.issueKey ?? null;
  const known = await summaries(ctx, rows.map(keyOf));
  return {
    ...empty,
    meetings: rows.map((m) => {
      const id = idOf(m);
      const issueKey = keyOf(m);
      const mark = marks.get(id);
      // Also when it was logged by hand, or the answer got lost: same ticket, same minute.
      const entry = entries.find((e) => e.id === mark?.worklogId) ?? entries.find((e) => e.key === issueKey && e.startedAt.getTime() === m.startsAt.getTime());
      const start = toMinutes(localTime(m.startsAt, timeZone));
      return {
        id,
        series: m.series,
        title: m.title,
        start,
        end: start + Math.round((m.endsAt.getTime() - m.startsAt.getTime()) / 60_000),
        startsAt: m.startsAt.toISOString(),
        endsAt: m.endsAt.toISOString(),
        answer: m.answer as MeetingAnswer,
        join: m.joinUrl && joinSite(m.joinUrl) ? { url: m.joinUrl, site: joinSite(m.joinUrl)! } : null,
        repeats: m.repeats,
        confidential: m.confidential,
        issueKey,
        issueSummary: known.get(issueKey ?? '') ?? null,
        counted: mark?.counted ?? null,
        never: rules.get(m.series)?.never ?? false,
        logged: entry ? { worklogId: entry.id, key: entry.key, minutes: Math.round(entry.seconds / 60) } : null,
      };
    }),
  };
}

async function ownMeeting(ctx: AppContext, id: string) {
  const { series, startsAt } = parseId(id);
  const [row] = await ctx.db.select().from(meetings).where(and(eq(meetings.userId, ctx.currentUserId), eq(meetings.series, series), eq(meetings.startsAt, startsAt)));
  if (!row) throw notFound('That meeting');
  return row;
}

/** Meetings often go on a ticket outside the sprint that nobody here works on, so one we do not have is read from Jira. */
async function ticketFor(ctx: AppContext, key: string): Promise<string> {
  const [known] = await ctx.db.select({ key: issues.key }).from(issues).where(eq(issues.key, key.toUpperCase()));
  const found = known?.key ?? (await mirrorIssue(ctx, key));
  if (!found) throw notFound(`Ticket ${key.toUpperCase()}`);
  return found;
}

async function mark(ctx: AppContext, m: { series: string; startsAt: Date }, set: { counted?: boolean | null; issueKey?: string | null; worklogId?: string }): Promise<void> {
  await ctx.db
    .insert(meetingMarks)
    .values({ userId: ctx.currentUserId, series: m.series, startsAt: m.startsAt, ...set })
    .onConflictDoUpdate({ target: [meetingMarks.userId, meetingMarks.series, meetingMarks.startsAt], set });
}

async function setRule(ctx: AppContext, series: string, title: string, set: { issueKey?: string; never?: boolean }): Promise<void> {
  await ctx.db
    .insert(meetingRules)
    .values({ userId: ctx.currentUserId, series, title, ...set })
    .onConflictDoUpdate({ target: [meetingRules.userId, meetingRules.series], set: { title, ...set } });
  // A rule that says nothing would only be a line in Settings.
  await ctx.db.delete(meetingRules).where(and(eq(meetingRules.userId, ctx.currentUserId), eq(meetingRules.series, series), eq(meetingRules.never, false), isNull(meetingRules.issueKey)));
}

/** What they choose for one meeting: log it this time or not, on which ticket, or never. */
export async function chooseForMeeting(ctx: AppContext, id: string, choice: MeetingChoice): Promise<DayMeetingsDto> {
  const m = await ownMeeting(ctx, id);
  if (choice.issueKey !== undefined) {
    const key = await ticketFor(ctx, choice.issueKey);
    const always = Boolean(choice.remember) && m.repeats;
    if (always) await setRule(ctx, m.series, m.title, { issueKey: key });
    await mark(ctx, m, { issueKey: always ? null : key });
  }
  if (choice.never !== undefined) await setRule(ctx, m.series, m.title, { never: choice.never });
  if (choice.counted !== undefined) await mark(ctx, m, { counted: choice.counted });
  return dayMeetings(ctx, localDate(m.startsAt, (await teamCapacity(ctx)).timeZone));
}

/** Changes what was decided for every occurrence, from the list in Settings. */
export async function changeMeetingRule(ctx: AppContext, series: string, choice: { issueKey?: string | undefined; never?: boolean | undefined }): Promise<MeetingSettingsDto> {
  const [rule] = await ctx.db.select().from(meetingRules).where(and(eq(meetingRules.userId, ctx.currentUserId), eq(meetingRules.series, series)));
  if (!rule) throw notFound('That meeting');
  const issueKey = choice.issueKey === undefined ? undefined : await ticketFor(ctx, choice.issueKey);
  await setRule(ctx, series, rule.title, { ...(issueKey ? { issueKey } : {}), ...(choice.never === undefined ? {} : { never: choice.never }) });
  return meetingSettings(ctx);
}

/** Before a meeting is logged: that it is theirs, and not logged already. */
export async function assertNotLogged(ctx: AppContext, id: string): Promise<void> {
  const m = await ownMeeting(ctx, id);
  const day = await dayMeetings(ctx, localDate(m.startsAt, (await teamCapacity(ctx)).timeZone));
  const logged = day.meetings.find((one) => one.id === id)?.logged;
  if (logged) throw conflict(`This meeting is already logged on ${logged.key}`);
}

export async function markLogged(ctx: AppContext, id: string, worklogId: string): Promise<void> {
  await mark(ctx, parseId(id), { worklogId });
}

// ---- Links, read on a schedule -----------------------------------------------------------------------

/** Reads every private link again. One that fails keeps the meetings it gave last time and says why. */
export async function syncMeetingLinks(core: MeetingCore): Promise<{ checked: number; failed: number }> {
  const rows = await core.db.select().from(meetingCalendars).where(eq(meetingCalendars.source, 'link'));
  let failed = 0;
  for (const row of rows) {
    const same = and(eq(meetingCalendars.userId, row.userId), eq(meetingCalendars.urlEnc, row.urlEnc!));
    try {
      const [team] = await core.db.select({ timeZone: teams.timeZone }).from(teamMembers).innerJoin(teams, eq(teams.id, teamMembers.teamId)).where(eq(teamMembers.userId, row.userId)).orderBy(asc(teams.id)).limit(1);
      const timeZone = team?.timeZone ?? core.env.TEAM_TIMEZONE;
      const found = await read(core, row.userId, timeZone, { url: calendarUrl(linkSecrets(core).decrypt(row.urlEnc!)) });
      await core.db.transaction(async (tx) => {
        // Removed, or replaced, while it was being read: its answer no longer counts.
        const changed = await tx
          .update(meetingCalendars)
          .set({ asOf: core.now(), error: null, fromDate: found.from, toDate: found.to, leftOut: leftOutByDate(found) })
          .where(same)
          .returning({ userId: meetingCalendars.userId });
        if (changed.length) await replaceMeetings(tx, row.userId, found, timeZone);
      });
    } catch (error) {
      failed += 1;
      const problem = problemOf(error);
      if (!problem) core.log.error({ err: error }, 'meeting calendar check failed');
      await core.db.update(meetingCalendars).set({ error: problem ?? 'The calendar could not be read' }).where(same);
    }
  }
  return { checked: rows.length, failed };
}
