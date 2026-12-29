import { isUnreachable, type Issue, type Worklog } from '@workberry/api-client';
import { startState } from '@workberry/core/planning';
import clsx from 'clsx';
import { ArrowRightLeft, ExternalLink, GitBranch, Play, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useDeleteWork, useEditWork, useIssue, useLogWork, useStartStatus } from '../api';
import { editDraftKey, logDraftKey } from '../lib/drafts';
import { fmtSeconds } from '../lib/format';
import { usePeriod } from '../lib/period';
import { CommentsTab } from './CommentsTab';
import { LoadError } from './LoadError';
import { LogForm, type LogEntry, type LogFormValues } from './LogForm';
import { PagesTab } from './PagesTab';
import { errorMessage, useToast } from './Toast';
import { WorklogList } from './WorklogList';

type Tab = 'log' | 'comments' | 'pages';

export function LogPanel({
  issue,
  date,
  today,
  timeZone,
  onStart,
  onMove,
  onClose,
}: {
  issue: Issue;
  /** The day new entries start on: the one picked in the week strip, else today. */
  date: string;
  today: string;
  timeZone: string;
  /** Left out for a ticket that is somebody else's to start. */
  onStart?: (() => void) | undefined;
  onMove: () => void;
  onClose: () => void;
}) {
  const detail = useIssue(issue.key);
  const log = useLogWork();
  const edit = useEditWork();
  const del = useDeleteWork();
  const toast = useToast();
  const [editing, setEditing] = useState<Worklog | null>(null);
  const [showDescription, setShowDescription] = useState(false);
  const [tab, setTab] = useState<Tab>('log');

  const initial = useMemo<LogFormValues>(
    () =>
      editing
        ? { duration: editing.timeSpent, date: editing.startedDate, time: editing.startedTime, comment: editing.commentText ?? '' }
        : { duration: '', date, time: null, comment: '' },
    [editing, date],
  );
  const draftKey = editing ? editDraftKey(editing.id) : logDraftKey(issue.key);

  const submit = async (values: LogEntry, seconds: number): Promise<boolean> => {
    try {
      const body = { timeSpentSeconds: seconds, date: values.date, time: values.time, comment: values.comment.trim() };
      const result = editing
        ? await edit.mutateAsync({ key: issue.key, id: editing.id, body })
        : await log.mutateAsync({ key: issue.key, body });
      toast.push('success', `${editing ? 'Updated' : 'Logged'} ${result.worklog.timeSpent} on ${issue.key}`);
      for (const warning of result.warnings) toast.push('warning', warning);
      setEditing(null);
      return true;
    } catch (error) {
      // The connection may have dropped after the entry was sent.
      const unsure = !editing && isUnreachable(error);
      toast.push('error', `Could not ${editing ? 'update' : 'log'} work`, unsure ? 'Workberry could not be reached. Look at the worklogs below before you try again, in case it was saved.' : errorMessage(error));
      return false;
    }
  };

  const remove = (worklog: Worklog) => {
    if (!window.confirm(`Delete ${worklog.timeSpent} logged on ${worklog.startedDate}? This removes it from Jira.`)) return;
    del.mutate(
      { key: issue.key, id: worklog.id },
      {
        onSuccess: () => toast.push('success', `Deleted ${worklog.timeSpent} from ${issue.key}`),
        onError: (error) => toast.push('error', 'Could not delete', errorMessage(error)),
      },
    );
  };

  const startStatus = useStartStatus();
  const period = usePeriod();
  const description = detail.data?.descriptionText ?? '';
  const status = detail.data?.issue.status ?? issue.status;
  const start = startState(detail.data?.issue ?? issue, startStatus);

  return (
    <div className="border-t border-indigo-100 bg-indigo-50/40 px-4 py-4">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <a href={issue.jiraUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-indigo-700 hover:underline">
              {issue.key}
              <ExternalLink className="h-3 w-3" />
            </a>
            <span className="text-slate-500">{status}</span>
            {onStart && start !== 'past' && (
              <button
                type="button"
                className={clsx('btn btn-sm', start === 'start' && 'btn-primary')}
                onClick={onStart}
                title={start === 'start' ? `Move it to ${startStatus} and create its branch` : 'Create a branch for this ticket'}
              >
                {start === 'start' ? <Play className="h-3 w-3" /> : <GitBranch className="h-3 w-3" />}
                {start === 'start' ? 'Start work' : 'Create branch'}
              </button>
            )}
            <button type="button" className="btn btn-sm" onClick={onMove} title="Change the status in Jira">
              <ArrowRightLeft className="h-3 w-3" />
              Move to…
            </button>
            {issue.assigneeDisplayName && <span className="text-slate-400">· {issue.assigneeDisplayName}</span>}
          </div>
          <h3 className="mt-0.5 text-base font-medium text-slate-900">{issue.summary}</h3>
        </div>
        <button type="button" onClick={onClose} className="btn btn-ghost btn-sm" title="Close (Esc)">
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="mt-3 flex gap-1 border-b border-indigo-100 text-sm">
        {(
          [
            ['log', 'Log work'],
            ['comments', 'Comments'],
            ['pages', 'Confluence'],
          ] as Array<[Tab, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={clsx(
              '-mb-px border-b-2 px-3 py-1.5',
              tab === id ? 'border-indigo-600 font-medium text-indigo-700' : 'border-transparent text-slate-500 hover:text-slate-800',
            )}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="mt-4 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <div className="min-w-0">
          {tab === 'log' && (
            <>
              <div className="mb-2 flex items-center justify-between">
                <h4 className="text-xs font-medium tracking-wide text-slate-500 uppercase">{editing ? `Edit entry from ${editing.startedDate}` : 'Log work'}</h4>
                <span className="hidden text-xs text-slate-400 md:inline">
                  <span className="kbd">Enter</span> saves · <span className="kbd">Esc</span> closes
                </span>
              </div>
              <LogForm
                key={draftKey}
                draftKey={draftKey}
                initial={initial}
                today={today}
                timeZone={timeZone}
                repeat={!editing}
                submitLabel={editing ? 'Save changes' : 'Log work'}
                busy={log.isPending || edit.isPending}
                autoFocus
                onSubmit={submit}
                onCancel={editing ? () => setEditing(null) : onClose}
              />

              <div className="mt-4">
                <h4 className="mb-1 flex items-baseline justify-between text-xs font-medium tracking-wide text-slate-500 uppercase">
                  <span>Worklogs</span>
                  <span className="text-slate-400 normal-case">
                    {fmtSeconds(issue.myLoggedSeconds)} mine · {fmtSeconds(issue.loggedTotalSeconds)} total
                  </span>
                </h4>
                <LoadError query={detail} what="the worklogs" />
                {detail.isPending && <p className="py-3 text-sm text-slate-400">Loading…</p>}
                {detail.data && (
                  <WorklogList worklogs={detail.data.worklogs} editingId={editing?.id} busyId={del.isPending ? del.variables?.id : null} onEdit={setEditing} onDelete={remove} />
                )}
              </div>
            </>
          )}
          {tab === 'comments' && <CommentsTab issueKey={issue.key} />}
          {tab === 'pages' && <PagesTab issueKey={issue.key} />}
        </div>

        <aside className="text-sm">
          <h4 className="mb-1 text-xs font-medium tracking-wide text-slate-500 uppercase">Description</h4>
          {!detail.data ? (
            <p className="text-slate-400">{detail.isPending ? 'Loading…' : 'Not available right now'}</p>
          ) : description ? (
            <>
              <p className={showDescription ? 'whitespace-pre-wrap text-slate-700' : 'line-clamp-6 whitespace-pre-wrap text-slate-700'}>{description}</p>
              {description.length > 300 && (
                <button type="button" className="mt-1 text-xs text-indigo-700 hover:underline" onClick={() => setShowDescription((v) => !v)}>
                  {showDescription ? 'Show less' : 'Show more'}
                </button>
              )}
            </>
          ) : (
            <p className="text-slate-400 italic">No description</p>
          )}
          <dl className="mt-4 grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-slate-500">
            <dt>Type</dt>
            <dd className="text-slate-700">{issue.type ?? '—'}</dd>
            <dt>Priority</dt>
            <dd className="text-slate-700">{issue.priority ?? '—'}</dd>
            {period === 'sprint' && (
              <>
                <dt>Sprint</dt>
                <dd className="text-slate-700">{detail.data?.sprint?.name ?? '—'}</dd>
              </>
            )}
            {issue.parentKey && (
              <>
                <dt>Parent</dt>
                <dd className="text-slate-700">{issue.parentKey}</dd>
              </>
            )}
          </dl>
        </aside>
      </div>

    </div>
  );
}
