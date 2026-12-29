import type { DayWorklog } from '@workberry/api-client';
import { formatDateLabel } from '@workberry/core/time';
import { Wand2, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useDayWorklogs, useDeleteWork, useEditWork } from '../api';
import { editDraftKey } from '../lib/drafts';
import { fmtMinutes } from '../lib/format';
import { FillDay } from './FillDay';
import { LoadError } from './LoadError';
import { LogForm, type LogEntry, type LogFormValues } from './LogForm';
import { errorMessage, useToast } from './Toast';
import { WorklogList } from './WorklogList';

export function DayPanel({ date, today, timeZone, onClose }: { date: string; today: string; timeZone: string; onClose: () => void }) {
  const day = useDayWorklogs(date);
  const edit = useEditWork();
  const del = useDeleteWork();
  const toast = useToast();
  const [editing, setEditing] = useState<DayWorklog | null>(null);
  /** The day whose suggestions are open; they cost Jira requests, so they wait to be asked for. */
  const [filling, setFilling] = useState<string | null>(null);

  const total = (day.data ?? []).reduce((sum, w) => sum + w.timeSpentSeconds, 0) / 60;
  const initial = useMemo<LogFormValues | null>(
    () => (editing ? { duration: editing.timeSpent, date: editing.startedDate, time: editing.startedTime, comment: editing.commentText ?? '' } : null),
    [editing],
  );

  const save = async (values: LogEntry, seconds: number): Promise<boolean> => {
    if (!editing) return false;
    try {
      const result = await edit.mutateAsync({
        key: editing.issueKey,
        id: editing.id,
        body: { timeSpentSeconds: seconds, date: values.date, time: values.time, comment: values.comment.trim() },
      });
      toast.push('success', `Updated ${result.worklog.timeSpent} on ${editing.issueKey}`);
      for (const warning of result.warnings) toast.push('warning', warning);
      setEditing(null);
      return true;
    } catch (error) {
      toast.push('error', 'Could not update', errorMessage(error));
      return false;
    }
  };

  const remove = (worklog: DayWorklog) => {
    if (!window.confirm(`Delete ${worklog.timeSpent} on ${worklog.issueKey}? This removes it from Jira.`)) return;
    del.mutate(
      { key: worklog.issueKey, id: worklog.id },
      {
        onSuccess: () => toast.push('success', `Deleted ${worklog.timeSpent} from ${worklog.issueKey}`),
        onError: (error) => toast.push('error', 'Could not delete', errorMessage(error)),
      },
    );
  };

  return (
    <section className="card p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">
          {formatDateLabel(date, true)} {day.data && <span className="ml-2 font-normal text-slate-500">{fmtMinutes(total)} logged</span>}
        </h2>
        <button type="button" onClick={onClose} className="btn btn-ghost btn-sm" title="Close (Esc)">
          <X className="h-4 w-4" />
        </button>
      </div>
      {editing && initial && (
        <div className="mt-3 rounded-md border border-indigo-100 bg-indigo-50/50 p-3">
          <div className="mb-2 text-xs font-medium tracking-wide text-slate-500 uppercase">
            Edit entry on {editing.issueKey}
          </div>
          <LogForm key={editing.id} draftKey={editDraftKey(editing.id)} initial={initial} today={today} timeZone={timeZone} submitLabel="Save changes" busy={edit.isPending} autoFocus onSubmit={save} onCancel={() => setEditing(null)} />
        </div>
      )}
      <div className="mt-2">
        <LoadError query={day} what="this day" />
        {day.isPending && <p className="py-3 text-sm text-slate-400">Loading…</p>}
        {day.data && (
          <WorklogList
            worklogs={day.data}
            showIssue
            editingId={editing?.id}
            busyId={del.isPending ? del.variables?.id : null}
            onEdit={setEditing}
            onDelete={remove}
            emptyText="Nothing logged on this day."
          />
        )}
      </div>
      {date <= today && day.data && (
        <>
          {filling === date ? (
            <FillDay key={date} date={date} today={today} timeZone={timeZone} worklogs={day.data} />
          ) : (
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
              <button type="button" className="btn btn-sm" onClick={() => setFilling(date)}>
                <Wand2 className="h-3 w-3" />
                Fill this day
              </button>
              <p className="text-xs text-slate-500">
                See what Jira says you worked on, or open a ticket below to log time on <span className="font-medium text-slate-700">{formatDateLabel(date)}</span>.
              </p>
            </div>
          )}
        </>
      )}
    </section>
  );
}
