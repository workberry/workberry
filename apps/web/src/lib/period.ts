/** What a team counts its work in: the sprints of its board, or weeks where the board has none. */
import { useSettings } from '../api';

export type Period = 'sprint' | 'week';

export const periodOf = ({ usesSprints }: { usesSprints: boolean }): Period => (usesSprints ? 'sprint' : 'week');

export function usePeriod(): Period {
  const settings = useSettings().data;
  return settings ? periodOf(settings) : 'sprint';
}

/** `active` says little about a week. */
export function stateText(state: string, period: Period): string {
  if (state === 'future') return 'upcoming';
  if (period === 'sprint') return state;
  return state === 'active' ? 'this week' : 'past';
}
