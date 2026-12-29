import type { PlanIssue } from '@workberry/api-client';
import { useMemo, useState } from 'react';
import { useMe, usePlan } from '../../api';
import { buildPlanView } from '../../lib/planView';

/** What the dashboard and the plan page share: the plan, the view on it, and which dialog is open. */
export function usePlanScreen(search: { sprint: number | undefined; who: string | undefined }) {
  const me = useMe();
  const plan = usePlan(search.sprint);
  // An id from an old link, or someone who left the core team, falls back to everyone.
  const who = plan.data?.people.some((p) => p.accountId === search.who) ? search.who : undefined;
  const view = useMemo(() => (plan.data ? buildPlanView(plan.data, who) : null), [plan.data, who]);
  const [dialog, setDialog] = useState<PlanDialog | null>(null);
  return { plan, view, who, canEdit: me.data?.role === 'lead', dialog, setDialog };
}

export type PlanDialog =
  | { kind: 'team' }
  | { kind: 'dates' }
  | { kind: 'calendar'; accountId: string | null }
  | { kind: 'off'; accountId: string; date: string }
  /** How many hours a day someone has for the sprint. */
  | { kind: 'hours'; accountId: string }
  /** A holiday or half day for the whole team. */
  | { kind: 'day'; date: string }
  | { kind: 'ticket'; issue: PlanIssue };
