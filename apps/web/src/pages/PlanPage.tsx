import { useNavigate } from '@tanstack/react-router';
import clsx from 'clsx';
import { CalendarRange, ListTree, TreePalm } from 'lucide-react';
import { PlanFrame } from '../components/plan/PlanFrame';
import { TimeOffBoard } from '../components/plan/TimeOffBoard';
import { Timeline } from '../components/plan/Timeline';
import { usePlanScreen } from '../components/plan/usePlanScreen';
import { WorkTree } from '../components/plan/WorkTree';
import { planRoute, type PlanTab } from '../router';

const TABS: Array<{ id: PlanTab; label: string; icon: typeof ListTree }> = [
  { id: 'timeline', label: 'Timeline', icon: CalendarRange },
  { id: 'tree', label: 'Work tree', icon: ListTree },
  { id: 'time-off', label: 'Time off', icon: TreePalm },
];

export function PlanPage() {
  const search = planRoute.useSearch();
  const navigate = useNavigate({ from: '/plan' });
  const screen = usePlanScreen(search);
  const { view, who, canEdit, setDialog } = screen;
  const set = (patch: Partial<typeof search>) => void navigate({ search: (s) => ({ ...s, ...patch }), resetScroll: false });

  return (
    <PlanFrame
      screen={screen}
      title="Plan"
      onSprint={(sprint) => set({ sprint })}
      onWho={(id) => set({ who: id })}
      tabs={
        <div className="flex rounded-md border border-slate-200 bg-white p-0.5 text-sm shadow-sm" role="tablist" aria-label="Plan views">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" role="tab" aria-selected={search.tab === id} onClick={() => set({ tab: id })} className={clsx('inline-flex items-center gap-1.5 rounded px-3 py-1 whitespace-nowrap', search.tab === id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100')}>
              <Icon className="h-4 w-4" />
              {label}
            </button>
          ))}
        </div>
      }
    >
      {(plan) => {
        if (search.tab === 'time-off') return <TimeOffBoard plan={plan} who={who} canEdit={canEdit} onLeave={(accountId, date) => setDialog({ kind: 'off', accountId, date })} onHoliday={(date) => setDialog({ kind: 'day', date })} onConnect={(accountId) => setDialog({ kind: 'calendar', accountId })} />;
        if (!view) return <div className="card p-8 text-center text-sm text-slate-500">There is no sprint with dates to show yet.</div>;
        if (search.tab === 'tree')
          return (
            <WorkTree
              plan={plan}
              view={view}
              who={who}
              type={search.type}
              check={search.check}
              onType={(type) => set({ type })}
              onCheck={(check) => set({ check })}
              onIssue={(issue) => setDialog({ kind: 'ticket', issue })}
            />
          );
        return <Timeline plan={plan} view={view} who={who} onIssue={(issue) => setDialog({ kind: 'ticket', issue })} />;
      }}
    </PlanFrame>
  );
}
