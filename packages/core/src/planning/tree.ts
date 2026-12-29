import { plannedMinutes } from './load';
import { isDone, isWorkItem, type PlanItem } from './types';

export interface PlanRollup {
  /** Its own planned time, or its children's when they add up to more. */
  plannedMinutes: number;
  donePlannedMinutes: number;
  loggedMinutes: number;
  /** Work items in this branch, itself included when it is one. */
  tickets: number;
  doneTickets: number;
}

export interface PlanNode<T extends PlanItem = PlanItem> {
  item: T;
  children: PlanNode<T>[];
  rollup: PlanRollup;
}

function keyOrder(a: string, b: string): number {
  const [pa, na] = [a.replace(/-\d+$/, ''), Number(/(\d+)$/.exec(a)?.[1] ?? 0)];
  const [pb, nb] = [b.replace(/-\d+$/, ''), Number(/(\d+)$/.exec(b)?.[1] ?? 0)];
  return pa === pb ? na - nb : pa.localeCompare(pb);
}

function byLevelThenKey(a: PlanNode, b: PlanNode): number {
  return b.item.hierarchyLevel - a.item.hierarchyLevel || keyOrder(a.item.key, b.item.key);
}

/**
 * Initiative → epic → story/task/bug → sub-task. An item whose parent is not in the list is a root.
 * `counts` leaves work items out of the totals that are only there to show where a match belongs.
 */
export function buildPlanTree<T extends PlanItem>(items: readonly T[], counts: (item: T) => boolean = () => true): PlanNode<T>[] {
  const byKey = new Map(items.map((item) => [item.key, item]));
  const childrenOf = new Map<string, T[]>();
  const roots: T[] = [];
  for (const item of byKey.values()) {
    const parent = item.parentKey ? byKey.get(item.parentKey) : undefined;
    // A parent is always a level above; anything else would be a loop in bad data.
    if (parent && parent.hierarchyLevel > item.hierarchyLevel) childrenOf.set(parent.key, [...(childrenOf.get(parent.key) ?? []), item]);
    else roots.push(item);
  }
  const build = (item: T): PlanNode<T> => {
    const children = (childrenOf.get(item.key) ?? []).map(build).sort(byLevelThenKey);
    const counted = counts(item);
    const own = counted && isWorkItem(item) ? (plannedMinutes(item) ?? 0) : 0;
    const below = children.reduce(
      (sum, child) => ({
        planned: sum.planned + child.rollup.plannedMinutes,
        done: sum.done + child.rollup.donePlannedMinutes,
        logged: sum.logged + child.rollup.loggedMinutes,
        tickets: sum.tickets + child.rollup.tickets,
        doneTickets: sum.doneTickets + child.rollup.doneTickets,
      }),
      { planned: 0, done: 0, logged: 0, tickets: 0, doneTickets: 0 },
    );
    const planned = Math.max(own, below.planned);
    const self = counted && isWorkItem(item) ? 1 : 0;
    const done = isDone(item);
    return {
      item,
      children,
      rollup: {
        plannedMinutes: planned,
        donePlannedMinutes: done ? planned : below.done,
        loggedMinutes: (counted ? item.loggedMinutes : 0) + below.logged,
        tickets: below.tickets + self,
        doneTickets: below.doneTickets + (self && done ? 1 : 0),
      },
    };
  };
  return roots.map(build).sort(byLevelThenKey);
}
