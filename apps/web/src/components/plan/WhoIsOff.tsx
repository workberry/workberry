import type { Plan, PlanPerson } from '@workberry/api-client';
import { joinLeave, type Leave } from '@workberry/core/capacity';
import { personColor } from '@workberry/core/planning';
import { formatDateLabel, formatRangeLabel } from '@workberry/core/time';
import { CalendarOff, Plus } from 'lucide-react';
import { dayCount } from '../../lib/planView';
import { PersonBadge } from './PersonBadge';

const ROW = 'flex w-full items-center gap-2.5 rounded-md px-1 py-1.5 text-left text-sm outline-none enabled:hover:bg-slate-50 focus-visible:bg-indigo-50';

export function ownId(plan: Plan): string | undefined {
  return plan.people.find((p) => p.me)?.accountId;
}

export interface TimeOffRange extends Leave {
  person: PlanPerson;
}

/** Everyone's leave, soonest first. */
export function timeOffRanges(plan: Plan): TimeOffRange[] {
  return plan.people
    .flatMap((person) => joinLeave(plan.timeOff.filter((d) => d.accountId === person.accountId), plan.weekendDays).map((leave) => ({ ...leave, person })))
    .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
}

/** Upcoming leave and team holidays, soonest first. Rows one may change open their dialog. */
export function WhoIsOffCard({
  plan,
  who,
  canEdit,
  onLeave,
  onHoliday,
  limit = 6,
}: {
  plan: Plan;
  who: string | undefined;
  canEdit: boolean;
  onLeave: (accountId: string, date: string) => void;
  onHoliday: (date: string) => void;
  limit?: number;
}) {
  const own = ownId(plan);
  const addFor = canEdit ? (who ?? own ?? plan.people[0]?.accountId) : own;
  const ranges = timeOffRanges(plan).filter((r) => r.to >= plan.today && (!who || r.person.accountId === who));
  const holidays = plan.calendar.filter((d) => d.date >= plan.today && d.kind !== 'full').sort((a, b) => (a.date < b.date ? -1 : 1));
  const rows = [
    ...ranges.map((range) => ({ date: range.from, range, holiday: null })),
    ...holidays.map((holiday) => ({ date: holiday.date, range: null, holiday })),
  ].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  return (
    <section className="card flex min-w-0 flex-col p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Who is off, and when</h2>
          <p className="mt-0.5 text-xs text-slate-500">Leave and team holidays from today on.</p>
        </div>
        {addFor && (
          <button type="button" className="btn btn-sm" onClick={() => onLeave(addFor, plan.today)}>
            <Plus className="h-3.5 w-3.5" />
            Add
          </button>
        )}
      </div>
      {rows.length === 0 ? (
        <div className="mt-3 flex min-h-32 items-center justify-center rounded-lg bg-slate-50 px-6 text-center text-sm text-slate-500">Nobody has marked time off yet. Add it here and the capacity follows.</div>
      ) : (
        <ul className="mt-3 space-y-1">
          {rows.slice(0, limit).map(({ date, range, holiday }) =>
            range ? (
              <li key={`${range.person.accountId}-${date}`}>
                <button type="button" disabled={!canEdit && !range.person.me} onClick={() => onLeave(range.person.accountId, range.from)} className={ROW}>
                  <PersonBadge name={range.person.displayName} color={personColor(range.person.color)} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-slate-900">{range.person.displayName}</span>
                    <span className="block truncate text-xs text-slate-500">
                      {formatRangeLabel(range.from, range.to)}
                      {range.reason && ` · ${range.reason}`}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs text-slate-600 tabular-nums">
                    {range.from <= plan.today ? <span className="font-medium text-amber-800">off now</span> : dayCount(range.days)}
                  </span>
                </button>
              </li>
            ) : (
              <li key={`team-${date}`}>
                <button type="button" disabled={!canEdit} onClick={() => onHoliday(date)} className={ROW}>
                  <span className="flex h-7 w-7 items-center justify-center rounded-full bg-slate-100 text-slate-600">
                    <CalendarOff className="h-3.5 w-3.5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-slate-900">{holiday!.note ?? (holiday!.kind === 'half' ? 'Half day' : 'Holiday')}</span>
                    <span className="block text-xs text-slate-500">{formatDateLabel(date)} · whole team</span>
                  </span>
                  <span className="shrink-0 text-xs text-slate-600">{holiday!.kind === 'half' ? '0.5 days' : '1 day'}</span>
                </button>
              </li>
            ),
          )}
          {rows.length > limit && <li className="px-1 pt-1 text-xs text-slate-500">and {rows.length - limit} more on the time off tab</li>}
        </ul>
      )}
    </section>
  );
}
