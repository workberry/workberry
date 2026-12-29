/**
 * What Jira says the viewer worked on during one day, for the "Fill this day" suggestions. The reading
 * itself is in `@workberry/core/workday`, where the phone app uses it without a server.
 */
import { DEFAULT_START_STATUS, isValidDate, readDay, todayIn, type AtWork, type DayTicket } from '@workberry/core';
import type { AppContext } from '../context';
import { getTeam, personCapacity } from './capacity';
import { badRequest } from './errors';
import { customFieldIds, mirroredFields, upsertIssues, type SyncIssueFields } from './sync';
import { daySpans } from './workday';

export interface DayHints extends AtWork {
  date: string;
  targetMinutes: number;
  /** The status that counts as work in hand. */
  workStatus: string;
  tickets: DayTicket[];
  /** Something could not be asked or was too much to read, so a ticket may be missing. */
  partial: boolean;
}

export async function dayHints(ctx: AppContext, date: string): Promise<DayHints> {
  if (!isValidDate(date)) throw badRequest(`Invalid date ${date}`);
  const team = await getTeam(ctx);
  const { timeZone, on } = await personCapacity(ctx, ctx.currentUserId);
  if (date > todayIn(timeZone, ctx.now())) throw badRequest(`${date} is still to come`);

  const targetMinutes = on(date);
  const workStatus = team.startStatus ?? DEFAULT_START_STATUS;
  const hints: DayHints = { date, targetMinutes, ...(await daySpans(ctx, date, targetMinutes)), workStatus, tickets: [], partial: false };
  if (!team.projectKey) return hints;

  const fieldIds = await customFieldIds(ctx);
  const readAt = ctx.now();
  const { tickets, issues, partial } = await readDay<SyncIssueFields>(ctx.jira, {
    accountId: ctx.currentUserId,
    projectKey: team.projectKey,
    date,
    timeZone,
    now: readAt,
    workStatus,
    siteUrl: ctx.env.JIRA_SITE_URL,
    fields: mirroredFields(fieldIds),
  });
  // Work can only be logged on a ticket the cache knows.
  await upsertIssues(ctx, issues, fieldIds, readAt);
  return { ...hints, tickets, partial };
}
