import type { Worklog } from '@workberry/api-client';
import { formatDateLabel } from '@workberry/core/time';
import clsx from 'clsx';
import { Pencil, Trash2 } from 'lucide-react';

export type ListedWorklog = Worklog & { issueSummary?: string };

export function WorklogList<T extends ListedWorklog>({
  worklogs,
  showIssue,
  editingId,
  busyId,
  onEdit,
  onDelete,
  emptyText = 'Nothing logged yet.',
}: {
  worklogs: T[];
  showIssue?: boolean | undefined;
  editingId?: string | null | undefined;
  busyId?: string | null | undefined;
  onEdit: (worklog: T) => void;
  onDelete: (worklog: T) => void;
  emptyText?: string;
}) {
  if (worklogs.length === 0) return <p className="py-3 text-sm text-slate-500">{emptyText}</p>;
  return (
    <ul className="divide-y divide-slate-100">
      {worklogs.map((w) => (
        <li
          key={w.id}
          className={clsx('flex flex-wrap items-start gap-x-3 gap-y-1 py-2 text-sm sm:flex-nowrap', editingId === w.id && 'rounded bg-indigo-50/60 px-2 -mx-2', busyId === w.id && 'opacity-50')}
        >
          <div className="w-32 shrink-0 text-slate-500 tabular-nums">
            {formatDateLabel(w.startedDate)} <span className="text-slate-400">{w.startedTime}</span>
          </div>
          <div className="w-16 shrink-0 font-medium tabular-nums">{w.timeSpent}</div>
          <div className="order-last w-full min-w-0 sm:order-none sm:w-auto sm:flex-1">
            {showIssue && (
              <div className="truncate">
                <span className="font-medium text-slate-700">{w.issueKey}</span>
                {w.issueSummary && <span className="text-slate-500"> · {w.issueSummary}</span>}
              </div>
            )}
            <div className={clsx('truncate', w.commentText ? 'text-slate-700' : 'text-slate-400 italic')}>{w.commentText || 'No comment'}</div>
            {!w.mine && <div className="text-xs text-slate-400">{w.authorDisplayName}</div>}
          </div>
          {w.mine && (
            <div className="ml-auto flex shrink-0 items-center gap-1">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => onEdit(w)} title="Edit" disabled={busyId === w.id}>
                <Pencil className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm text-rose-600 hover:bg-rose-50"
                onClick={() => onDelete(w)}
                title="Delete"
                disabled={busyId === w.id}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
