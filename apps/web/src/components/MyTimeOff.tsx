import type { TimeOffDay } from '@workberry/api-client';
import { joinLeave } from '@workberry/core/capacity';
import { formatRangeLabel } from '@workberry/core/time';
import { TreePalm } from 'lucide-react';

/** One's own leave on the Today page: mark it, or open the current or next one. */
export function MyTimeOff({ mine, weekendDays, today, date, onOpen }: { mine: readonly TimeOffDay[]; weekendDays: readonly number[]; today: string; date: string; onOpen: (date: string) => void }) {
  const next = joinLeave(mine, weekendDays).find((leave) => leave.to >= today);
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm">
      <button type="button" className="btn btn-sm" onClick={() => onOpen(date)}>
        <TreePalm className="h-3.5 w-3.5" />
        Mark time off
      </button>
      {next && (
        <button type="button" className="text-left text-slate-600 underline-offset-2 hover:text-slate-900 hover:underline" onClick={() => onOpen(next.from)}>
          {next.from <= today ? 'Off now' : 'Next off'}: {formatRangeLabel(next.from, next.to)}
          {next.kind === 'half' && (next.from === next.to ? ', half day' : ', half days')}
        </button>
      )}
    </div>
  );
}
