/** What a story point stands for until a team says otherwise. */
export const DEFAULT_POINT_MINUTES = 60;

/** Story points as time; null without points, or in a team whose points do not stand for time (0). */
export function pointsAsMinutes(storyPoints: number | null, minutesPerPoint: number): number | null {
  return storyPoints !== null && storyPoints > 0 && minutesPerPoint > 0 ? storyPoints * minutesPerPoint : null;
}

/** The facts about a ticket that every planning screen works from. */
export interface PlanItem {
  key: string;
  summary: string;
  type: string | null;
  status: string | null;
  /** `new`, `indeterminate` or `done`. */
  statusCategory: string | null;
  assigneeAccountId: string | null;
  sprintIds: readonly number[];
  parentKey: string | null;
  /** 2 initiative, 1 epic, 0 story/task/bug, -1 sub-task. */
  hierarchyLevel: number;
  storyPoints: number | null;
  /** The points as time, by the team's own rate (`pointsAsMinutes`). */
  pointsMinutes: number | null;
  /** Jira's original estimate, used when the points say nothing about time. */
  estimateMinutes: number | null;
  startDate: string | null;
  dueDate: string | null;
  /** The team-zone date the ticket was finished on. */
  doneOn: string | null;
  /** Logged by anyone, at any time. */
  loggedMinutes: number;
}

export function isDone(item: Pick<PlanItem, 'statusCategory'>): boolean {
  return item.statusCategory === 'done';
}

/** In the sprint but finished before it began, so it takes none of the sprint's hours. */
export function finishedBefore(item: Pick<PlanItem, 'statusCategory' | 'doneOn'>, sprintStart: string): boolean {
  return isDone(item) && item.doneOn !== null && item.doneOn < sprintStart;
}

/** Epics and initiatives group work; stories, tasks, bugs and sub-tasks are the work. */
export function isWorkItem(item: Pick<PlanItem, 'hierarchyLevel'>): boolean {
  return item.hierarchyLevel <= 0;
}
