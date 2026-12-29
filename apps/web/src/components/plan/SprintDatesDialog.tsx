import type { PlanSprint } from '@workberry/api-client';
import { useState, type FormEvent } from 'react';
import { useSetSprintDates } from '../../api';
import { Modal } from '../Modal';
import { errorMessage, useToast } from '../Toast';

/** For a sprint Jira has no dates for yet. Kept in Workberry; Jira's own dates win once they exist. */
export function SprintDatesDialog({ sprint, onClose }: { sprint: PlanSprint; onClose: () => void }) {
  const save = useSetSprintDates();
  const toast = useToast();
  const [startDate, setStart] = useState(sprint.startDate ?? '');
  const [endDate, setEnd] = useState(sprint.endDate ?? '');
  const send = (dates: { startDate: string; endDate: string } | null) =>
    save.mutate(
      { sprintId: sprint.id, dates },
      {
        onSuccess: () => {
          toast.push('success', dates ? `Dates set for ${sprint.name}` : `${sprint.name} uses the suggested dates again`);
          onClose();
        },
        onError: (e) => toast.push('error', 'Could not save the dates', errorMessage(e)),
      },
    );
  return (
    <Modal title={`Dates for ${sprint.name}`} description="Jira has no dates for this sprint yet. These are kept in Workberry for planning, and Jira's own dates replace them once the sprint is scheduled there." busy={save.isPending} onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          send({ startDate, endDate });
        }}
      >
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="label">First day</span>
            <input type="date" required className="input mt-1 w-full" value={startDate} onChange={(e) => setStart(e.target.value)} />
          </label>
          <label className="block">
            <span className="label">Last day</span>
            <input type="date" required min={startDate} className="input mt-1 w-full" value={endDate} onChange={(e) => setEnd(e.target.value)} />
          </label>
        </div>
        <div className="flex items-center justify-end gap-2">
          {sprint.datesFrom === 'planned' && (
            <button type="button" className="btn mr-auto" disabled={save.isPending} onClick={() => send(null)}>
              Use the suggestion
            </button>
          )}
          <button type="button" className="btn" onClick={onClose} disabled={save.isPending}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={save.isPending || !startDate || endDate < startDate}>
            {save.isPending ? 'Saving…' : 'Save dates'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
