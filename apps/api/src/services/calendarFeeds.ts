/**
 * Automatic leave: calendar links read on a schedule. Workday (or the person) puts approved leave
 * in a calendar, the calendar has an ICS link, and Workberry copies the days off from it. A sync
 * replaces only what an earlier sync wrote, so a cancelled leave goes away. What someone set by hand
 * wins, except where the calendar says the same: then the calendar takes over, or a leave typed in
 * before connecting would outlive its cancellation. Only dates are stored for a person, never what the calendar calls them.
 */
import { addDays, todayIn } from '@workberry/core';
import { calendarDays, calendarFeeds, memberDayOverrides, teamMembers, teams } from '@workberry/db';
import { and, asc, eq, gte, isNotNull, lte, notInArray } from 'drizzle-orm';
import { CalendarLinkError, calendarUrl } from '../calendar/fetch';
import { FeedFormatError, readFeedDays, type FeedDay } from '../calendar/ics';
import type { AppContext, AppCore } from '../context';
import { badRequest, conflict, HttpError, notFound } from './errors';
import { isLead, requireLead } from './team';

/** Leave already behind us stays as it was; a week back still picks up late corrections. */
const DAYS_BACK = 7;
const DAYS_AHEAD = 400;

type FeedRow = typeof calendarFeeds.$inferSelect;
type FeedCore = Pick<AppCore, 'db' | 'log' | 'now' | 'secrets' | 'fetchCalendar'>;

export interface CalendarFeedDto {
  id: number;
  /** Null for the team's holidays. */
  accountId: string | null;
  host: string;
  error: string | null;
  checkedAt: string | null;
  okAt: string | null;
  /** Days off it gives from today on. */
  daysAhead: number;
}

export interface FeedInput {
  accountId: string | null;
  url: string;
}

function secretsOf(core: FeedCore) {
  if (!core.secrets) throw new HttpError(503, 'Calendar links are stored encrypted: set APP_SECRET on the API first');
  return core.secrets;
}

async function mayManage(ctx: AppContext, accountId: string | null): Promise<void> {
  if (accountId === null) return requireLead(ctx, "connect the team's holiday calendar");
  if (accountId !== ctx.currentUserId) await requireLead(ctx, "connect someone else's calendar");
  const [member] = await ctx.db
    .select({ userId: teamMembers.userId })
    .from(teamMembers)
    .where(and(eq(teamMembers.teamId, ctx.teamId), eq(teamMembers.userId, accountId)));
  if (!member) throw notFound(`Member ${accountId}`);
}

async function clockOf(core: FeedCore, teamId: string): Promise<{ timeZone: string; weekendDays: number[] }> {
  const [team] = await core.db.select({ timeZone: teams.timeZone, weekendDays: teams.weekendDays }).from(teams).where(eq(teams.id, teamId));
  if (!team) throw notFound('Team');
  return team;
}

async function readFeed(core: FeedCore, teamId: string, accountId: string | null, url: URL): Promise<{ days: FeedDay[]; from: string; to: string; today: string }> {
  const { timeZone, weekendDays } = await clockOf(core, teamId);
  const today = todayIn(timeZone, core.now());
  const [from, to] = [addDays(today, -DAYS_BACK), addDays(today, DAYS_AHEAD)];
  const days = readFeedDays(await core.fetchCalendar(url), { of: accountId === null ? 'team' : 'person', timeZone, weekendDays, from, to });
  return { days, from, to, today };
}

/** What went wrong in words for the person who pasted the link; anything unexpected is ours to log. */
function linkProblem(error: unknown): string | null {
  return error instanceof CalendarLinkError || error instanceof FeedFormatError ? error.message : null;
}

async function asBadRequest<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    const problem = linkProblem(error);
    throw problem ? badRequest(problem) : error;
  }
}

/** What a link would bring in, without saving anything. */
export async function previewFeed(ctx: AppContext, input: FeedInput): Promise<{ host: string; days: FeedDay[] }> {
  await mayManage(ctx, input.accountId);
  return asBadRequest(async () => {
    const url = calendarUrl(input.url);
    const { days, today } = await readFeed(ctx, ctx.teamId, input.accountId, url);
    return { host: url.hostname, days: days.filter((d) => d.date >= today) };
  });
}

/** Saves the link and copies its days in at once. A link that does not work is not saved. */
export async function connectFeed(ctx: AppContext, input: FeedInput): Promise<CalendarFeedDto> {
  await mayManage(ctx, input.accountId);
  const secrets = secretsOf(ctx);
  const url = await asBadRequest(async () => calendarUrl(input.url));
  const others = await ctx.db.select().from(calendarFeeds).where(eq(calendarFeeds.teamId, ctx.teamId));
  if (others.some((feed) => feed.userId !== input.accountId && secrets.decrypt(feed.urlEnc) === url.href)) throw conflict('Another person already uses this link. Each calendar belongs to one person.');

  const read = await asBadRequest(() => readFeed(ctx, ctx.teamId, input.accountId, url));
  const now = ctx.now();
  const values = { urlEnc: secrets.encrypt(url.href), host: url.hostname, error: null, checkedAt: now, okAt: now, createdBy: ctx.currentUserId };
  const [feed] = await ctx.db
    .insert(calendarFeeds)
    .values({ teamId: ctx.teamId, userId: input.accountId, ...values })
    .onConflictDoUpdate({ target: [calendarFeeds.teamId, calendarFeeds.userId], set: values })
    .returning();
  await store(ctx, feed!, read);
  return (await listFeeds(ctx)).find((f) => f.id === feed!.id)!;
}

/** Stops reading a calendar. Its days from today on go with it; days already past stay as history. */
export async function disconnectFeed(ctx: AppContext, id: number): Promise<void> {
  const [feed] = await ctx.db.select().from(calendarFeeds).where(and(eq(calendarFeeds.id, id), eq(calendarFeeds.teamId, ctx.teamId)));
  if (!feed) throw notFound(`Calendar ${id}`);
  await mayManage(ctx, feed.userId);
  const today = todayIn((await clockOf(ctx, ctx.teamId)).timeZone, ctx.now());
  await ctx.db.delete(calendarFeeds).where(eq(calendarFeeds.id, id));
  await replaceDays(ctx.db, feed, [], today, addDays(today, 2 * DAYS_AHEAD));
}

/** Leads see every calendar; everyone else their own and the team's. Never the links themselves. */
export async function listFeeds(ctx: AppContext): Promise<CalendarFeedDto[]> {
  const lead = await isLead(ctx);
  const feeds = await ctx.db.select().from(calendarFeeds).where(eq(calendarFeeds.teamId, ctx.teamId)).orderBy(asc(calendarFeeds.id));
  const today = todayIn((await clockOf(ctx, ctx.teamId)).timeZone, ctx.now());
  const [leave, holidays] = await Promise.all([
    ctx.db
      .select({ userId: memberDayOverrides.userId })
      .from(memberDayOverrides)
      .where(and(eq(memberDayOverrides.teamId, ctx.teamId), eq(memberDayOverrides.source, 'calendar'), gte(memberDayOverrides.date, today))),
    ctx.db
      .select({ date: calendarDays.date })
      .from(calendarDays)
      .where(and(eq(calendarDays.teamId, ctx.teamId), eq(calendarDays.source, 'calendar'), gte(calendarDays.date, today))),
  ]);
  return feeds
    .filter((feed) => lead || feed.userId === null || feed.userId === ctx.currentUserId)
    .map((feed) => ({
      id: feed.id,
      accountId: feed.userId,
      host: feed.host,
      error: feed.error,
      checkedAt: feed.checkedAt?.toISOString() ?? null,
      okAt: feed.okAt?.toISOString() ?? null,
      daysAhead: feed.userId === null ? holidays.length : leave.filter((row) => row.userId === feed.userId).length,
    }));
}

/** Checks every calendar of a team. One that fails keeps the days it gave last time and says why. */
export async function syncFeeds(core: FeedCore, teamId: string): Promise<{ checked: number; failed: number }> {
  const feeds = await core.db.select().from(calendarFeeds).where(eq(calendarFeeds.teamId, teamId));
  const results = await Promise.all(
    feeds.map(async (feed) => {
      try {
        const url = calendarUrl(secretsOf(core).decrypt(feed.urlEnc));
        await store(core, feed, await readFeed(core, teamId, feed.userId, url));
        return true;
      } catch (error) {
        const problem = linkProblem(error);
        if (!problem) core.log.error({ err: error, feedId: feed.id }, 'calendar check failed');
        await core.db
          .update(calendarFeeds)
          .set({ error: problem ?? 'The calendar could not be read', checkedAt: core.now() })
          .where(and(eq(calendarFeeds.id, feed.id), eq(calendarFeeds.urlEnc, feed.urlEnc)));
        return false;
      }
    }),
  );
  return { checked: feeds.length, failed: results.filter((ok) => !ok).length };
}

async function store(core: FeedCore, feed: FeedRow, read: { days: FeedDay[]; from: string; to: string }): Promise<void> {
  await core.db.transaction(async (tx) => {
    // Disconnected, or given another link, while this one was being read: its answer no longer counts.
    const [current] = await tx.select({ urlEnc: calendarFeeds.urlEnc }).from(calendarFeeds).where(eq(calendarFeeds.id, feed.id)).for('update');
    if (current?.urlEnc !== feed.urlEnc) return;
    await replaceDays(tx, feed, read.days, read.from, read.to);
    const now = core.now();
    await tx.update(calendarFeeds).set({ error: null, checkedAt: now, okAt: now }).where(eq(calendarFeeds.id, feed.id));
  });
}

type Tx = Parameters<Parameters<AppCore['db']['transaction']>[0]>[0];

/** Makes the feed's rows between two dates exactly `days`, and drops "at work after all" marks left with nothing to overrule. */
async function replaceDays(db: AppCore['db'] | Tx, feed: FeedRow, days: FeedDay[], from: string, to: string): Promise<void> {
  const dates = days.map((d) => d.date);
  if (feed.userId === null) {
    const own = and(eq(calendarDays.teamId, feed.teamId), gte(calendarDays.date, from), lte(calendarDays.date, to));
    const gone = dates.length ? notInArray(calendarDays.date, dates) : isNotNull(calendarDays.date);
    await db.delete(calendarDays).where(and(own, gone, eq(calendarDays.source, 'calendar')));
    await db.delete(calendarDays).where(and(own, gone, eq(calendarDays.source, 'manual'), eq(calendarDays.kind, 'full')));
    const manual = await db.select().from(calendarDays).where(and(own, eq(calendarDays.source, 'manual')));
    for (const { date, kind, note } of days) {
      const set = { kind: kind === 'off' ? 'holiday' : 'half', note };
      if (manual.some((row) => row.date === date && row.kind === set.kind && (row.note === null || row.note === note)))
        await db.delete(calendarDays).where(and(own, eq(calendarDays.date, date), eq(calendarDays.source, 'manual')));
      await db
        .insert(calendarDays)
        .values({ teamId: feed.teamId, date, source: 'calendar', ...set })
        .onConflictDoUpdate({ target: [calendarDays.teamId, calendarDays.date, calendarDays.source], set });
    }
    return;
  }
  const userId = feed.userId;
  const own = and(eq(memberDayOverrides.teamId, feed.teamId), eq(memberDayOverrides.userId, userId), gte(memberDayOverrides.date, from), lte(memberDayOverrides.date, to));
  const gone = dates.length ? notInArray(memberDayOverrides.date, dates) : isNotNull(memberDayOverrides.date);
  await db.delete(memberDayOverrides).where(and(own, gone, eq(memberDayOverrides.source, 'calendar')));
  await db.delete(memberDayOverrides).where(and(own, gone, eq(memberDayOverrides.source, 'manual'), eq(memberDayOverrides.kind, 'none')));
  const manual = await db.select().from(memberDayOverrides).where(and(own, eq(memberDayOverrides.source, 'manual')));
  for (const { date, kind } of days) {
    const same = manual.find((row) => row.date === date && row.kind === (kind === 'off' ? 'leave' : 'half'));
    // A note someone typed stays with the day.
    const set = { kind: kind === 'off' ? 'leave' : 'half', ...(same?.reason ? { reason: same.reason } : {}) };
    if (same) await db.delete(memberDayOverrides).where(and(own, eq(memberDayOverrides.date, date), eq(memberDayOverrides.source, 'manual')));
    await db
      .insert(memberDayOverrides)
      .values({ teamId: feed.teamId, userId, date, source: 'calendar', ...set })
      .onConflictDoUpdate({ target: [memberDayOverrides.teamId, memberDayOverrides.userId, memberDayOverrides.date, memberDayOverrides.source], set });
  }
}
