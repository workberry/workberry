import type { Plan } from '@workberry/api-client';
import { formatDateLabel } from '@workberry/core/time';
import { useState, type FormEvent } from 'react';
import { useSetCalendarDay } from '../../api';
import { Modal } from '../Modal';
import { errorMessage, useToast } from '../Toast';

const KINDS = [
  { id: 'full', label: 'Working day' },
  { id: 'half', label: 'Half day' },
  { id: 'holiday', label: 'Holiday' },
] as const;

/** Make a day a holiday or a half day for the whole team, and give it a name. Leads only. */
export function TeamDayDialog({ date, day, onClose }: { date: string; day: Plan['calendar'][number] | undefined; onClose: () => void }) {
  const save = useSetCalendarDay();
  const toast = useToast();
  const [kind, setKind] = useState<(typeof KINDS)[number]['id']>(day?.kind ?? 'holiday');
  const [name, setName] = useState(day?.note ?? '');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate(
      { date, kind, note: name.trim() },
      {
        onSuccess: () => {
          toast.push('success', `${formatDateLabel(date)} is ${kind === 'full' ? 'a working day' : kind === 'half' ? 'a half day' : 'a holiday'} for the whole team`, 'Capacity is updated');
          onClose();
        },
        onError: (e) => toast.push('error', 'Could not change the day', errorMessage(e)),
      },
    );
  };

  return (
    <Modal title={`${formatDateLabel(date, true)}, whole team`} description="Changes everyone's capacity on this day. Kept in Workberry only." busy={save.isPending} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <fieldset>
          <legend className="label">This day is</legend>
          <div className="mt-1 flex flex-wrap gap-4 text-sm">
            {KINDS.map(({ id, label }) => (
              <label key={id} className="flex items-center gap-2">
                <input type="radio" name="kind" checked={kind === id} onChange={() => setKind(id)} /> {label}
              </label>
            ))}
          </div>
        </fieldset>
        <label className="block">
          <span className="label">Name (optional)</span>
          <input className="input mt-1 w-full" maxLength={200} value={kind === 'full' ? '' : name} disabled={kind === 'full'} onChange={(e) => setName(e.target.value)} placeholder="Republic Day" />
        </label>
        <div className="flex items-center justify-end gap-2">
          <button type="button" className="btn" onClick={onClose} disabled={save.isPending}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={save.isPending}>
            {save.isPending ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
