import type { PlanFieldsBody, PlanIssue } from '@workberry/api-client';
import { formatDateLabel } from '@workberry/core/time';
import { ExternalLink } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useSettings, useUpdatePlanFields } from '../../api';
import { hours, pointRate } from '../../lib/planView';
import { Modal } from '../Modal';
import { errorMessage, useToast } from '../Toast';

/** The facts the dialog needs; both a plan ticket and one from My sprint have them. */
export type EditableTicket = Pick<PlanIssue, 'key' | 'summary' | 'status' | 'assigneeDisplayName' | 'loggedMinutes' | 'jiraUrl' | 'storyPoints' | 'estimateMinutes' | 'startDate' | 'dueDate'>;

/** Set a ticket's points and dates. This one does write to Jira, and says so on the button. */
export function TicketPlanDialog({ issue, onClose }: { issue: EditableTicket; onClose: () => void }) {
  const save = useUpdatePlanFields();
  const minutesPerPoint = useSettings().data?.minutesPerPoint ?? 0;
  const toast = useToast();
  const [points, setPoints] = useState(issue.storyPoints === null ? '' : String(issue.storyPoints));
  const [startDate, setStart] = useState(issue.startDate ?? '');
  const [dueDate, setDue] = useState(issue.dueDate ?? '');

  const body: PlanFieldsBody = {};
  const nextPoints = points.trim() === '' ? null : Number(points);
  if (nextPoints !== issue.storyPoints) body.storyPoints = nextPoints;
  if ((startDate || null) !== issue.startDate) body.startDate = startDate || null;
  if ((dueDate || null) !== issue.dueDate) body.dueDate = dueDate || null;
  const wrongWay = Boolean(startDate && dueDate && dueDate < startDate);
  const changed = Object.keys(body).length > 0;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!changed || wrongWay) return;
    save.mutate(
      { key: issue.key, body },
      {
        onSuccess: (saved) => {
          toast.push('success', `${issue.key} updated in Jira`, [saved.storyPoints !== null ? `${saved.storyPoints} points` : null, saved.dueDate ? `due ${formatDateLabel(saved.dueDate)}` : null].filter(Boolean).join(' · ') || undefined);
          onClose();
        },
        onError: (e) => toast.push('error', `Could not update ${issue.key}`, errorMessage(e)),
      },
    );
  };

  return (
    <Modal
      title={issue.key}
      description={
        <>
          <span className="block text-slate-800">{issue.summary}</span>
          <span className="mt-1 flex flex-wrap items-center gap-x-3 text-xs">
            <span>{issue.status ?? 'No status'}</span>
            <span>{issue.assigneeDisplayName ?? 'Unassigned'}</span>
            <span>{hours(issue.loggedMinutes)} logged</span>
            <a href={issue.jiraUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-indigo-700 hover:underline">
              Open in Jira <ExternalLink className="h-3 w-3" />
            </a>
          </span>
        </>
      }
      busy={save.isPending}
      onClose={onClose}
    >
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block">
            <span className="label">Story points</span>
            <input autoFocus type="number" min={0} max={1000} step="any" className="input mt-1 w-full" value={points} onChange={(e) => setPoints(e.target.value)} placeholder="None" />
            <span className="mt-1 block text-xs text-slate-500">
              {nextPoints && minutesPerPoint ? `${hours(nextPoints * minutesPerPoint)} of work` : issue.estimateMinutes ? `Jira estimate: ${hours(issue.estimateMinutes)}` : pointRate(minutesPerPoint)}
            </span>
          </label>
          <label className="block">
            <span className="label">Start date</span>
            <input type="date" className="input mt-1 w-full" value={startDate} onChange={(e) => setStart(e.target.value)} />
          </label>
          <label className="block">
            <span className="label">Due date</span>
            <input type="date" className="input mt-1 w-full" value={dueDate} onChange={(e) => setDue(e.target.value)} />
          </label>
        </div>
        {wrongWay && <p className="text-sm text-rose-700">The due date must be on or after the start date.</p>}
        <div className="flex items-center justify-end gap-2">
          <button type="button" className="btn" onClick={onClose} disabled={save.isPending}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={!changed || wrongWay || save.isPending}>
            {save.isPending ? 'Saving to Jira…' : 'Save to Jira'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
