import type { PlanIssue } from '@workberry/api-client';
import { CHECKS, checksFor, isDone, isOverdue, isWaitingToClose, personColor, type CheckId } from '@workberry/core/planning';
import { addDays, formatDateLabel } from '@workberry/core/time';
import { ArrowRight, CircleCheck, Inbox } from 'lucide-react';
import { useMemo, useState } from 'react';
import { periodOf } from '../../lib/period';
import { plural, type PersonPlan, type PlanView } from '../../lib/planView';
import { CheckBadge, CheckChip } from './checks';
import { PersonBadge } from './PersonBadge';

const SHOWN = 8;

/**
 * Tickets something is wrong with, most urgent first; click one to fix its dates or points.
 * Someone with nothing in the sprint is not in order for that reason alone, so their open tickets
 * from outside it are shown instead.
 */
export function AttentionCard({ view, onIssue, onPerson }: { view: PlanView; onIssue: (issue: PlanIssue) => void; onPerson: (accountId: string) => void }) {
  const [only, setOnly] = useState<CheckId | null>(null);
  const [all, setAll] = useState(false);
  const { today } = view.plan;
  const period = periodOf(view.plan);
  const idle = idlePeople(view);
  const alone = view.people.length === 1 ? idle[0] : undefined;
  // Someone with no hours on the plan is not expected to have work in it.
  const free = alone ? [] : idle.filter((p) => p.person.dailyTargetMinutes > 0);
  const listed = useMemo(() => {
    const rank = new Map(CHECKS.map((c, i) => [c.id, i]));
    const first = (checks: CheckId[]) => (checks.length ? rank.get(checks[0]!)! : CHECKS.length);
    return (alone ? alone.outside : view.items)
      .map((issue) => ({ issue, checks: checksFor(issue, today) }))
      .filter((row) => alone || row.checks.length > 0)
      .sort((a, b) => first(a.checks) - first(b.checks) || b.checks.length - a.checks.length || (a.issue.dueDate ?? '9').localeCompare(b.issue.dueDate ?? '9'));
  }, [alone, view.items, today]);
  const active = only && listed.some((r) => r.checks.includes(only)) ? only : null;
  const rows = active ? listed.filter((r) => r.checks.includes(active)) : listed;
  const shown = all ? rows : rows.slice(0, SHOWN);
  const people = new Map(view.plan.people.map((p) => [p.accountId, p]));

  return (
    <section className="card flex min-w-0 flex-col p-4" id="attention">
      <h2 className="text-sm font-semibold text-slate-900">Needs attention</h2>
      <p className="mt-0.5 text-xs text-slate-500">
        {alone ? `Nothing to do in ${view.sprint.name}. ${alone.outside.length ? `${outsideText(alone, today)}.` : 'No open tickets outside it either.'}` : 'Click a ticket to set its points and dates.'}
      </p>
      {free.length > 0 && (
        <ul className="mt-3 space-y-1.5">
          {free.map((p) => (
            <li key={p.person.accountId}>
              <button type="button" onClick={() => onPerson(p.person.accountId)} className="flex w-full items-center gap-2.5 rounded-lg bg-slate-50 px-2.5 py-2 text-left text-sm outline-none hover:bg-slate-100 focus-visible:ring-2 focus-visible:ring-indigo-500/40">
                <PersonBadge name={p.person.displayName} color={p.color} size="sm" />
                <span className="min-w-0 flex-1 text-slate-600">
                  <span className="font-medium text-slate-900">{p.person.displayName}</span> has nothing to do this {period}. {p.outside.length ? `${outsideText(p, today)}.` : 'No open tickets outside it either.'}
                </span>
                <ArrowRight className="h-4 w-4 shrink-0 text-slate-400" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      {listed.length === 0 ? (
        <div className="mt-3 flex min-h-32 flex-1 items-center justify-center gap-2 rounded-lg bg-slate-50 px-4 text-center text-sm text-slate-600">
          {view.items.length ? (
            <>
              <CircleCheck className="h-4 w-4 shrink-0 text-emerald-700" />
              Every ticket has an estimate, a due date and time that adds up.
            </>
          ) : (
            <>
              <Inbox className="h-4 w-4 shrink-0 text-slate-400" />
              No tickets in this {period}.
            </>
          )}
        </div>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {CHECKS.filter((c) => c.id !== 'unassigned').map((c) => (
              <CheckChip key={c.id} id={c.id} count={listed.filter((r) => r.checks.includes(c.id)).length} active={active === c.id} onClick={() => setOnly(active === c.id ? null : c.id)} />
            ))}
          </div>
          <ul className="mt-3 divide-y divide-slate-100 border-t border-slate-100">
            {shown.map(({ issue, checks }) => {
              const person = issue.assigneeAccountId ? people.get(issue.assigneeAccountId) : undefined;
              return (
                <li key={issue.key}>
                  <button type="button" onClick={() => onIssue(issue)} className="flex w-full items-start gap-2.5 rounded px-1 py-2 text-left text-sm outline-none hover:bg-slate-50 focus-visible:bg-indigo-50">
                    <PersonBadge name={issue.assigneeDisplayName ?? 'Unassigned'} color={personColor(person?.color)} size="sm" className="mt-0.5" />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        {issue.typeIconUrl && <img src={issue.typeIconUrl} alt={issue.type ?? ''} className="h-3.5 w-3.5" />}
                        <span className="shrink-0 font-medium text-slate-900">{issue.key}</span>
                        <span className="truncate text-slate-600">{issue.summary}</span>
                      </span>
                      <span className="mt-1 flex flex-wrap items-center gap-1">
                        {checks.map((c) => (
                          <CheckBadge key={c} id={c} />
                        ))}
                        <span className="text-[11px] text-slate-500">
                          {[issue.dueDate && !isDone(issue) ? `due ${dueText(issue.dueDate, today)}` : null, alone ? `${issue.status ?? 'No status'}, ${plannedIn(issue, view)}` : null].filter(Boolean).join(' · ')}
                        </span>
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {rows.length > SHOWN && (
            <button type="button" className="btn btn-ghost btn-sm mt-2 self-start" onClick={() => setAll((v) => !v)}>
              {all ? 'Show fewer' : `Show all ${rows.length}`}
            </button>
          )}
        </>
      )}
    </section>
  );
}

/** People in view with nothing in the sprint. Only until it ends: their open tickets are about now, not about then. */
export function idlePeople(view: PlanView): PersonPlan[] {
  return view.phase === 'after' ? [] : view.people.filter((p) => p.items.length === 0);
}

/** `1 overdue, 2 to close`, or nothing when all is on time. */
export function lateText(items: readonly PlanIssue[], today: string): string {
  const overdue = items.filter((i) => isOverdue(i, today)).length;
  const waiting = items.filter((i) => isWaitingToClose(i, today)).length;
  return [overdue && `${overdue} overdue`, waiting && `${waiting} to close`].filter(Boolean).join(', ');
}

/** `18 open tickets outside it, 1 overdue, 1 to close` */
function outsideText({ outside }: PersonPlan, today: string): string {
  return [`${plural(outside.length, 'open ticket')} outside it`, lateText(outside, today)].filter(Boolean).join(', ');
}

function plannedIn(issue: PlanIssue, view: PlanView): string {
  const next = view.plan.sprints.find((s) => s.state !== 'closed' && issue.sprintIds.includes(s.id));
  return next ? `in ${next.name}` : view.plan.usesSprints ? 'not planned in a sprint' : 'not planned yet';
}

export function dueText(date: string, today: string): string {
  if (date === today) return 'today';
  if (date === addDays(today, 1)) return 'tomorrow';
  return formatDateLabel(date);
}
