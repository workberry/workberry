/** The Today list: one's own open tickets in the order they need attention. */
import type { Issue } from '@workberry/api-client';
import { focusGroups, type FocusId } from '@workberry/core/planning';
import type { IssueGroup } from '../components/IssueTable';
import { toPlanItem } from '../components/SprintTracker';
import type { Period } from './period';
import { plural } from './planView';

const HINTS: Partial<Record<FocusId, string>> = {
  closing: 'The work is finished and the due date has passed',
  next: 'Suggested to fill the day, by sprint, due date and priority',
};
const TONES: Partial<Record<FocusId, IssueGroup['tone']>> = { overdue: 'critical', today: 'warning' };

export function focusOn(issues: readonly Issue[], today: string, sprintId: number | null, period: Period = 'sprint'): IssueGroup[] {
  const items = issues.map((issue) => ({ ...toPlanItem(issue), priority: issue.priority, issue }));
  return focusGroups(items, today, sprintId).map(({ id, label, items: list }) => ({ id, label, hint: period === 'week' ? HINTS[id]?.replace('sprint, ', '') : HINTS[id], tone: TONES[id], issues: list.map((item) => item.issue) }));
}

/** `1 overdue, nothing due today, 2 due in the next 7 days.` */
export function focusText(groups: readonly IssueGroup[]): string {
  const count = (id: FocusId) => groups.find((g) => g.id === id)?.issues.length ?? 0;
  const parts = [
    count('overdue') && `${count('overdue')} overdue`,
    count('today') ? `${count('today')} due today` : 'nothing due today',
    count('soon') && `${count('soon')} due in the next 7 days`,
    count('started') && `${count('started')} in progress`,
    count('closing') && `${plural(count('closing'), 'ticket')} to close`,
  ].filter(Boolean);
  const text = parts.join(', ');
  return `${text[0]!.toUpperCase()}${text.slice(1)}.`;
}
