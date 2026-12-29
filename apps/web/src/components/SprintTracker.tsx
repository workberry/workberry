import type { Issue } from '@workberry/api-client';
import { CHECKS, checksFor, isDone, plannedMinutes, type CheckId, type PlanItem } from '@workberry/core/planning';
import clsx from 'clsx';
import { hours, typePlural } from '../lib/planView';
import { CheckChip } from './plan/checks';
import { STATES, stateOf } from './plan/charts';

const GROUPS = new Set(['Epic', 'Initiative']);
const TYPE_ORDER = ['Bug', 'Story', 'Task', 'Sub-task'];

/** A ticket from the list, in the shape the planning rules read. */
export function toPlanItem(issue: Issue): PlanItem {
  return {
    key: issue.key,
    summary: issue.summary,
    type: issue.type,
    status: issue.status,
    statusCategory: issue.statusCategory,
    assigneeAccountId: issue.assigneeAccountId,
    sprintIds: issue.sprintId === null ? [] : [issue.sprintId],
    parentKey: issue.parentKey,
    hierarchyLevel: GROUPS.has(issue.type ?? '') ? 1 : issue.type === 'Sub-task' ? -1 : 0,
    storyPoints: issue.storyPoints,
    pointsMinutes: issue.pointsMinutes,
    estimateMinutes: issue.estimateMinutes,
    startDate: issue.startDate,
    dueDate: issue.dueDate,
    doneOn: null,
    loggedMinutes: issue.loggedTotalSeconds / 60,
  };
}

export interface TrackFilter {
  type: string | null;
  check: CheckId | null;
}

export const NO_FILTER: TrackFilter = { type: null, check: null };

export function matchesFilter(issue: Issue, filter: TrackFilter, today: string): boolean {
  if (filter.type && (issue.type ?? 'Other') !== filter.type) return false;
  return !filter.check || checksFor(toPlanItem(issue), today).includes(filter.check);
}

/** How the listed tickets are going, by type and by what is wrong with them. Every part is a filter. */
export function SprintTracker({ issues, today, filter, onFilter }: { issues: Issue[]; today: string; filter: TrackFilter; onFilter: (filter: TrackFilter) => void }) {
  const types = [...new Set(issues.map((i) => i.type ?? 'Other'))].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  // The checks count within the chosen type, so both filters can be read together.
  const inType = issues.filter((i) => !filter.type || (i.type ?? 'Other') === filter.type);
  const count = (id: CheckId) => inType.filter((i) => checksFor(toPlanItem(i), today).includes(id)).length;
  const checks = CHECKS.map((c) => ({ id: c.id, count: count(c.id) })).filter((c) => c.count > 0 || filter.check === c.id);

  return (
    <section aria-label="Ticket tracking" className="space-y-2">
      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-0.5 sm:mx-0 sm:grid sm:grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))] sm:overflow-visible sm:px-0">
        <TypeCard label="All tickets" issues={issues} active={!filter.type} onClick={() => onFilter({ ...filter, type: null })} />
        {types.map((type) => (
          <TypeCard key={type} label={typePlural(type)} issues={issues.filter((i) => (i.type ?? 'Other') === type)} active={filter.type === type} onClick={() => onFilter({ ...filter, type: filter.type === type ? null : type })} icon />
        ))}
      </div>
      {checks.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-xs text-slate-500">To check</span>
          {checks.map((c) => (
            <CheckChip key={c.id} id={c.id} count={c.count} active={filter.check === c.id} onClick={() => onFilter({ ...filter, check: filter.check === c.id ? null : c.id })} />
          ))}
        </div>
      )}
    </section>
  );
}

function rank(type: string): number {
  return TYPE_ORDER.includes(type) ? TYPE_ORDER.indexOf(type) : TYPE_ORDER.length;
}

function TypeCard({ label, issues, active, onClick, icon = false }: { label: string; issues: Issue[]; active: boolean; onClick: () => void; icon?: boolean }) {
  const done = issues.filter(isDone).length;
  const planned = issues.reduce((total, i) => total + (plannedMinutes(i) ?? 0), 0);
  const logged = issues.reduce((total, i) => total + i.loggedTotalSeconds / 60, 0);
  const iconUrl = icon ? issues.find((i) => i.typeIconUrl)?.typeIconUrl : null;
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      title={STATES.map((s) => `${issues.filter((i) => stateOf(i) === s.id).length} ${s.label.toLowerCase()}`).join(', ')}
      className={clsx('card min-w-38 shrink-0 px-3 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40 sm:min-w-0', active ? 'border-slate-900 ring-1 ring-slate-900' : 'hover:border-slate-300')}
    >
      <span className="flex items-center gap-1.5 text-xs text-slate-600">
        {iconUrl && <img src={iconUrl} alt="" className="h-3.5 w-3.5" />}
        <span className="truncate">{label}</span>
      </span>
      <span className="mt-0.5 flex items-baseline gap-1">
        <span className="text-lg font-semibold text-slate-900 tabular-nums">{done}</span>
        <span className="text-xs text-slate-500 tabular-nums">of {issues.length} done</span>
      </span>
      <span className="mt-1.5 flex h-1.5 gap-0.5 overflow-hidden rounded-full">
        {STATES.map((s) => {
          const n = issues.filter((i) => stateOf(i) === s.id).length;
          return n ? <span key={s.id} className="h-full" style={{ flex: n, background: s.color }} /> : null;
        })}
      </span>
      <span className="mt-1.5 block truncate text-[11px] text-slate-500 tabular-nums">
        {hours(logged)} logged{planned > 0 && ` of ${hours(planned)}`}
      </span>
    </button>
  );
}
