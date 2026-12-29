/**
 * Workflow knowledge for moving tickets. Jira only ever reveals the transitions out of an issue's *current*
 * status, so every answer is remembered as an edge (project, issue type, from → to). The full sync
 * asks once per distinct type × status so the path preview works before anyone has moved a ticket.
 */
import { getIssue, parseAtlassianInstant, type JiraTransition } from '@workberry/core';
import { issues, workflowEdges } from '@workberry/db';
import { and, eq, isNotNull, isNull, ne, or, sql } from 'drizzle-orm';
import type { AppContext } from '../context';

export const MAX_HOPS = 3;

export interface PathStep {
  from: string;
  to: string;
  transitionId: string;
  transitionName: string;
}

export interface Edge extends PathStep {
  issueType: string;
}

export function projectOf(key: string): string {
  return key.split('-')[0] ?? key;
}

export async function rememberEdges(
  ctx: AppContext,
  projectKey: string,
  issueType: string,
  fromStatus: string,
  transitions: readonly JiraTransition[],
): Promise<void> {
  if (transitions.length === 0) return;
  await ctx.db
    .insert(workflowEdges)
    .values(
      transitions.map((t) => ({
        projectKey,
        issueType,
        fromStatus,
        toStatus: t.to.name,
        transitionId: t.id,
        transitionName: t.name,
        learnedAt: ctx.now(),
      })),
    )
    .onConflictDoUpdate({
      target: [workflowEdges.projectKey, workflowEdges.issueType, workflowEdges.fromStatus, workflowEdges.toStatus],
      set: {
        transitionId: sql`excluded.transition_id`,
        transitionName: sql`excluded.transition_name`,
        learnedAt: sql`excluded.learned_at`,
      },
    });
}

export interface LiveIssue {
  status: string;
  statusCategory: string | null;
  transitions: JiraTransition[];
}

interface StatusFields {
  status?: { name: string; statusCategory?: { key: string } } | null;
  statuscategorychangedate?: string | null;
}

/**
 * Where an issue is in Jira right now and where it can go from there, read in one request so the two
 * belong together. The cache may be minutes behind; it is brought up to date, and the transitions are
 * remembered as edges out of the status Jira named.
 */
export async function readLiveIssue(ctx: AppContext, issue: { id: string; key: string; type: string | null }): Promise<LiveIssue> {
  const live = await getIssue<StatusFields>(ctx.jira, issue.key, { fields: ['status', 'statuscategorychangedate'], expand: 'transitions' });
  const status = live.fields.status?.name ?? '';
  const statusCategory = live.fields.status?.statusCategory?.key ?? null;
  const transitions = live.transitions ?? [];
  if (status) {
    const changedAt = live.fields.statuscategorychangedate;
    const doneAt = statusCategory === 'done' ? (changedAt ? parseAtlassianInstant(changedAt) : ctx.now()) : null;
    await ctx.db
      .update(issues)
      .set({ status, statusCategory, doneAt, syncedAt: ctx.now() })
      .where(and(eq(issues.id, issue.id), or(isNull(issues.status), ne(issues.status, status))));
    await rememberEdges(ctx, projectOf(issue.key), issue.type ?? '', status, transitions);
  }
  return { status, statusCategory, transitions };
}

/** Remembered edges to plan with; out of the status the issue is in, only what Jira offers now counts. */
export function edgesWith(known: readonly Edge[], issueType: string, live: LiveIssue): Edge[] {
  return [
    ...known.filter((edge) => edge.from !== live.status),
    ...live.transitions.map((t) => ({ issueType, from: live.status, to: t.to.name, transitionId: t.id, transitionName: t.name })),
  ];
}

/** Every remembered edge of a project, all issue types. */
export async function knownEdges(ctx: AppContext, projectKey: string): Promise<Edge[]> {
  const rows = await ctx.db.select().from(workflowEdges).where(eq(workflowEdges.projectKey, projectKey));
  return rows.map((r) => ({ issueType: r.issueType, from: r.fromStatus, to: r.toStatus, transitionId: r.transitionId, transitionName: r.transitionName }));
}

/** Breadth-first shortest path over `edges`, at most `maxHops` long; `[]` when already there. */
export function shortestPath(edges: readonly PathStep[], from: string, target: string, maxHops = MAX_HOPS): PathStep[] | null {
  if (from === target) return [];
  const byFrom = new Map<string, PathStep[]>();
  for (const edge of edges) {
    const list = byFrom.get(edge.from) ?? [];
    list.push(edge);
    byFrom.set(edge.from, list);
  }
  const queue: Array<{ status: string; path: PathStep[] }> = [{ status: from, path: [] }];
  const seen = new Set([from]);
  while (queue.length) {
    const { status, path } = queue.shift()!;
    if (path.length >= maxHops) continue;
    for (const edge of byFrom.get(status) ?? []) {
      if (seen.has(edge.to)) continue;
      const next = [...path, edge];
      if (edge.to === target) return next;
      seen.add(edge.to);
      queue.push({ status: edge.to, path: next });
    }
  }
  return null;
}

/**
 * Path for one issue type: its own edges first; if that fails, every type in the project, since
 * most projects share one workflow. The executor re-reads live transitions before each hop, so a
 * wrong guess only produces a clear per-ticket error.
 */
export function findPath(edges: readonly Edge[], issueType: string, from: string, target: string, maxHops = MAX_HOPS): PathStep[] | null {
  const own = edges.filter((e) => e.issueType === issueType);
  return shortestPath(own, from, target, maxHops) ?? shortestPath(edges, from, target, maxHops);
}

/**
 * Asks Jira for the transitions of one cached issue per distinct (type, status) that has no
 * remembered edges yet. A handful of requests per full sync; nothing is written to Jira.
 */
export async function learnWorkflowEdges(ctx: AppContext): Promise<number> {
  const combos = await ctx.db
    .select({ id: sql<string>`(array_agg(${issues.id} order by ${issues.key}))[1]`, key: sql<string>`min(${issues.key})`, type: issues.type, status: issues.status })
    .from(issues)
    .where(and(isNotNull(issues.type), isNotNull(issues.status)))
    .groupBy(issues.type, issues.status);
  const known = await ctx.db
    .selectDistinct({ projectKey: workflowEdges.projectKey, issueType: workflowEdges.issueType, fromStatus: workflowEdges.fromStatus })
    .from(workflowEdges);
  const knownSet = new Set(known.map((k) => `${k.projectKey}|${k.issueType}|${k.fromStatus}`));
  let learned = 0;
  for (const combo of combos) {
    if (!combo.type || !combo.status) continue;
    if (knownSet.has(`${projectOf(combo.key)}|${combo.type}|${combo.status}`)) continue;
    try {
      await readLiveIssue(ctx, combo);
      learned += 1;
    } catch (error) {
      ctx.log.warn({ err: error, key: combo.key }, 'could not read transitions');
    }
  }
  return learned;
}
