import { useSettings } from './api';

/** What the team counts its work in: the sprints of its board, or weeks where the board has none. */
export function usePeriod(enabled = true): 'sprint' | 'week' {
  return useSettings(enabled).data?.usesSprints === false ? 'week' : 'sprint';
}
