/**
 * Jira webhooks for near real-time updates. Jira Cloud lets an admin register a webhook in
 * System → WebHooks pointing at `PUBLIC_URL/api/v1/webhooks/jira?secret=…`; this applies each
 * event to the cache without a sync round trip. The periodic sync still runs as the safety net.
 */
import type { JiraWorklog } from '@workberry/core';
import { issues, syncRuns } from '@workberry/db';
import { eq } from 'drizzle-orm';
import type { AppContext } from '../context';
import { dropWorklogs, forgetIssue, refreshIssuesByIds, upsertWorklogs } from './sync';

export interface JiraWebhookPayload {
  webhookEvent?: string;
  timestamp?: number;
  worklog?: JiraWorklog & { issueId: string };
  issue?: { id: string; key: string; fields?: Record<string, unknown> };
  [key: string]: unknown;
}

export interface WebhookOutcome {
  event: string;
  applied: boolean;
  reason: string | null;
}

async function recordRun(ctx: AppContext, outcome: WebhookOutcome, counts: { issues?: number; worklogs?: number }, error?: string) {
  await ctx.db.insert(syncRuns).values({
    teamId: ctx.teamId,
    kind: 'webhook',
    startedAt: ctx.now(),
    finishedAt: ctx.now(),
    status: error ? 'failed' : 'ok',
    issues: counts.issues ?? 0,
    worklogs: counts.worklogs ?? 0,
    requests: 0,
    error: error ? `${outcome.event}: ${error}` : null,
  });
}

export async function handleJiraWebhook(ctx: AppContext, payload: JiraWebhookPayload): Promise<WebhookOutcome> {
  const event = payload.webhookEvent ?? 'unknown';
  const outcome: WebhookOutcome = { event, applied: false, reason: null };
  try {
    switch (event) {
      case 'worklog_created':
      case 'worklog_updated': {
        const worklog = payload.worklog;
        if (!worklog?.id || !worklog.issueId) {
          outcome.reason = 'payload has no worklog';
          break;
        }
        let [issue] = await ctx.db.select({ key: issues.key }).from(issues).where(eq(issues.id, worklog.issueId));
        if (!issue) {
          const pulled = await refreshIssuesByIds(ctx, [worklog.issueId]);
          if (pulled[0]) issue = { key: pulled[0].key };
        }
        if (!issue) {
          outcome.reason = 'issue is outside the synced scope';
          break;
        }
        await upsertWorklogs(ctx, [{ worklog, issueKey: issue.key }]);
        outcome.applied = true;
        await recordRun(ctx, outcome, { worklogs: 1 });
        break;
      }
      case 'worklog_deleted': {
        const id = payload.worklog?.id;
        if (!id) {
          outcome.reason = 'payload has no worklog';
          break;
        }
        const deleted = await dropWorklogs(ctx, [String(id)]);
        outcome.applied = deleted > 0;
        outcome.reason = deleted ? null : 'worklog was not cached';
        if (outcome.applied) await recordRun(ctx, outcome, { worklogs: 1 });
        break;
      }
      case 'jira:issue_created':
      case 'jira:issue_updated': {
        const id = payload.issue?.id;
        if (!id) {
          outcome.reason = 'payload has no issue';
          break;
        }
        const pulled = await refreshIssuesByIds(ctx, [id]);
        outcome.applied = pulled.length > 0;
        outcome.reason = pulled.length ? null : 'issue is outside the synced scope';
        if (outcome.applied) await recordRun(ctx, outcome, { issues: 1 });
        break;
      }
      case 'jira:issue_deleted': {
        const id = payload.issue?.id;
        if (!id) {
          outcome.reason = 'payload has no issue';
          break;
        }
        await forgetIssue(ctx, id);
        outcome.applied = true;
        await recordRun(ctx, outcome, { issues: 1 });
        break;
      }
      default:
        outcome.reason = `event ${event} is not handled`;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    ctx.log.error({ err: error, event }, 'webhook failed');
    await recordRun(ctx, outcome, {}, message);
    outcome.reason = message;
  }
  return outcome;
}
