/**
 * Move one or many tickets to a target status. A path of up to three hops is planned over
 * the remembered workflow edges and executed hop by hop. Jira is asked before each step where the
 * ticket is and where it can go, so a move made there since the last sync, or a changed workflow,
 * is taken into account instead of failing.
 */
import { isOutcomeUnknown, transitionIssue } from '@workberry/core';
import { issues, workflowEdges, writeAudit } from '@workberry/db';
import { eq, inArray } from 'drizzle-orm';
import type { AppContext } from '../context';
import { badRequest } from './errors';
import { getIssueByKey } from './queries';
import { MAX_HOPS, edgesWith, findPath, knownEdges, projectOf, readLiveIssue, type LiveIssue, type PathStep } from './workflow';
import { jiraErrorMessage } from './worklogs';

export type { PathStep } from './workflow';

export interface TransitionPlan {
  key: string;
  summary: string;
  type: string;
  from: string;
  target: string;
  /** `already` = nothing to do; `ready` = a path is known; `unknown` = no remembered route. */
  status: 'already' | 'ready' | 'unknown';
  path: PathStep[];
  note: string | null;
}

export interface TransitionResult {
  key: string;
  ok: boolean;
  from: string;
  /** The status the issue ended in, whether or not the target was reached. */
  to: string;
  hops: PathStep[];
  error: string | null;
}

async function audit(ctx: AppContext, key: string, request: unknown, status: number, error?: string) {
  await ctx.db.insert(writeAudit).values({
    userId: ctx.currentUserId,
    action: 'transition',
    issueKey: key,
    request,
    responseStatus: status,
    error: error ?? null,
    createdAt: ctx.now(),
  });
}

function validate(keys: readonly string[], target: string) {
  if (keys.length === 0) throw badRequest('Pick at least one ticket');
  if (!target.trim()) throw badRequest('Pick a target status');
}

/** Previews the route each ticket would take; reads Jira once per ticket, writes nothing. */
export async function planTransitions(ctx: AppContext, keys: readonly string[], target: string): Promise<TransitionPlan[]> {
  validate(keys, target);
  return Promise.all(
    keys.map(async (rawKey): Promise<TransitionPlan> => {
      const issue = await getIssueByKey(ctx, rawKey);
      const type = issue.type ?? '';
      let live: LiveIssue;
      try {
        live = await readLiveIssue(ctx, issue);
      } catch (error) {
        return { key: issue.key, summary: issue.summary, type, from: issue.status ?? '', target, status: 'unknown', path: [], note: `Jira: ${jiraErrorMessage(error)}` };
      }
      const from = live.status;
      const base = { key: issue.key, summary: issue.summary, type, from, target };
      if (from === target) return { ...base, status: 'already', path: [], note: null };
      const path = findPath(edgesWith(await knownEdges(ctx, projectOf(issue.key)), type, live), type, from, target);
      if (path) return { ...base, status: 'ready', path, note: path.length > 1 ? `${path.length} hops` : null };
      const reachable = live.transitions.map((t) => t.to.name).join(', ') || 'nothing';
      return {
        ...base,
        status: 'unknown',
        path: [],
        note: `No known route from ${from} to ${target} within ${MAX_HOPS} hops. ${issue.key} can move to: ${reachable}. Move one ticket through the intermediate status first and the route is remembered.`,
      };
    }),
  );
}

/** Executes the move for each ticket, hop by hop, and reports per ticket. */
export async function executeTransitions(ctx: AppContext, keys: readonly string[], target: string): Promise<TransitionResult[]> {
  validate(keys, target);
  return Promise.all(
    keys.map(async (rawKey): Promise<TransitionResult> => {
      const issue = await getIssueByKey(ctx, rawKey);
      const type = issue.type ?? '';
      const hops: PathStep[] = [];
      let from = issue.status ?? '';
      let current = from;
      let error: string | null = null;
      try {
        for (let hop = 0; hop === 0 || (hop < MAX_HOPS && current !== target); hop++) {
          const live = await readLiveIssue(ctx, issue);
          current = live.status;
          if (hop === 0) from = current;
          if (current === target) break;
          const next = findPath(edgesWith(await knownEdges(ctx, projectOf(issue.key)), type, live), type, current, target, MAX_HOPS - hop)?.[0];
          const step = next && live.transitions.find((t) => t.id === next.transitionId);
          if (!step) throw new RouteError(`No known route from ${current} to ${target}`);
          try {
            await transitionIssue(ctx.jira, issue.key, step.id);
          } catch (e) {
            // Jira may have moved it before it broke; if so, carry on from there.
            if (!isOutcomeUnknown(e) || (await readLiveIssue(ctx, issue)).status !== step.to.name) throw e;
          }
          const taken = { from: current, to: step.to.name, transitionId: step.id, transitionName: step.name };
          hops.push(taken);
          await audit(ctx, issue.key, { ...taken, target }, 204);
          current = step.to.name;
          const statusCategory = step.to.statusCategory?.key ?? live.statusCategory;
          await ctx.db
            .update(issues)
            .set({ status: current, statusCategory, doneAt: statusCategory === 'done' ? ctx.now() : null, syncedAt: ctx.now() })
            .where(eq(issues.id, issue.id));
        }
        if (current !== target) throw new RouteError(`${target} not reached within ${MAX_HOPS} hops (stopped at ${current})`);
      } catch (e) {
        error = e instanceof RouteError ? e.message : `Jira: ${jiraErrorMessage(e)}`;
        await audit(ctx, issue.key, { from: current, target }, 502, error);
      }
      return { key: issue.key, ok: error === null, from, to: current, hops, error };
    }),
  );
}

class RouteError extends Error {}

/** Statuses a lead can pick as a target: everything seen on cached issues or in remembered edges. */
export async function knownStatuses(ctx: AppContext, keys?: readonly string[]): Promise<string[]> {
  const set = new Set<string>();
  const statusRows = await ctx.db.selectDistinct({ status: issues.status }).from(issues);
  for (const row of statusRows) if (row.status) set.add(row.status);
  const edgeRows = keys?.length
    ? await ctx.db
        .selectDistinct({ to: workflowEdges.toStatus })
        .from(workflowEdges)
        .where(inArray(workflowEdges.projectKey, [...new Set(keys.map(projectOf))]))
    : await ctx.db.selectDistinct({ to: workflowEdges.toStatus }).from(workflowEdges);
  for (const row of edgeRows) set.add(row.to);
  return [...set].sort((a, b) => a.localeCompare(b));
}
