import { isDone, isWorkItem, type PlanItem } from './types';

/** A ticket's own planned time: its story points as time, else Jira's estimate, else unknown. */
export function plannedMinutes(item: Pick<PlanItem, 'pointsMinutes' | 'estimateMinutes'>): number | null {
  if (item.pointsMinutes !== null) return item.pointsMinutes;
  if (item.estimateMinutes !== null && item.estimateMinutes > 0) return item.estimateMinutes;
  return null;
}

/**
 * How much each ticket adds to its assignee's load. A story and its sub-tasks usually describe the
 * same hours, so when one person holds both, the story adds only what its sub-tasks leave over.
 */
export function plannedLoad(items: readonly PlanItem[]): Map<string, number> {
  const work = items.filter(isWorkItem);
  const children = new Map<string, PlanItem[]>();
  for (const item of work) {
    if (item.parentKey) children.set(item.parentKey, [...(children.get(item.parentKey) ?? []), item]);
  }
  const out = new Map<string, number>();
  for (const item of work) {
    const covered = (children.get(item.key) ?? [])
      .filter((child) => child.assigneeAccountId === item.assigneeAccountId && child.key !== item.key)
      .reduce((sum, child) => sum + (plannedMinutes(child) ?? 0), 0);
    out.set(item.key, Math.max(0, (plannedMinutes(item) ?? 0) - covered));
  }
  return out;
}

export interface LoadSummary {
  tickets: number;
  doneTickets: number;
  plannedMinutes: number;
  donePlannedMinutes: number;
  loggedMinutes: number;
}

/** Totals over the work items in `items`; pass the map from `plannedLoad` so every chart agrees. */
export function summarizeLoad(items: readonly PlanItem[], load: ReadonlyMap<string, number>): LoadSummary {
  const summary: LoadSummary = { tickets: 0, doneTickets: 0, plannedMinutes: 0, donePlannedMinutes: 0, loggedMinutes: 0 };
  for (const item of items) {
    if (!isWorkItem(item)) continue;
    const planned = load.get(item.key) ?? 0;
    summary.tickets += 1;
    summary.plannedMinutes += planned;
    summary.loggedMinutes += item.loggedMinutes;
    if (isDone(item)) {
      summary.doneTickets += 1;
      summary.donePlannedMinutes += planned;
    }
  }
  return summary;
}
