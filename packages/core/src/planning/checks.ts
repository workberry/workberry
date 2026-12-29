import { plannedMinutes } from './load';
import { isDone, isWorkItem, type PlanItem } from './types';

export type CheckId = 'overdue' | 'over-plan' | 'waiting-to-close' | 'points-differ' | 'no-due-date' | 'no-points' | 'nothing-logged' | 'unassigned';

export interface CheckInfo {
  id: CheckId;
  label: string;
  /** Why it matters, in one line. */
  help: string;
  tone: 'critical' | 'serious' | 'warning';
}

/** Most urgent first. */
export const CHECKS: readonly CheckInfo[] = [
  { id: 'overdue', label: 'Overdue', help: 'The due date has passed and the work is not finished', tone: 'critical' },
  { id: 'over-plan', label: 'Over plan', help: 'More time is logged than the points and the Jira estimate allow', tone: 'serious' },
  { id: 'waiting-to-close', label: 'Waiting to close', help: 'The work is finished and the due date has passed, but the ticket is still open in Jira', tone: 'warning' },
  { id: 'points-differ', label: 'Points and estimate differ', help: 'The story points stand for one amount of time, and the Jira estimate says another', tone: 'warning' },
  { id: 'no-due-date', label: 'No due date', help: 'Open, with no due date in Jira', tone: 'warning' },
  { id: 'no-points', label: 'Not estimated', help: 'Open, and nothing says how long it takes, so it is missing from the plan', tone: 'warning' },
  { id: 'nothing-logged', label: 'Done, nothing logged', help: 'Finished without any time logged', tone: 'warning' },
  { id: 'unassigned', label: 'Unassigned', help: 'Open, and nobody has it', tone: 'warning' },
];

/** Statuses, in lower case, where the work is finished although Jira still counts the ticket as open. */
const BUILT_STATUSES: ReadonlySet<string> = new Set(['code integrated', 'merged', 'ready for release', 'ready to release', 'ready to deploy']);

type Dated = Pick<PlanItem, 'status' | 'statusCategory' | 'dueDate'>;

const isLate = (item: Dated, today: string) => !isDone(item) && item.dueDate !== null && item.dueDate < today;
const isBuilt = (item: Dated) => BUILT_STATUSES.has(item.status?.trim().toLowerCase() ?? '');

/** Past its due date with work still to do. */
export function isOverdue(item: Dated, today: string): boolean {
  return isLate(item, today) && !isBuilt(item);
}

/** Past its due date with the work finished: only closing it in Jira is left. */
export function isWaitingToClose(item: Dated, today: string): boolean {
  return isLate(item, today) && isBuilt(item);
}

/** Over the larger of the points and the estimate: where they disagree, one of them still covers the time. */
export function isOverPlan(item: Pick<PlanItem, 'pointsMinutes' | 'estimateMinutes' | 'loggedMinutes'>): boolean {
  const allowed = Math.max(item.pointsMinutes ?? 0, item.estimateMinutes ?? 0);
  return allowed > 0 && item.loggedMinutes > allowed;
}

function pointsDiffer(item: Pick<PlanItem, 'pointsMinutes' | 'estimateMinutes'>): boolean {
  return Boolean(item.pointsMinutes && item.estimateMinutes) && item.pointsMinutes !== item.estimateMinutes;
}

/** In the order of `CHECKS`. */
export function checksFor(item: PlanItem, today: string): CheckId[] {
  if (!isWorkItem(item)) return [];
  const done = isDone(item);
  const out: CheckId[] = [];
  if (isOverdue(item, today)) out.push('overdue');
  if (isOverPlan(item)) out.push('over-plan');
  if (isWaitingToClose(item, today)) out.push('waiting-to-close');
  if (!done && pointsDiffer(item)) out.push('points-differ');
  if (!done && item.dueDate === null) out.push('no-due-date');
  if (!done && plannedMinutes(item) === null) out.push('no-points');
  if (done && item.loggedMinutes === 0) out.push('nothing-logged');
  if (!done && item.assigneeAccountId === null) out.push('unassigned');
  return out;
}
