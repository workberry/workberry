/** How a team works. The setup guide and Settings ask the same questions. */
import { weekdayName } from '@workberry/core/time';
import clsx from 'clsx';
import { useId } from 'react';
import { useBoards, useStartStatuses } from '../../api';
import { errorMessage } from '../Toast';
import { Field } from './Field';

const KINDS: Record<string, string> = { scrum: 'Scrum', kanban: 'Kanban', simple: 'team-managed' };
/** Monday first, as `Date` counts them. */
const WEEK = [1, 2, 3, 4, 5, 6, 0].map((day) => ({ day, name: weekdayName(`2024-01-0${day === 0 ? 7 : day}`) }));

/** `null` is the project's first board, one with sprints where there is one. */
export function BoardField({ projectKey, value, onChange }: { projectKey: string | null; value: number | null; onChange: (id: number | null) => void }) {
  const boards = useBoards(projectKey);
  const known = value === null || boards.data?.some((b) => b.id === value);
  return (
    <Field label="Board" hint="Its sprints are the ones Workberry shows. If it has none, Workberry counts by the week.">
      <select className="input w-full" value={value ?? ''} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
        <option value="">Automatic{boards.data?.[0] ? ` (${boards.data[0].name})` : ''}</option>
        {!known && <option value={value!}>#{value}</option>}
        {boards.data?.map((board) => (
          <option key={board.id} value={board.id}>
            {board.name} ({KINDS[board.kind] ?? board.kind})
          </option>
        ))}
      </select>
      {boards.data?.length === 0 && <p className="mt-1 text-xs text-slate-600">You can see no board of this project. That is fine: Workberry counts by the week.</p>}
      {boards.error && <p className="mt-1 text-xs text-rose-700">{errorMessage(boards.error)}</p>}
    </Field>
  );
}

export function WorkingDaysField({ weekendDays, onChange }: { weekendDays: readonly number[]; onChange: (weekendDays: number[]) => void }) {
  const last = weekendDays.length === 6;
  return (
    <fieldset>
      <legend className="label">Working days</legend>
      <div className="mt-1 flex gap-1">
        {WEEK.map(({ day, name }) => {
          const works = !weekendDays.includes(day);
          return (
            <button
              key={day}
              type="button"
              aria-pressed={works}
              disabled={works && last}
              title={works && last ? 'A team works at least one day' : undefined}
              onClick={() => onChange(works ? [...weekendDays, day].sort() : weekendDays.filter((d) => d !== day))}
              className={clsx(
                'min-w-0 flex-1 rounded-md border py-1.5 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40',
                works ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-slate-200 bg-white text-slate-500 enabled:hover:border-slate-300',
              )}
            >
              {name}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

/** Every zone this computer knows; typing in the field narrows the list. */
const ALL_ZONES: readonly string[] = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : ['UTC'];

export function isTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** Checked as typed, so a made-up zone is caught before the form is sent. */
export function TimeZoneField({ value, onChange, hint }: { value: string; onChange: (zone: string) => void; hint?: string }) {
  const id = useId();
  const wrong = value.trim() !== '' && !isTimeZone(value.trim());
  return (
    <Field label="Time zone" {...(hint !== undefined && !wrong ? { hint } : {})}>
      <input className={clsx('input w-full', wrong && 'border-rose-400')} value={value} onChange={(e) => onChange(e.target.value)} required list={id} />
      <datalist id={id}>
        {ALL_ZONES.map((zone) => (
          <option key={zone} value={zone} />
        ))}
      </datalist>
      {wrong && (
        <span role="alert" className="mt-0.5 block text-[11px] text-rose-700">
          Not a known time zone. Pick one from the list, like Asia/Kolkata.
        </span>
      )}
    </Field>
  );
}

/** Kept as typed; `pointMinutes` reads it. */
export function PointHoursField({ value, onChange }: { value: string; onChange: (hours: string) => void }) {
  return (
    <Field label="Hours in a story point" hint="0 if points are not time for you">
      <input type="number" min={0} max={40} step="any" className="input w-full" value={value} onChange={(e) => onChange(e.target.value)} required />
    </Field>
  );
}

export const pointMinutes = (hours: string): number => Math.round(Number(hours) * 60);

/** `null` follows the project's usual status. */
export function StartStatusField({ projectKey, value, onChange }: { projectKey: string | null; value: string | null; onChange: (status: string) => void }) {
  const options = useStartStatuses(projectKey);
  const chosen = value ?? options.data?.suggested ?? '';
  const statuses = [...new Set([...(chosen ? [chosen] : []), ...(options.data?.statuses ?? [])])].sort((a, b) => a.localeCompare(b));
  return (
    <Field label="Start work moves a ticket to">
      <select className="input w-full" value={chosen} onChange={(e) => onChange(e.target.value)} disabled={statuses.length === 0}>
        {statuses.length === 0 && <option value="">{options.isPending ? 'Asking Jira…' : 'No status found'}</option>}
        {statuses.map((status) => (
          <option key={status} value={status}>
            {status}
          </option>
        ))}
      </select>
    </Field>
  );
}
