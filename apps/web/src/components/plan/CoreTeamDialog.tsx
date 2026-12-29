import type { CoreTeamBody, Member } from '@workberry/api-client';
import { CORE_TEAM_LIMIT, JOBS, PERSON_COLORS, jobLabel, nextFreeColor, personColor, type Job } from '@workberry/core/planning';
import clsx from 'clsx';
import { Search } from 'lucide-react';
import { useState } from 'react';
import { useMembers, useRefreshSync, useSetCoreTeam } from '../../api';
import { LoadError } from '../LoadError';
import { Modal } from '../Modal';
import { errorMessage, useToast } from '../Toast';
import { PersonBadge } from './PersonBadge';

type Choice = { job: Job; color: string };

/** Lead only: who the planning screens are about, with which job and which colour. */
export function CoreTeamDialog({ onClose }: { onClose: () => void }) {
  const members = useMembers();
  return (
    <Modal title="Core team" description="The people the dashboard, timeline and capacity plan are about. This does not change who may edit Workberry." onClose={onClose} wide>
      <LoadError query={members} what="the members" />
      {members.data ? <CoreTeamEditor members={members.data} onClose={onClose} onSaved={onClose} /> : members.isPending && <div className="h-64 animate-pulse rounded-lg bg-slate-100" />}
    </Modal>
  );
}

export function CoreTeamEditor({
  members,
  suggested = [],
  onClose,
  onSaved,
  labels = {},
}: {
  members: Member[];
  /** Ticked to begin with when there is no core team yet. */
  suggested?: Member[];
  onClose: () => void;
  onSaved: () => void;
  labels?: { cancel?: string; save?: string };
}) {
  const save = useSetCoreTeam();
  const refresh = useRefreshSync();
  const toast = useToast();
  const [chosen, setChosen] = useState<Record<string, Choice>>(() =>
    Object.fromEntries((members.some((m) => m.inCore) ? members.filter((m) => m.inCore) : suggested).map((m) => [m.accountId, { job: m.job ?? 'developer', color: m.color ?? 'blue' }])),
  );
  const [query, setQuery] = useState('');
  const count = Object.keys(chosen).length;
  const full = count >= CORE_TEAM_LIMIT;
  const colors = Object.values(chosen).map((c) => c.color);
  const shown = members.filter((m) => m.displayName.toLowerCase().includes(query.trim().toLowerCase()));

  const toggle = (member: Member, on: boolean) =>
    setChosen((current) => {
      const { [member.accountId]: _mine, ...others } = current;
      if (!on) return others;
      const color = nextFreeColor(Object.values(others).map((c) => c.color)) ?? PERSON_COLORS[0]!.id;
      return { ...others, [member.accountId]: { job: member.job ?? 'developer', color } };
    });
  const setJob = (id: string, job: Job) => setChosen((current) => ({ ...current, [id]: { ...current[id]!, job } }));
  /** Two people never share a colour: taking one swaps it. */
  const setColor = (id: string, color: string) =>
    setChosen((current) => {
      const mine = current[id]!;
      const holder = Object.entries(current).find(([other, c]) => other !== id && c.color === color)?.[0];
      return { ...current, ...(holder ? { [holder]: { ...current[holder]!, color: mine.color } } : {}), [id]: { ...mine, color } };
    });

  const submit = () => {
    const body: CoreTeamBody = { members: Object.entries(chosen).map(([accountId, c]) => ({ accountId, job: c.job, color: c.color })) };
    save.mutate(body, {
      onSuccess: () => {
        toast.push('success', 'Core team saved', 'Reading their open tickets from Jira…');
        refresh.mutate(true, { onError: (e) => toast.push('warning', 'Saved, but the sync failed', errorMessage(e)) });
        onSaved();
      },
      onError: (e) => toast.push('error', 'Could not save the core team', errorMessage(e)),
    });
  };

  return (
    <>
      {members.length > 8 && (
        <label className="relative mb-2 block">
          <span className="sr-only">Find a person</span>
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input type="search" className="input w-full pl-8" placeholder="Find a person" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
      )}
      <ul className="max-h-[50vh] divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
        {shown.length === 0 && <li className="px-3 py-3 text-sm text-slate-500">Nobody here matches “{query}”.</li>}
        {shown.map((m) => {
          const mine = chosen[m.accountId];
          return (
            <li key={m.accountId} className={clsx('flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2 text-sm', !mine && 'text-slate-500')}>
              <label
                className={clsx('flex min-w-32 flex-1 items-center gap-3', !mine && full ? 'cursor-not-allowed' : 'cursor-pointer')}
                title={!mine && full ? `The core team holds up to ${CORE_TEAM_LIMIT} people` : undefined}
              >
                <input type="checkbox" checked={Boolean(mine)} disabled={!mine && full} onChange={(e) => toggle(m, e.target.checked)} />
                <PersonBadge name={m.displayName} color={personColor(mine?.color)} />
                <span className="truncate font-medium">{m.displayName}</span>
              </label>
              {mine && (
                <span className="flex gap-1" role="radiogroup" aria-label={`Colour for ${m.displayName}`}>
                  {PERSON_COLORS.map((color) => (
                    <button
                      key={color.id}
                      type="button"
                      role="radio"
                      aria-checked={mine.color === color.id}
                      aria-label={color.label}
                      title={color.label}
                      onClick={() => setColor(m.accountId, color.id)}
                      className={clsx('h-5 w-5 rounded-full border-2 border-white', mine.color === color.id ? 'ring-2 ring-slate-900' : 'opacity-70 hover:opacity-100', colors.includes(color.id) && mine.color !== color.id && 'opacity-25')}
                      style={{ background: color.light }}
                    />
                  ))}
                </span>
              )}
              {mine ? (
                <select className="input py-1 text-xs sm:text-xs" aria-label={`Job of ${m.displayName}`} value={mine.job} onChange={(e) => setJob(m.accountId, e.target.value as Job)}>
                  {JOBS.map((job) => (
                    <option key={job.id} value={job.id}>
                      {job.label}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="py-1 text-xs text-slate-500">{m.job ? jobLabel(m.job) : ''}</span>
              )}
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-xs text-slate-500">
        {count} of {members.length} {members.length === 1 ? 'person' : 'people'} picked{full ? `, the most Workberry plans for` : ''}. The first four colours stay apart for colour-blind readers in any
        combination.
      </p>
      <div className="mt-4 flex items-center justify-end gap-2">
        <button type="button" className="btn" onClick={onClose}>
          {labels.cancel ?? 'Cancel'}
        </button>
        <button type="button" className="btn btn-primary" disabled={save.isPending || (count === 0 && !members.some((m) => m.inCore))} onClick={submit}>
          {save.isPending ? 'Saving…' : (labels.save ?? (count ? `Save ${count} ${count === 1 ? 'person' : 'people'}` : 'Save'))}
        </button>
      </div>
    </>
  );
}
