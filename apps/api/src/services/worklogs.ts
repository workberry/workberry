/**
 * Writes go to Jira first; only a successful response is written to the cache.
 * Every attempt, successful or not, lands in `write_audit`.
 */
import {
  AtlassianHttpError,
  createWorklog,
  deleteWorklog,
  getIssueWorklogs,
  isOutcomeUnknown,
  isValidDate,
  jiraErrorMessage,
  parseAtlassianInstant,
  textToAdf,
  toAtlassianInstant,
  todayIn,
  updateWorklog,
  zonedToInstant,
  type JiraWorklog,
} from '@workberry/core';
import { worklogs, writeAudit } from '@workberry/db';
import { and, eq } from 'drizzle-orm';
import type { AppContext } from '../context';
import { currentSprint, teamCapacity } from './capacity';
import { HttpError, badRequest, forbidden, notFound } from './errors';
import { getIssueByKey, myMinutesOn, sprintWindow, worklogDto, type WorklogDto } from './queries';
import { dropWorklogs, upsertWorklogs } from './sync';
import { isWeek } from './weeks';

export interface LogWorkInput {
  timeSpentSeconds: number;
  /** `YYYY-MM-DD` in the viewer's zone. */
  date: string;
  /** `HH:mm` in the viewer's zone. */
  time: string;
  comment?: string;
}

export interface WriteResult {
  worklog: WorklogDto;
  /** Soft warnings; the write has already happened. */
  warnings: string[];
}

const MIN_SECONDS = 60;
const MAX_SECONDS = 24 * 3600;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function validate(input: Partial<LogWorkInput>): void {
  if (input.timeSpentSeconds !== undefined) {
    if (!Number.isInteger(input.timeSpentSeconds) || input.timeSpentSeconds < MIN_SECONDS || input.timeSpentSeconds > MAX_SECONDS) {
      throw badRequest('Duration must be between 1m and 24h');
    }
  }
  if (input.date !== undefined && !isValidDate(input.date)) throw badRequest(`Invalid date ${input.date}`);
  if (input.time !== undefined && !TIME_RE.test(input.time)) throw badRequest(`Invalid time ${input.time}; use HH:mm`);
}

/** Work is logged after it happened: a later day than the team's today is a typing slip. */
function refuseFutureDate(ctx: AppContext, date: string, timeZone: string): void {
  if (date > todayIn(timeZone, ctx.now())) throw badRequest(`${date} is in the future; pick today or an earlier day`);
}

export { jiraErrorMessage };

export function asHttpError(error: unknown): HttpError {
  if (error instanceof HttpError) return error;
  const status = error instanceof AtlassianHttpError ? error.status : undefined;
  if (status === 403) return new HttpError(403, `Jira: ${jiraErrorMessage(error)}`, { jiraStatus: status });
  if (status === 404) return new HttpError(404, `Jira: ${jiraErrorMessage(error)}`, { jiraStatus: status });
  return new HttpError(502, `Jira: ${jiraErrorMessage(error)}`, { jiraStatus: status ?? null });
}

async function audit(
  ctx: AppContext,
  action: string,
  issueKey: string,
  request: unknown,
  outcome: { status: number; error?: string },
): Promise<void> {
  await ctx.db.insert(writeAudit).values({
    userId: ctx.currentUserId,
    action,
    issueKey,
    request,
    responseStatus: outcome.status,
    error: outcome.error ?? null,
    createdAt: ctx.now(),
  });
}

async function warningsFor(ctx: AppContext, date: string, timeZone: string): Promise<string[]> {
  const warnings: string[] = [];
  const dayMinutes = await myMinutesOn(ctx, date, timeZone);
  if (dayMinutes > 12 * 60) warnings.push(`You now have ${(dayMinutes / 60).toFixed(1)}h logged on ${date}`);
  const sprint = await currentSprint(ctx);
  // Last week's hours are often logged on a Monday; only a sprint is closed behind you.
  const window = sprint && !isWeek(sprint.id) ? sprintWindow(sprint, timeZone) : null;
  if (window && date < window.firstDay) warnings.push(`${date} is before the current sprint (${sprint!.name})`);
  return warnings;
}

async function cacheAndRespond(ctx: AppContext, issueKey: string, jiraWorklog: JiraWorklog, date: string): Promise<WriteResult> {
  const { timeZone } = await teamCapacity(ctx);
  await upsertWorklogs(ctx, [{ worklog: jiraWorklog, issueKey }]);
  const [row] = await ctx.db.select().from(worklogs).where(eq(worklogs.id, jiraWorklog.id));
  return { worklog: worklogDto(ctx, row!, timeZone), warnings: await warningsFor(ctx, date, timeZone) };
}

/**
 * After a create whose answer was lost: the entry if Jira has it after all, null if it does not,
 * undefined when Jira cannot say either. Entries the cache already has are earlier, equal ones.
 */
async function findUnconfirmed(ctx: AppContext, issue: { id: string; key: string }, startedAt: Date, seconds: number): Promise<JiraWorklog | null | undefined> {
  let list: JiraWorklog[];
  try {
    list = await getIssueWorklogs(ctx.jira, issue.key);
  } catch {
    return undefined;
  }
  const known = new Set((await ctx.db.select({ id: worklogs.id }).from(worklogs).where(eq(worklogs.issueId, issue.id))).map((row) => row.id));
  return (
    list.find(
      (w) =>
        !known.has(w.id) &&
        w.author.accountId === ctx.currentUserId &&
        w.timeSpentSeconds === seconds &&
        parseAtlassianInstant(w.started).getTime() === startedAt.getTime(),
    ) ?? null
  );
}

/** Create a worklog on an issue. */
export async function logWork(ctx: AppContext, issueKey: string, input: LogWorkInput): Promise<WriteResult> {
  validate(input);
  const issue = await getIssueByKey(ctx, issueKey);
  const { timeZone } = await teamCapacity(ctx);
  refuseFutureDate(ctx, input.date, timeZone);
  const startedAt = zonedToInstant(input.date, input.time, timeZone);
  const comment = input.comment?.trim();
  const body = {
    timeSpentSeconds: input.timeSpentSeconds,
    started: toAtlassianInstant(startedAt, timeZone),
    ...(comment ? { comment: textToAdf(comment) } : {}),
  };
  let created: JiraWorklog;
  try {
    created = await createWorklog(ctx.jira, issue.key, body);
  } catch (error) {
    // Never sent twice; when it is unclear whether Jira saved it, look instead of guessing.
    const found = isOutcomeUnknown(error) ? await findUnconfirmed(ctx, issue, startedAt, input.timeSpentSeconds) : null;
    if (!found) {
      const mapped = !isOutcomeUnknown(error)
        ? asHttpError(error)
        : new HttpError(
            502,
            found === null
              ? 'Jira had a problem and did not save this entry. Try again.'
              : `Jira had a problem, and it is not clear whether this entry was saved. Look at ${issue.key} in Jira before you try again.`,
            { jiraStatus: error instanceof AtlassianHttpError ? error.status : null },
          );
      await audit(ctx, 'worklog.create', issue.key, body, { status: mapped.statusCode, error: `${mapped.message} (${jiraErrorMessage(error)})` });
      throw mapped;
    }
    created = found;
  }
  await audit(ctx, 'worklog.create', issue.key, body, { status: 201 });
  return cacheAndRespond(ctx, issue.key, created, input.date);
}

async function ownWorklog(ctx: AppContext, issueKey: string, worklogId: string) {
  const issue = await getIssueByKey(ctx, issueKey);
  const [row] = await ctx.db
    .select()
    .from(worklogs)
    .where(and(eq(worklogs.id, worklogId), eq(worklogs.issueId, issue.id)));
  if (!row) throw notFound(`Worklog ${worklogId} on ${issue.key}`);
  if (row.authorAccountId !== ctx.currentUserId) {
    throw forbidden('Only the author can change this worklog');
  }
  return { issue, row };
}

/** Edit the viewer's own worklog. */
export async function editWork(
  ctx: AppContext,
  issueKey: string,
  worklogId: string,
  patch: Partial<LogWorkInput>,
): Promise<WriteResult> {
  validate(patch);
  const { issue, row } = await ownWorklog(ctx, issueKey, worklogId);
  const { timeZone } = await teamCapacity(ctx);
  const current = worklogDto(ctx, row, timeZone);
  const date = patch.date ?? current.startedDate;
  // An entry that already sits in the future (made in Jira) can still get a new duration or comment.
  if (date !== current.startedDate) refuseFutureDate(ctx, date, timeZone);
  const startedAt = patch.date !== undefined || patch.time !== undefined ? zonedToInstant(date, patch.time ?? current.startedTime, timeZone) : row.startedAt;
  // The form sends the comment back as plain text. Unchanged, it stays out of the request, so links
  // and formatting someone added in Jira survive an edit of the hours.
  const comment = patch.comment?.trim();
  const commentChanged = comment !== undefined && comment !== (row.commentText ?? '').trim();
  const body = {
    timeSpentSeconds: patch.timeSpentSeconds ?? row.timeSpentSeconds,
    started: toAtlassianInstant(startedAt, timeZone),
    ...(commentChanged ? { comment: textToAdf(comment) } : {}),
  };
  try {
    const updated = await updateWorklog(ctx.jira, issue.key, worklogId, body);
    await audit(ctx, 'worklog.update', issue.key, { worklogId, ...body }, { status: 200 });
    return await cacheAndRespond(ctx, issue.key, updated, date);
  } catch (error) {
    const mapped = asHttpError(error);
    await audit(ctx, 'worklog.update', issue.key, { worklogId, ...body }, { status: mapped.statusCode, error: mapped.message });
    throw mapped;
  }
}

/** Delete the viewer's own worklog. */
export async function removeWork(ctx: AppContext, issueKey: string, worklogId: string): Promise<void> {
  const { issue } = await ownWorklog(ctx, issueKey, worklogId);
  try {
    await deleteWorklog(ctx.jira, issue.key, worklogId);
    await audit(ctx, 'worklog.delete', issue.key, { worklogId }, { status: 204 });
    await dropWorklogs(ctx, [worklogId]);
  } catch (error) {
    const mapped = asHttpError(error);
    await audit(ctx, 'worklog.delete', issue.key, { worklogId }, { status: mapped.statusCode, error: mapped.message });
    throw mapped;
  }
}
