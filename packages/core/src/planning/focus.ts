/** What one person should look at today, in the order it is due. */
import { addDays } from '../time';
import { isOverdue, isWaitingToClose } from './checks';
import { isDone, isWorkItem, type PlanItem } from './types';

export type FocusId = 'overdue' | 'today' | 'soon' | 'started' | 'closing' | 'next';

/** In the order they are shown. */
export const FOCUS_GROUPS: ReadonlyArray<{ id: FocusId; label: string }> = [
  { id: 'overdue', label: 'Overdue' },
  { id: 'today', label: 'Due today' },
  { id: 'soon', label: 'Due in the next 7 days' },
  { id: 'started', label: 'In progress' },
  { id: 'closing', label: 'Only needs closing in Jira' },
  { id: 'next', label: 'Up next' },
];

const SOON_DAYS = 7;
/** Suggestions fill the day up to this many tickets, and never push out what is due. */
const FULL_DAY = 5;

const PRIORITIES = ['highest', 'high', 'medium', 'low', 'lowest'];

export type FocusItem = Pick<PlanItem, 'key' | 'status' | 'statusCategory' | 'dueDate' | 'hierarchyLevel' | 'sprintIds'> & { priority: string | null };

const priorityRank = (priority: string | null): number => {
  const at = PRIORITIES.indexOf(priority?.toLowerCase() ?? '');
  // An unknown name sits with the medium ones: neither urgent nor last.
  return at === -1 ? PRIORITIES.indexOf('medium') : at;
};
const byDue = (a: FocusItem, b: FocusItem) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999');
const byKey = (a: FocusItem, b: FocusItem) => a.key.localeCompare(b.key, 'en', { numeric: true });

/**
 * One person's open tickets, sorted into why they matter today. A ticket is in one group only, the
 * most urgent. `next` holds the best of the rest and only when little else is waiting: tickets of
 * the running or coming sprint first, then the earliest due, then the highest priority.
 */
export function focusGroups<T extends FocusItem>(items: readonly T[], today: string, sprintId: number | null): Array<{ id: FocusId; label: string; items: T[] }> {
  const until = addDays(today, SOON_DAYS);
  const found: Record<FocusId, T[]> = { overdue: [], today: [], soon: [], started: [], closing: [], next: [] };
  const rest: T[] = [];
  for (const item of items) {
    if (isDone(item) || !isWorkItem(item)) continue;
    if (isOverdue(item, today)) found.overdue.push(item);
    else if (isWaitingToClose(item, today)) found.closing.push(item);
    else if (item.dueDate === today) found.today.push(item);
    else if (item.dueDate !== null && item.dueDate <= until) found.soon.push(item);
    else if (item.statusCategory === 'indeterminate') found.started.push(item);
    else rest.push(item);
  }
  const order = (a: T, b: T) => byDue(a, b) || priorityRank(a.priority) - priorityRank(b.priority) || byKey(a, b);
  const inSprint = (item: T) => (sprintId !== null && item.sprintIds.includes(sprintId) ? 0 : 1);
  const waiting = found.overdue.length + found.today.length + found.soon.length + found.started.length;
  found.next = rest.sort((a, b) => inSprint(a) - inSprint(b) || order(a, b)).slice(0, Math.max(0, FULL_DAY - waiting));
  return FOCUS_GROUPS.map((group) => ({ ...group, items: group.id === 'next' ? found.next : found[group.id].sort(order) })).filter((group) => group.items.length > 0);
}
