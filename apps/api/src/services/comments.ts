/** Read a ticket's comments live from Jira and post plain-text replies as ADF. */
import { addIssueComment, adfToText, getIssueComments, isOutcomeUnknown, textToAdf, type JiraComment } from '@workberry/core';
import { teamMembers, users, writeAudit } from '@workberry/db';
import { eq } from 'drizzle-orm';
import type { AppContext } from '../context';
import { badRequest } from './errors';
import { getIssueByKey } from './queries';
import { jiraErrorMessage } from './worklogs';
import { HttpError } from './errors';

export interface CommentDto {
  id: string;
  authorAccountId: string | null;
  authorDisplayName: string;
  authorAvatarUrl: string | null;
  created: string;
  updated: string;
  /** The ADF document, for rich rendering. */
  body: unknown;
  text: string;
  mine: boolean;
}

function commentDto(ctx: AppContext, c: JiraComment): CommentDto {
  return {
    id: c.id,
    authorAccountId: c.author?.accountId ?? null,
    authorDisplayName: c.author?.displayName ?? 'Unknown',
    authorAvatarUrl: c.author?.avatarUrls?.['48x48'] ?? null,
    created: c.created,
    updated: c.updated,
    body: c.body ?? null,
    text: adfToText(c.body),
    mine: c.author?.accountId === ctx.currentUserId,
  };
}

export async function listComments(ctx: AppContext, key: string): Promise<CommentDto[]> {
  const issue = await getIssueByKey(ctx, key);
  const comments = await getIssueComments(ctx.jira, issue.key);
  return comments.map((c) => commentDto(ctx, c));
}

/** Team members as mention targets, so `@Display Name` in a reply becomes a real mention. */
async function mentionTargets(ctx: AppContext) {
  const rows = await ctx.db
    .select({ accountId: users.id, displayName: users.displayName })
    .from(teamMembers)
    .innerJoin(users, eq(users.id, teamMembers.userId))
    .where(eq(teamMembers.teamId, ctx.teamId));
  return rows;
}

export async function postComment(ctx: AppContext, key: string, text: string): Promise<CommentDto> {
  const trimmed = text.trim();
  if (!trimmed) throw badRequest('Write something first');
  const issue = await getIssueByKey(ctx, key);
  const body = textToAdf(trimmed, { mentions: await mentionTargets(ctx) });
  try {
    const created = await addIssueComment(ctx.jira, issue.key, body);
    await ctx.db.insert(writeAudit).values({
      userId: ctx.currentUserId,
      action: 'comment',
      issueKey: issue.key,
      request: body,
      responseStatus: 201,
      createdAt: ctx.now(),
    });
    return commentDto(ctx, created);
  } catch (error) {
    const message = isOutcomeUnknown(error)
      ? `Jira had a problem, and it is not clear whether this comment was posted. Look at ${issue.key} in Jira before you post it again.`
      : `Jira: ${jiraErrorMessage(error)}`;
    await ctx.db.insert(writeAudit).values({
      userId: ctx.currentUserId,
      action: 'comment',
      issueKey: issue.key,
      request: body,
      responseStatus: 502,
      error: message,
      createdAt: ctx.now(),
    });
    throw new HttpError(502, message);
  }
}
