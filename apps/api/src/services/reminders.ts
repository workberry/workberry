/**
 * Nudge a person whose day is still below target. Two channels: the web app polls
 * `/me/reminders/pending` and raises a browser notification; an optional Slack incoming webhook
 * gets a message from the server's minute tick. Each fires at most once per team-zone day.
 */
import { localTime, todayIn } from '@workberry/core';
import { reminders, teamMembers, users } from '@workberry/db';
import { and, eq } from 'drizzle-orm';
import type { AppContext } from '../context';
import { personCapacity, teamCapacity } from './capacity';
import { badRequest } from './errors';
import { devicesOf, sendPush, type PushFetch } from './push';
import { minutesLoggedOn } from './reports';

export interface ReminderSettings {
  enabled: boolean;
  time: string;
  inApp: boolean;
  slackWebhookUrl: string | null;
  lastSentOn: string | null;
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

const DEFAULTS: ReminderSettings = { enabled: false, time: '17:30', inApp: true, slackWebhookUrl: null, lastSentOn: null };

export async function getReminder(ctx: AppContext, userId = ctx.currentUserId): Promise<ReminderSettings> {
  const [row] = await ctx.db.select().from(reminders).where(eq(reminders.userId, userId));
  if (!row) return DEFAULTS;
  return { enabled: row.enabled, time: row.time, inApp: row.inApp, slackWebhookUrl: row.slackWebhookUrl, lastSentOn: row.lastSentOn };
}

export async function updateReminder(
  ctx: AppContext,
  patch: Partial<Pick<ReminderSettings, 'enabled' | 'time' | 'inApp' | 'slackWebhookUrl'>>,
): Promise<ReminderSettings> {
  if (patch.time !== undefined && !TIME_RE.test(patch.time)) throw badRequest(`Invalid time ${patch.time}; use HH:mm`);
  if (patch.slackWebhookUrl && !/^https:\/\/hooks\.slack\.com\//.test(patch.slackWebhookUrl)) {
    throw badRequest('Slack webhook URLs start with https://hooks.slack.com/');
  }
  const current = await getReminder(ctx);
  const next = {
    enabled: patch.enabled ?? current.enabled,
    time: patch.time ?? current.time,
    inApp: patch.inApp ?? current.inApp,
    slackWebhookUrl: patch.slackWebhookUrl === undefined ? current.slackWebhookUrl : patch.slackWebhookUrl || null,
  };
  await ctx.db
    .insert(reminders)
    .values({ userId: ctx.currentUserId, ...next, updatedAt: ctx.now() })
    .onConflictDoUpdate({ target: reminders.userId, set: { ...next, updatedAt: ctx.now() } });
  return getReminder(ctx);
}

export interface ReminderCheck {
  date: string;
  due: boolean;
  loggedMinutes: number;
  targetMinutes: number;
  message: string | null;
}

/** Is this person below target after their reminder time today? Shared by both channels. */
async function check(ctx: AppContext, userId: string, settings: ReminderSettings): Promise<ReminderCheck> {
  const { timeZone, on: capacityOn } = await personCapacity(ctx, userId);
  const now = ctx.now();
  const date = todayIn(timeZone, now);
  const targetMinutes = capacityOn(date);
  const loggedMinutes = await minutesLoggedOn(ctx, userId, date, timeZone);
  const afterTime = localTime(now, timeZone) >= settings.time;
  const due = settings.enabled && targetMinutes > 0 && afterTime && loggedMinutes < targetMinutes;
  const remaining = Math.max(0, targetMinutes - loggedMinutes);
  const fmt = (m: number) => (m % 60 === 0 ? `${m / 60}h` : `${Math.floor(m / 60)}h ${Math.round(m % 60)}m`);
  return {
    date,
    due,
    loggedMinutes,
    targetMinutes,
    message: due ? `You have logged ${fmt(loggedMinutes)} of ${fmt(targetMinutes)} today; ${fmt(remaining)} still to log.` : null,
  };
}

/** For the web app: a due in-app reminder that has not been dismissed today. */
export async function pendingReminder(ctx: AppContext): Promise<ReminderCheck & { acknowledged: boolean }> {
  const settings = await getReminder(ctx);
  const result = await check(ctx, ctx.currentUserId, settings);
  const [row] = await ctx.db.select({ ack: reminders.lastAcknowledgedOn }).from(reminders).where(eq(reminders.userId, ctx.currentUserId));
  const acknowledged = row?.ack === result.date;
  return { ...result, due: result.due && settings.inApp && !acknowledged, acknowledged };
}

export async function acknowledgeReminder(ctx: AppContext): Promise<void> {
  const { timeZone } = await teamCapacity(ctx);
  const today = todayIn(timeZone, ctx.now());
  await ctx.db
    .insert(reminders)
    .values({ userId: ctx.currentUserId, lastAcknowledgedOn: today, updatedAt: ctx.now() })
    .onConflictDoUpdate({ target: reminders.userId, set: { lastAcknowledgedOn: today, updatedAt: ctx.now() } });
}

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ ok: boolean; status: number }>;

/**
 * Server tick for one team: Slack and push reminders for members who are due and have not been
 * nudged today. Both server channels share `lastSentOn`, so a person gets one nudge a day however
 * many channels and teams they have. Returns how many people were nudged.
 */
export async function runReminderTick(
  ctx: AppContext,
  fetchImpl: FetchLike = fetch as unknown as FetchLike,
  pushFetch: PushFetch = fetch as unknown as PushFetch,
): Promise<number> {
  const rows = await ctx.db
    .select({ userId: reminders.userId, displayName: users.displayName })
    .from(reminders)
    .innerJoin(users, eq(users.id, reminders.userId))
    .innerJoin(teamMembers, and(eq(teamMembers.userId, reminders.userId), eq(teamMembers.teamId, ctx.teamId)))
    .where(eq(reminders.enabled, true));
  let sent = 0;
  for (const row of rows) {
    const settings = await getReminder(ctx, row.userId);
    const tokens = await devicesOf(ctx, row.userId);
    if (!settings.slackWebhookUrl && tokens.length === 0) continue;
    const result = await check(ctx, row.userId, settings);
    if (!result.due || settings.lastSentOn === result.date) continue;
    let delivered = 0;
    if (settings.slackWebhookUrl) {
      try {
        const response = await fetchImpl(settings.slackWebhookUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ text: `Workberry reminder for ${row.displayName}: ${result.message}` }),
        });
        if (!response.ok) throw new Error(`Slack answered HTTP ${response.status}`);
        delivered += 1;
      } catch (error) {
        ctx.log.warn({ err: error, userId: row.userId }, 'slack reminder failed');
      }
    }
    if (tokens.length) {
      try {
        delivered += await sendPush(
          ctx,
          tokens.map((to) => ({ to, title: 'Workberry', body: result.message ?? 'Your day is below target', data: { kind: 'reminder', date: result.date } })),
          pushFetch,
        );
      } catch (error) {
        ctx.log.warn({ err: error, userId: row.userId }, 'push reminder failed');
      }
    }
    if (delivered > 0) {
      await ctx.db.update(reminders).set({ lastSentOn: result.date, updatedAt: ctx.now() }).where(eq(reminders.userId, row.userId));
      sent += 1;
    }
  }
  return sent;
}

/** Sends one Slack message now, regardless of time or totals, so a person can check the hook. */
export async function testSlackReminder(ctx: AppContext, fetchImpl: FetchLike = fetch as unknown as FetchLike): Promise<void> {
  const settings = await getReminder(ctx);
  if (!settings.slackWebhookUrl) throw badRequest('Save a Slack webhook URL first');
  const response = await fetchImpl(settings.slackWebhookUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text: 'Workberry: Slack reminders are connected.' }),
  });
  if (!response.ok) throw badRequest(`Slack answered HTTP ${response.status}`);
}
