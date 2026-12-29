/**
 * Work times: the windows someone plans to be checked in, and the punches they mark. Workberry says
 * when each is due and opens the time clock; it does not punch. What is marked here only serves to
 * work out the rest of the day.
 */
import {
  atWork,
  checkWindows,
  dayKind,
  describeWindows,
  lastDayAhead,
  localTime,
  punchProblem,
  sortWindows,
  todayIn,
  toMinutes,
  workTimes,
  type AtWork,
  type PunchKind,
  type TimeClockConfig,
  type WorkTimes,
  type WorkWindow,
} from '@workberry/core';
import { users, workDays, workPunches, workSchedules } from '@workberry/db';
import { and, asc, eq } from 'drizzle-orm';
import type { AppContext } from '../context';
import { getTeam, listTimeOff, teamCapacity } from './capacity';
import { badRequest, conflict, notFound } from './errors';

export interface Workday extends WorkTimes {
  clockUrl: string | null;
  /** Which punches Workberry sends to the clock itself; null = the buttons open `clockUrl`. */
  clockDirect: { in: boolean; out: boolean } | null;
}

type Db = Pick<AppContext['db'], 'select'>;

async function punchesOn(db: Db, userId: string, date: string) {
  return db
    .select({ id: workPunches.id, kind: workPunches.kind, time: workPunches.time })
    .from(workPunches)
    .where(and(eq(workPunches.userId, userId), eq(workPunches.date, date)))
    .orderBy(asc(workPunches.time), asc(workPunches.id));
}

export async function getWorkday(ctx: AppContext): Promise<Workday> {
  const userId = ctx.currentUserId;
  const { timeZone, config } = await teamCapacity(ctx);
  const now = ctx.now();
  const date = todayIn(timeZone, now);
  const time = localTime(now, timeZone);

  const [schedule] = await ctx.db.select().from(workSchedules).where(eq(workSchedules.userId, userId));
  const [own] = await ctx.db.select({ windows: workDays.windows }).from(workDays).where(and(eq(workDays.userId, userId), eq(workDays.date, date)));
  const leave = new Map((await listTimeOff(ctx, { accountId: userId, from: date, to: lastDayAhead(date) })).map((d) => [d.date, d.kind]));
  const punches = (await punchesOn(ctx.db, userId, date)).map(({ kind, time: at }) => ({ kind, time: at }));

  const offOn = (day: string): WorkTimes['off'] => {
    if (leave.get(day) === 'leave') return 'leave';
    const kind = dayKind(day, config);
    return kind === 'holiday' || kind === 'weekend' ? kind : null;
  };
  const team = await getTeam(ctx);
  const clockConfig = team.timeClockConfig as TimeClockConfig | null;
  return {
    ...workTimes({
      date,
      time,
      timeZone,
      usual: schedule?.windows ?? [],
      own: own?.windows ?? null,
      punches,
      notify: schedule?.notify ?? true,
      offOn,
      half: leave.get(date) === 'half' || dayKind(date, config) === 'half',
    }),
    clockUrl: team.timeClockUrl ?? ctx.env.TIME_CLOCK_URL ?? null,
    clockDirect: clockConfig?.mode === 'direct' ? { in: Boolean(clockConfig.checkIn), out: Boolean(clockConfig.checkOut) } : null,
  };
}

/** When the viewer was at work on a day, today or earlier: as they marked it, else as planned, else a guess. */
export async function daySpans(ctx: AppContext, date: string, targetMinutes: number): Promise<AtWork> {
  const userId = ctx.currentUserId;
  const { timeZone } = await teamCapacity(ctx);
  const [schedule] = await ctx.db.select({ windows: workSchedules.windows }).from(workSchedules).where(eq(workSchedules.userId, userId));
  const [own] = await ctx.db.select({ windows: workDays.windows }).from(workDays).where(and(eq(workDays.userId, userId), eq(workDays.date, date)));
  const until = date === todayIn(timeZone, ctx.now()) ? toMinutes(localTime(ctx.now(), timeZone)) : 24 * 60;
  return atWork(own?.windows ?? schedule?.windows ?? [], await punchesOn(ctx.db, userId, date), until, targetMinutes);
}

/** Saves the usual day. Short and long days are fine; 8 hours within 9 is only advice. No windows at all turns it off. */
export async function setUsualDay(ctx: AppContext, input: { windows: WorkWindow[]; notify: boolean }): Promise<Workday> {
  if (!input.windows.length) {
    // Stopping means today as well, other times set for just today included.
    await ctx.db.delete(workSchedules).where(eq(workSchedules.userId, ctx.currentUserId));
    return setTodayWindows(ctx, null);
  }
  if (!checkWindows(input.windows).usable) throw badRequest(describeWindows(input.windows) ?? 'These windows cannot be used');
  const values = { windows: sortWindows(input.windows), notify: input.notify, updatedAt: ctx.now() };
  await ctx.db.insert(workSchedules).values({ userId: ctx.currentUserId, ...values }).onConflictDoUpdate({ target: workSchedules.userId, set: values });
  return getWorkday(ctx);
}

/** Other times for today only. A short or long day is fine; one that cannot be followed is not. */
export async function setTodayWindows(ctx: AppContext, windows: WorkWindow[] | null): Promise<Workday> {
  const { timeZone } = await teamCapacity(ctx);
  const row = { userId: ctx.currentUserId, date: todayIn(timeZone, ctx.now()) };
  if (windows === null) {
    await ctx.db.delete(workDays).where(and(eq(workDays.userId, row.userId), eq(workDays.date, row.date)));
    return getWorkday(ctx);
  }
  if (!checkWindows(windows).usable) throw badRequest(describeWindows(windows) ?? 'These windows cannot be used');
  const sorted = sortWindows(windows);
  await ctx.db.insert(workDays).values({ ...row, windows: sorted }).onConflictDoUpdate({ target: [workDays.userId, workDays.date], set: { windows: sorted } });
  return getWorkday(ctx);
}

export async function markPunch(ctx: AppContext, kind: PunchKind, time?: string): Promise<Workday> {
  const { windows, date, now } = await getWorkday(ctx);
  if (!windows.length) throw conflict('There are no work times for today');
  const at = time ?? now;
  if (at > now) throw badRequest(`${at} is still to come`);
  await ctx.db.transaction(async (tx) => {
    // Two taps at once, on the phone and here, must not both count.
    await tx.select({ id: users.id }).from(users).where(eq(users.id, ctx.currentUserId)).for('update');
    const before = await punchesOn(tx, ctx.currentUserId, date);
    const problem = punchProblem(windows, before, { kind, time: at }, now);
    if (problem) throw conflict(problem);
    await tx.insert(workPunches).values({ userId: ctx.currentUserId, date, kind, time: at, createdAt: ctx.now() });
  });
  return getWorkday(ctx);
}

/** Takes back the last punch marked today. Nothing changes in the time clock. */
export async function undoPunch(ctx: AppContext): Promise<Workday> {
  const { timeZone } = await teamCapacity(ctx);
  const latest = (await punchesOn(ctx.db, ctx.currentUserId, todayIn(timeZone, ctx.now()))).at(-1);
  if (!latest) throw notFound('A punch to take back');
  await ctx.db.delete(workPunches).where(eq(workPunches.id, latest.id));
  return getWorkday(ctx);
}
