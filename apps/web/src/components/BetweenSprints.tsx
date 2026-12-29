/** Shown on Today while no sprint is running: what the last one left behind and what the next one holds. */
import type { BetweenSprints } from '@workberry/api-client';
import { formatDateLabel, formatRangeLabel } from '@workberry/core/time';
import { Link } from '@tanstack/react-router';
import { CalendarClock } from 'lucide-react';
import type { ReactNode } from 'react';
import { plural } from '../lib/planView';

export type SprintPick = 'last' | 'next';

export function BetweenSprintsCard({ between, onShow }: { between: BetweenSprints; onShow: (which: SprintPick) => void }) {
  const { last, next } = between;
  return (
    <section className="card p-4 text-sm" aria-label="Between sprints">
      <h2 className="flex items-center gap-2 font-semibold text-slate-900">
        <CalendarClock className="h-4 w-4 text-slate-500" aria-hidden />
        No sprint is running
      </h2>
      <div className="mt-3 grid gap-x-8 gap-y-4 md:grid-cols-2">
        {last && (
          <Part label="Ended last" name={last.name} when={last.endDate ? formatDateLabel(last.endDate) : null}>
            <p className="mt-1 text-slate-600">
              {last.leftOver === 0
                ? 'Everything in it is done or already in a coming sprint.'
                : `${plural(last.leftOver, 'ticket')} left unfinished and in no coming sprint, ${mineText(last.myLeftOver)}.`}
            </p>
            {last.leftOver > 0 && (
              <button type="button" className="btn btn-sm mt-2" onClick={() => onShow('last')}>
                See {last.name}
              </button>
            )}
          </Part>
        )}
        <Part label="Comes next" name={next?.name ?? 'Nothing planned yet'} when={next?.startDate && next.endDate ? formatRangeLabel(next.startDate, next.endDate) : null}>
          {next ? (
            <>
              <p className="mt-1 text-slate-600">
                {next.tickets === 0
                  ? 'It has no open tickets yet.'
                  : `${plural(next.tickets, 'open ticket')}, ${[mineText(next.mine), next.unassigned > 0 && `${next.unassigned} with nobody on them`, next.withoutPoints > 0 && `${next.withoutPoints} without an estimate`].filter(Boolean).join(', ')}.`}
                {next.datesFrom === 'suggested' && ' It has no dates in Jira, so these are a suggestion.'}
                {next.datesFrom === 'planned' && ' These dates are planned here and not in Jira yet.'}
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {next.tickets > 0 && (
                  <button type="button" className="btn btn-sm" onClick={() => onShow('next')}>
                    See {next.name}
                  </button>
                )}
                <Link to="/dashboard" search={{ sprint: next.id, who: undefined }} className="btn btn-sm">
                  Check its capacity
                </Link>
              </div>
            </>
          ) : (
            <p className="mt-1 text-slate-600">Create the next sprint on the Jira board and it shows up here after a sync.</p>
          )}
        </Part>
      </div>
    </section>
  );
}

const mineText = (count: number) => (count === 0 ? 'none of them yours' : `${count} of them yours`);

function Part({ label, name, when, children }: { label: string; name: string; when: string | null; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-xs text-slate-500">{label}</div>
      <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2">
        <span className="font-medium text-slate-900">{name}</span>
        {when && <span className="text-xs text-slate-500">{when}</span>}
      </div>
      {children}
    </div>
  );
}
