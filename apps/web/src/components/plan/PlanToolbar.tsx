import type { Plan } from '@workberry/api-client';
import { jobNoun, personColor } from '@workberry/core/planning';
import clsx from 'clsx';
import { ChevronLeft, ChevronRight, Users } from 'lucide-react';
import { periodOf, stateText } from '../../lib/period';
import { PersonBadge } from './PersonBadge';

/** One row that decides what everything below it shows: which sprint, and whose work. */
export function PlanToolbar({
  plan,
  who,
  onSprint,
  onWho,
}: {
  plan: Plan;
  /** Account id, or undefined for the whole team. */
  who: string | undefined;
  onSprint: (id: number) => void;
  onWho: (id: string | undefined) => void;
}) {
  const period = periodOf(plan);
  const index = plan.sprints.findIndex((s) => s.id === plan.sprint?.id);
  const previous = plan.sprints[index - 1];
  const next = plan.sprints[index + 1];
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <div className="flex items-center gap-1">
        <button type="button" className="btn btn-sm px-1.5" disabled={!previous} onClick={() => previous && onSprint(previous.id)} aria-label={`Previous ${period}`} title={previous?.name ?? `No earlier ${period}`}>
          <ChevronLeft className="h-4 w-4" />
        </button>
        <select className="input py-1 font-medium" aria-label={period === 'sprint' ? 'Sprint' : 'Week'} value={plan.sprint?.id ?? ''} onChange={(e) => onSprint(Number(e.target.value))}>
          {[...plan.sprints].reverse().map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} · {stateText(s.state, period)}
            </option>
          ))}
        </select>
        <button type="button" className="btn btn-sm px-1.5" disabled={!next} onClick={() => next && onSprint(next.id)} aria-label={`Next ${period}`} title={next?.name ?? `No later ${period}`}>
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Whose work to show">
        <Chip active={!who} onClick={() => onWho(undefined)}>
          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-slate-200 text-slate-600">
            <Users className="h-3 w-3" />
          </span>
          Team
        </Chip>
        {[...plan.people]
          .sort((a, b) => Number(b.me) - Number(a.me))
          .map((person) => (
            <Chip key={person.accountId} active={who === person.accountId} onClick={() => onWho(who === person.accountId ? undefined : person.accountId)}>
              <PersonBadge name={person.displayName} color={personColor(person.color)} size="sm" />
              {person.displayName}
              {person.me && <span className="opacity-60">me</span>}
              {person.job !== 'developer' && <span className="opacity-60">{jobNoun(person.job)}</span>}
            </Chip>
          ))}
      </div>
    </div>
  );
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={clsx(
        'inline-flex items-center gap-1.5 rounded-full border py-1 pr-3 pl-1 text-xs font-medium whitespace-nowrap transition focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40',
        active ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900',
      )}
    >
      {children}
    </button>
  );
}
