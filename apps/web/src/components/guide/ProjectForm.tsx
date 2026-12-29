/** Pick a Jira project, name the team and say how it works; Workberry creates it and reads its tickets. */
import { ownTimeZone, WEEKEND_DAYS } from '@workberry/core/time';
import clsx from 'clsx';
import { useState, type FormEvent } from 'react';
import { useCreateTeam, useProjects } from '../../api';
import { useDebounced } from '../../lib/hooks';
import { Field } from '../settings/Field';
import { BoardField, PointHoursField, StartStatusField, TimeZoneField, WorkingDaysField, pointMinutes } from '../settings/TeamFields';
import { errorMessage } from '../Toast';

interface PickedProject {
  key: string;
  name: string;
  avatarUrl: string | null;
}

export function ProjectForm({ onCreated }: { onCreated: () => void }) {
  const create = useCreateTeam();
  const [query, setQuery] = useState('');
  const debounced = useDebounced(query, 250);
  const projects = useProjects(debounced);
  const [picked, setPicked] = useState<PickedProject | null>(null);
  /** The list is open again to pick another project. */
  const [changing, setChanging] = useState(false);
  const [boardId, setBoardId] = useState<number | null>(null);
  const [name, setName] = useState('');
  /** Until someone types a name of their own, it follows the project. */
  const [named, setNamed] = useState(false);
  const [timeZone, setTimeZone] = useState(ownTimeZone);
  const [targetHours, setTargetHours] = useState('6');
  const [weekendDays, setWeekendDays] = useState([...WEEKEND_DAYS]);
  const [pointHours, setPointHours] = useState('1');
  const [startStatus, setStartStatus] = useState<string | null>(null);

  const projectKey = picked?.key ?? null;
  const pickProject = (project: PickedProject) => {
    setPicked({ key: project.key, name: project.name, avatarUrl: project.avatarUrl });
    setChanging(false);
    setBoardId(null);
    setStartStatus(null);
    if (!named) setName(project.name);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!projectKey) return;
    create.mutate(
      {
        name: name.trim(),
        projectKey,
        timeZone: timeZone.trim(),
        dailyTargetMinutes: Math.round(Number(targetHours) * 60),
        weekendDays,
        minutesPerPoint: pointMinutes(pointHours),
        ...(boardId !== null ? { boardId } : {}),
        ...(startStatus !== null ? { startStatus } : {}),
      },
      { onSuccess: onCreated },
    );
  };

  return (
    <form onSubmit={submit} className="space-y-5">
      <div>
        {picked && !changing ? (
          <Field label="Jira project">
            <div className="flex items-center gap-3 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
              {picked.avatarUrl ? <img src={picked.avatarUrl} alt="" className="h-5 w-5 rounded" /> : <span className="h-5 w-5 rounded bg-slate-200" />}
              <span className="font-medium">{picked.key}</span>
              <span className="min-w-0 flex-1 truncate text-slate-600">{picked.name}</span>
              <button type="button" className="btn btn-sm shrink-0" onClick={() => setChanging(true)}>
                Change
              </button>
            </div>
          </Field>
        ) : (
          <>
            <Field label="Jira project">
              <input
                className="input w-full"
                placeholder="Search projects…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return;
                  // Enter never sends the form from here; it picks the one project left in the list.
                  e.preventDefault();
                  if (projects.data?.length === 1) pickProject(projects.data[0]!);
                }}
                autoFocus
              />
            </Field>
            <div className="mt-2 max-h-56 overflow-auto rounded-md border border-slate-200" role="group" aria-label="Projects">
              {projects.isPending && <p className="px-3 py-2 text-sm text-slate-500">Loading projects…</p>}
              {projects.error && <p className="px-3 py-2 text-sm text-rose-700">{errorMessage(projects.error)}</p>}
              {projects.data?.length === 0 && <p className="px-3 py-2 text-sm text-slate-500">No projects match.</p>}
              {projects.data?.length === 100 && <p className="px-3 py-2 text-xs text-slate-500">Showing the first 100; type to narrow the list.</p>}
              {projects.data?.map((project) => (
                <button
                  type="button"
                  key={project.id}
                  aria-pressed={project.key === projectKey}
                  onClick={() => pickProject(project)}
                  className={clsx('flex w-full items-center gap-3 px-3 py-2 text-left text-sm', project.key === projectKey ? 'bg-indigo-50 text-indigo-900' : 'hover:bg-slate-50')}
                >
                  {project.avatarUrl ? <img src={project.avatarUrl} alt="" className="h-5 w-5 rounded" /> : <span className="h-5 w-5 rounded bg-slate-200" />}
                  <span className="font-medium">{project.key}</span>
                  <span className="text-slate-600">{project.name}</span>
                </button>
              ))}
            </div>
            {picked && (
              <button type="button" className="btn btn-sm mt-2" onClick={() => setChanging(false)}>
                Keep {picked.key}
              </button>
            )}
          </>
        )}
      </div>

      {projectKey && <BoardField projectKey={projectKey} value={boardId} onChange={setBoardId} />}

      <Field label="Team name">
        <input
          className="input w-full"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setNamed(e.target.value.trim() !== '');
          }}
          required
          minLength={2}
          maxLength={60}
        />
      </Field>

      <div className="grid grid-cols-2 gap-4">
        <TimeZoneField value={timeZone} onChange={setTimeZone} />
        <Field label="Hours to log a day">
          <input type="number" min={1} max={24} step={0.5} className="input w-full" value={targetHours} onChange={(e) => setTargetHours(e.target.value)} required />
        </Field>
      </div>

      <WorkingDaysField weekendDays={weekendDays} onChange={setWeekendDays} />

      <div className="grid grid-cols-2 gap-4">
        <PointHoursField value={pointHours} onChange={setPointHours} />
        {projectKey && <StartStatusField projectKey={projectKey} value={startStatus} onChange={setStartStatus} />}
      </div>

      {create.error && (
        <div role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
          {errorMessage(create.error)}
        </div>
      )}

      <div className="flex justify-end">
        <button type="submit" className="btn btn-primary" disabled={!projectKey || create.isPending}>
          {create.isPending ? 'Creating…' : 'Create the team'}
        </button>
      </div>
    </form>
  );
}
