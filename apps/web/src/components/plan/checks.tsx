import { CHECKS, type CheckId } from '@workberry/core/planning';
import clsx from 'clsx';
import { CalendarX2, CircleAlert, CircleHelp, ClockAlert, Hourglass, Scale, TimerOff, TriangleAlert, UserX, type LucideIcon } from 'lucide-react';

const ICONS: Record<CheckId, LucideIcon> = {
  overdue: CircleAlert,
  'over-plan': ClockAlert,
  'waiting-to-close': Hourglass,
  'points-differ': Scale,
  'no-due-date': CalendarX2,
  'no-points': CircleHelp,
  'nothing-logged': TimerOff,
  unassigned: UserX,
};

const TONES = {
  critical: 'border-rose-200 bg-rose-50 text-rose-800',
  serious: 'border-orange-200 bg-orange-50 text-orange-900',
  warning: 'border-amber-200 bg-amber-50 text-amber-900',
};

export function checkInfo(id: CheckId) {
  return CHECKS.find((c) => c.id === id)!;
}

export function CheckIcon({ id, className }: { id: CheckId; className?: string }) {
  const Icon = ICONS[id] ?? TriangleAlert;
  return <Icon className={clsx('h-3.5 w-3.5 shrink-0', className)} aria-hidden />;
}

export function CheckBadge({ id }: { id: CheckId }) {
  const info = checkInfo(id);
  return (
    <span title={info.help} className={clsx('inline-flex items-center gap-1 rounded-full border px-1.5 py-px text-[11px] font-medium whitespace-nowrap', TONES[info.tone])}>
      <CheckIcon id={id} className="h-3 w-3" />
      {info.label}
    </span>
  );
}

/** A check as a filter: its count, and pressed or not. */
export function CheckChip({ id, count, active, onClick }: { id: CheckId; count: number; active: boolean; onClick: () => void }) {
  const info = checkInfo(id);
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      disabled={count === 0 && !active}
      title={info.help}
      className={clsx(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium whitespace-nowrap transition disabled:cursor-default disabled:opacity-40',
        active ? 'border-slate-900 bg-slate-900 text-white' : count ? TONES[info.tone] : 'border-slate-200 bg-white text-slate-500',
      )}
    >
      <CheckIcon id={id} />
      {info.label}
      <span className="tabular-nums">{count}</span>
    </button>
  );
}
