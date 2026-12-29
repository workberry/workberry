import type { Plan } from '@workberry/api-client';
import { PERSON_COLORS } from '@workberry/core/planning';
import clsx from 'clsx';
import { Users } from 'lucide-react';
import type { ReactNode } from 'react';
import { CalendarDialog } from './AutomaticLeave';
import { CoreTeamDialog } from './CoreTeamDialog';
import { HoursDialog } from './HoursDialog';
import { LoadError } from '../LoadError';
import { PlanToolbar } from './PlanToolbar';
import { SprintDatesDialog } from './SprintDatesDialog';
import { TeamDayDialog } from './TeamDayDialog';
import { TicketPlanDialog } from './TicketPlanDialog';
import { TimeOffDialog } from './TimeOffDialog';
import type { usePlanScreen } from './usePlanScreen';

/** Loading, errors, first-time setup, the filter row and the dialogs around a planning screen. */
export function PlanFrame({
  screen,
  title,
  tabs,
  onSprint,
  onWho,
  children,
}: {
  screen: ReturnType<typeof usePlanScreen>;
  title: string;
  tabs?: ReactNode;
  onSprint: (id: number) => void;
  onWho: (id: string | undefined) => void;
  children: (plan: Plan) => ReactNode;
}) {
  const { plan, who, canEdit, dialog, setDialog } = screen;
  const close = () => setDialog(null);
  const data = plan.data;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h1 className="text-lg font-semibold tracking-tight">{title}</h1>
        {tabs}
        {canEdit && Boolean(data?.people.length) && (
          <button type="button" className="btn btn-sm ml-auto" onClick={() => setDialog({ kind: 'team' })}>
            <Users className="h-3.5 w-3.5" />
            Core team
          </button>
        )}
      </div>

      <LoadError query={plan} what="the plan" />
      {!data && !plan.isError && (
        <div className="space-y-4" aria-busy>
          <div className="h-9 w-80 max-w-full animate-pulse rounded-md bg-slate-200" />
          <div className="h-72 animate-pulse rounded-2xl bg-slate-200" />
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="card h-72 animate-pulse" />
            <div className="card h-72 animate-pulse" />
          </div>
        </div>
      )}

      {data && data.people.length === 0 && <Setup canEdit={canEdit} onStart={() => setDialog({ kind: 'team' })} />}
      {data && data.people.length > 0 && (
        <>
          <PlanToolbar plan={data} who={who} onSprint={onSprint} onWho={onWho} />
          {/* The last sprint stays on screen, dimmed, while the next one loads. */}
          <div className={clsx('space-y-4 transition-opacity', plan.isPlaceholderData && 'opacity-50')}>{children(data)}</div>
        </>
      )}

      {dialog?.kind === 'team' && <CoreTeamDialog onClose={close} />}
      {dialog?.kind === 'dates' && data?.sprint && <SprintDatesDialog sprint={data.sprint} onClose={close} />}
      {dialog?.kind === 'calendar' && data && <CalendarDialog plan={data} accountId={dialog.accountId} onClose={close} />}
      {dialog?.kind === 'off' && data && <TimeOffDialog people={data.people.filter((p) => canEdit || p.me)} timeOff={data.timeOff} calendar={data.calendar} weekendDays={data.weekendDays} target={dialog} onClose={close} />}
      {dialog?.kind === 'hours' && <HoursDialog accountId={dialog.accountId} onClose={close} />}
      {dialog?.kind === 'day' && data && <TeamDayDialog date={dialog.date} day={data.calendar.find((d) => d.date === dialog.date)} onClose={close} />}
      {dialog?.kind === 'ticket' && <TicketPlanDialog issue={dialog.issue} onClose={close} />}
    </div>
  );
}

function Setup({ canEdit, onStart }: { canEdit: boolean; onStart: () => void }) {
  return (
    <div className="flex flex-col items-center rounded-2xl bg-slate-900 px-6 py-14 text-center text-slate-300">
      <div className="flex -space-x-2">
        {PERSON_COLORS.slice(0, 4).map((color) => (
          <span key={color.id} className="h-11 w-11 rounded-full border-4 border-slate-900" style={{ background: color.dark }} />
        ))}
      </div>
      <h2 className="mt-5 text-xl font-semibold text-white">Pick your core team</h2>
      <p className="mt-2 max-w-md text-sm">
        Choose the people whose work you plan: developers, data engineers, QA, their lead. Each person gets a colour, and the capacity, timeline and charts are worked out for them instead of everyone who ever touched the board.
      </p>
      {canEdit ? (
        <button type="button" className="btn btn-primary mt-6" onClick={onStart}>
          <Users className="h-4 w-4" />
          Choose people
        </button>
      ) : (
        <p className="mt-6 text-sm text-slate-400">Ask a Workberry lead to choose the core team.</p>
      )}
    </div>
  );
}
