/** Where work on a ticket begins, and whether it still can. */

/** The status work starts in, until a team picks its own. */
export const DEFAULT_START_STATUS = 'In Progress';

const STUCK_STATUSES = new Set(['blocked']);

/**
 * `startStatus` is the team's status for work in hand. `start`: not begun, or stuck. `started`: being worked on now. `past`: built, in test or done, so
 * starting it again would pull it backwards.
 */
export function startState(issue: { status: string | null; statusCategory: string | null }, startStatus: string): 'start' | 'started' | 'past' {
  const status = issue.status?.trim().toLowerCase() ?? '';
  if (status === startStatus.trim().toLowerCase()) return 'started';
  if (issue.statusCategory === 'new' || (issue.statusCategory === 'indeterminate' && STUCK_STATUSES.has(status))) return 'start';
  return 'past';
}

/** The statuses for work in hand among a project's, and the one most teams mean by it. */
export function startStatuses(statuses: ReadonlyArray<{ name: string; untranslatedName?: string; statusCategory?: { key: string } }>): { statuses: string[]; suggested: string | null } {
  const inHand = statuses.filter((s) => s.statusCategory?.key === 'indeterminate');
  const usual = inHand.find((s) => [s.name, s.untranslatedName].some((name) => name?.toLowerCase() === DEFAULT_START_STATUS.toLowerCase()));
  return { statuses: inHand.map((s) => s.name), suggested: (usual ?? inHand[0])?.name ?? null };
}
