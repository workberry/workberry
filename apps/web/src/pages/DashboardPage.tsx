import { checksFor, isDone, isOverdue } from '@workberry/core/planning';
import { Link, useNavigate } from '@tanstack/react-router';
import clsx from 'clsx';
import type { ReactNode } from 'react';
import { AttentionCard, idlePeople, lateText } from '../components/plan/Attention';
import { BurndownChart, DailyLogChart, EffortChart, LoadChart, TypeChart } from '../components/plan/charts';
import { PlanFrame } from '../components/plan/PlanFrame';
import { Runway } from '../components/plan/Runway';
import { usePlanScreen } from '../components/plan/usePlanScreen';
import { WhoIsOffCard } from '../components/plan/WhoIsOff';
import { hours, plural, type PlanView } from '../lib/planView';
import { periodOf } from '../lib/period';
import { dashboardRoute } from '../router';

export function DashboardPage() {
  const search = dashboardRoute.useSearch();
  const navigate = useNavigate({ from: '/dashboard' });
  const screen = usePlanScreen(search);
  const { view, who, canEdit, setDialog } = screen;
  const setWho = (id: string | undefined) => void navigate({ search: (s) => ({ ...s, who: id }), resetScroll: false });

  return (
    <PlanFrame screen={screen} title="Dashboard" onSprint={(id) => void navigate({ search: (s) => ({ ...s, sprint: id }), resetScroll: false })} onWho={setWho}>
      {(plan) =>
        !view ? (
          <div className="card p-8 text-center text-sm text-slate-500">There is no sprint with dates to show yet. Sync with Jira, or ask your lead to schedule one.</div>
        ) : (
          <>
            <Runway
              view={view}
              canEdit={canEdit}
              onDay={(accountId, date) => setDialog({ kind: 'off', accountId, date })}
              onHours={(accountId) => setDialog({ kind: 'hours', accountId })}
              onDates={() => setDialog({ kind: 'dates' })}
            />
            <Tiles view={view} />
            <div className="grid gap-4 lg:grid-cols-3">
              <div className="grid min-w-0 lg:col-span-2">
                <BurndownChart view={view} />
              </div>
              <TypeChart view={view} onType={(type) => void navigate({ to: '/plan', search: { sprint: search.sprint, who, tab: 'tree', type, check: undefined } })} />
              <div className="grid min-w-0 lg:col-span-2">
                <DailyLogChart view={view} />
              </div>
              {view.people.length === 1 ? <EffortChart view={view} onIssue={(issue) => setDialog({ kind: 'ticket', issue })} /> : <LoadChart view={view} onPerson={setWho} />}
              <div className="grid min-w-0 lg:col-span-2">
                <AttentionCard key={who ?? 'team'} view={view} onIssue={(issue) => setDialog({ kind: 'ticket', issue })} onPerson={setWho} />
              </div>
              <WhoIsOffCard plan={plan} who={who} canEdit={canEdit} onLeave={(accountId, date) => setDialog({ kind: 'off', accountId, date })} onHoliday={(date) => setDialog({ kind: 'day', date })} />
            </div>
          </>
        )
      }
    </PlanFrame>
  );
}

function Tiles({ view }: { view: PlanView }) {
  const { work, sprint, plan, phase } = view;
  const period = periodOf(plan);
  const started = view.sprint.startDate!;
  const earlier = new Set(plan.sprints.filter((s) => s.id !== sprint.id && s.startDate && s.startDate < started).map((s) => s.id));
  const carried = view.items.filter((i) => i.sprintIds.some((id) => earlier.has(id)));
  const flagged = view.items.filter((i) => checksFor(i, plan.today).length > 0);
  // Nothing in the sprint is not the same as nothing wrong: count what is late outside it instead.
  const nothing = view.people.length === 1 && idlePeople(view).length === 1;
  const late = nothing ? view.people[0]!.outside : view.items;
  const overdue = late.filter((i) => isOverdue(i, plan.today)).length;
  const lateNote = lateText(late, plan.today);
  const left = work.plannedMinutes - work.donePlannedMinutes;
  const room = view.capacityLeftMinutes - left;
  const bugs = view.items.filter((i) => i.type === 'Bug');
  const percent = work.plannedMinutes ? Math.round((work.donePlannedMinutes / work.plannedMinutes) * 100) : 0;

  return (
    <dl className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
      <Tile label="Work done" value={work.plannedMinutes ? `${percent}%` : '–'} note={`${work.doneTickets} of ${plural(work.tickets, 'ticket')}`} />
      <Tile
        label={phase === 'after' ? 'Left unfinished' : 'Still to do'}
        value={hours(left)}
        note={phase === 'after' ? `of ${hours(work.plannedMinutes)} planned` : `${room < 0 ? 'only ' : ''}${hours(view.capacityLeftMinutes)} left to do it`}
        alert={phase !== 'after' && room < 0}
      />
      <Tile label="Time logged" value={hours(view.loggedMinutes)} note={phase === 'before' ? `${period} not started` : `of ${hours(view.capacityToDateMinutes)} expected`} />
      <Tile label="Open bugs" value={String(bugs.filter((b) => !isDone(b)).length)} note={bugs.length ? `of ${plural(bugs.length, 'bug')} in the ${period}` : `no bugs in the ${period}`} />
      <Tile label="Carried over" value={String(carried.length)} note={carried.length ? `${carried.filter((i) => !isDone(i)).length} still open` : `nothing from earlier ${period}s`} />
      <Tile
        label="Needs attention"
        value={nothing ? '–' : String(flagged.length)}
        note={nothing ? (lateNote ? `${lateNote} elsewhere` : `no tickets in the ${period}`) : lateNote || 'nothing overdue'}
        alert={overdue > 0}
        action={
          flagged.length > 0 && (
            <Link to="/plan" search={{ sprint: view.sprint.id, who: view.people.length === 1 ? view.people[0]!.person.accountId : undefined, tab: 'tree', type: undefined, check: undefined }} className="absolute inset-0 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40" aria-label="Open the work tree" />
          )
        }
      />
    </dl>
  );
}

function Tile({ label, value, note, alert = false, action }: { label: string; value: string; note: string; alert?: boolean; action?: ReactNode }) {
  return (
    <div className="card relative min-w-0 px-4 py-3">
      <dt className="truncate text-xs text-slate-500">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold text-slate-900">{value}</dd>
      <dd className={clsx('mt-0.5 truncate text-xs', alert ? 'font-medium text-rose-700' : 'text-slate-500')} title={note}>
        {note}
      </dd>
      {action}
    </div>
  );
}
