/**
 * Background loop: for every team, an incremental sync every SYNC_INTERVAL_MS, a
 * full sync on first boot and once a day from 02:00 team time (later if the server was not running
 * then); reminders every minute. Each team runs
 * with its own sync credential (`teams.sync_user_id`, else the env token). Calendar links are read
 * every half hour and need no Jira credential. In-process for now;
 * pg-boss takes over when per-team retries and more than one API instance are needed.
 */
import { localTime, todayIn } from '@workberry/core';
import { syncRuns } from '@workberry/db';
import { and, desc, eq } from 'drizzle-orm';
import type { AppContext, AppCore } from '../context';
import { syncFeeds } from './calendarFeeds';
import { getTeam } from './capacity';
import { listAllTeams, teamContext } from './connections';
import { syncMeetingLinks } from './meetings';
import { runReminderTick } from './reminders';
import { lastSuccessfulRun, runSync } from './sync';

export interface Scheduler {
  stop: () => void;
  /** Runs one sync tick for every team now; exposed for tests. */
  tick: () => Promise<void>;
  /** Runs one reminder tick for every team now; exposed for tests. */
  reminderTick: () => Promise<void>;
  /** Reads every team's calendar links, and everyone's meetings, now; exposed for tests. */
  calendarTick: () => Promise<void>;
}

const CALENDAR_INTERVAL_MS = 30 * 60_000;

/** After a full sync that did not finish, the quick ones go on for this long before the next try. */
const FULL_RETRY_MS = 3600_000;

/** Whether today's full sync is still to be done. A laptop is rarely awake at 02:00, so any later tick will do. */
async function fullSyncDue(ctx: AppContext): Promise<boolean> {
  const { timeZone } = await getTeam(ctx);
  const now = ctx.now();
  if (localTime(now, timeZone) < '02:00') return false;
  const latest = async (status?: string) => {
    const [row] = await ctx.db
      .select()
      .from(syncRuns)
      .where(and(eq(syncRuns.teamId, ctx.teamId), eq(syncRuns.kind, 'full'), status ? eq(syncRuns.status, status) : undefined))
      .orderBy(desc(syncRuns.id))
      .limit(1);
    return row;
  };
  const [tried, done] = [await latest(), await latest('ok')];
  if (tried && tried.status !== 'ok' && now.getTime() - tried.startedAt.getTime() < FULL_RETRY_MS) return false;
  return !done || todayIn(timeZone, done.startedAt) !== todayIn(timeZone, now);
}

async function syncTeam(ctx: AppContext): Promise<void> {
  const first = !(await lastSuccessfulRun(ctx.db, ctx.teamId));
  await runSync(ctx, first || (await fullSyncDue(ctx)) ? 'full' : 'incremental');
}

/** Teams whose credential is missing are skipped; the warning repeats once an hour per team. */
async function eachTeam(core: AppCore, warned: Map<string, number>, run: (ctx: AppContext) => Promise<void>, label: string): Promise<void> {
  for (const team of await listAllTeams(core)) {
    let ctx: AppContext;
    try {
      ctx = await teamContext(core, team.id);
    } catch (error) {
      const last = warned.get(team.id) ?? 0;
      if (core.now().getTime() - last > 3600_000) {
        core.log.warn({ teamId: team.id, err: error }, `${label}: team skipped`);
        warned.set(team.id, core.now().getTime());
      }
      continue;
    }
    try {
      await run(ctx);
    } catch (error) {
      core.log.error({ err: error, teamId: team.id }, `${label} failed`);
    }
  }
}

export function startScheduler(core: AppCore, options: { initialDelayMs?: number } = {}): Scheduler {
  let stopped = false;
  const warned = new Map<string, number>();

  const tick = async () => {
    if (stopped) return;
    await eachTeam(core, warned, syncTeam, 'scheduled sync');
  };

  const reminderTick = async () => {
    if (stopped) return;
    await eachTeam(
      core,
      warned,
      async (ctx) => {
        const sent = await runReminderTick(ctx);
        if (sent) ctx.log.info({ sent, teamId: ctx.teamId }, 'reminders sent');
      },
      'reminder tick',
    );
  };

  const calendarTick = async () => {
    if (stopped) return;
    for (const team of await listAllTeams(core)) {
      try {
        const { checked, failed } = await syncFeeds(core, team.id);
        if (failed) core.log.warn({ teamId: team.id, checked, failed }, 'some calendars could not be read');
      } catch (error) {
        core.log.error({ err: error, teamId: team.id }, 'calendar check failed');
      }
    }
    const { checked, failed } = await syncMeetingLinks(core);
    if (failed) core.log.warn({ checked, failed }, 'some meeting calendars could not be read');
  };

  const first = setTimeout(() => {
    void tick();
    void calendarTick();
  }, options.initialDelayMs ?? 2000);
  const calendarInterval = setInterval(() => void calendarTick(), CALENDAR_INTERVAL_MS);
  const interval = setInterval(() => void tick(), core.env.SYNC_INTERVAL_MS);
  const reminderInterval = setInterval(() => void reminderTick(), 60_000);
  interval.unref?.();
  first.unref?.();
  reminderInterval.unref?.();
  calendarInterval.unref?.();

  return {
    tick,
    reminderTick,
    calendarTick,
    stop: () => {
      stopped = true;
      clearTimeout(first);
      clearInterval(interval);
      clearInterval(reminderInterval);
      clearInterval(calendarInterval);
    },
  };
}
