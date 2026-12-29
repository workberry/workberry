/** Bugs by person (incl. past assignees) and per-ticket time in a sprint by author. */
import { useNavigate } from '@tanstack/react-router';
import type { BugRow, TicketTimeRow } from '@workberry/api-client';
import { formatDateLabel } from '@workberry/core/time';
import clsx from 'clsx';
import { ExternalLink } from 'lucide-react';
import { useBugsReport, useMe, useSprints, useTicketTime } from '../api';
import { LoadError } from '../components/LoadError';
import { fmtMinutes, relativeTime } from '../lib/format';
import { stateText, usePeriod } from '../lib/period';
import { reportsRoute } from '../router';

const STATUS_TONE: Record<string, string> = {
  indeterminate: 'bg-sky-100 text-sky-800',
  new: 'bg-slate-100 text-slate-700',
  done: 'bg-emerald-100 text-emerald-800',
};

export function ReportsPage() {
  const { tab, person, sprint } = reportsRoute.useSearch();
  const navigate = useNavigate({ from: '/reports' });
  const set = (patch: Partial<{ tab: 'bugs' | 'time'; person: string | undefined; sprint: number | undefined }>) =>
    void navigate({ search: (prev) => ({ ...prev, ...patch }) });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">Reports</h1>
          <p className="text-sm text-slate-500">Cross-ticket questions answered from the synced cache; no Jira round trips.</p>
        </div>
        <div className="flex rounded-md border border-slate-200 bg-white p-0.5 text-sm shadow-sm">
          {(
            [
              ['bugs', 'Bugs by person'],
              ['time', 'Time per ticket'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => set({ tab: id })}
              className={clsx('rounded px-3 py-1', tab === id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100')}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {tab === 'bugs' ? <BugsReport person={person} onPerson={(p) => set({ person: p })} /> : <TimeReport sprint={sprint} onSprint={(s) => set({ sprint: s })} />}
    </div>
  );
}

/** `?person=all`; Atlassian account ids are long hex strings, so it cannot clash with one. */
const EVERYONE = 'all';

function BugsReport({ person, onPerson }: { person: string | undefined; onPerson: (accountId: string | undefined) => void }) {
  const me = useMe();
  // Without a choice the report is about oneself, so "everyone" needs a value of its own.
  const everyone = person === EVERYONE;
  const accountId = everyone ? undefined : (person ?? me.data?.accountId);
  const report = useBugsReport(accountId);
  const count = report.data?.bugs.length ?? 0;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <label className="text-sm">
          <span className="label">Person</span>
          <select className="input mt-1 w-full sm:w-64" value={everyone ? EVERYONE : (accountId ?? '')} onChange={(e) => onPerson(e.target.value)} disabled={!report.data}>
            <option value={EVERYONE}>Everyone</option>
            {report.data?.people.map((p) => (
              <option key={p.accountId} value={p.accountId}>
                {p.displayName}
                {p.accountId === me.data?.accountId ? ' (you)' : ''}
              </option>
            ))}
          </select>
        </label>
        <span className="mt-5 text-xs text-slate-500">
          {report.data ? `${count} bug${count === 1 ? '' : 's'} ${everyone ? 'in the synced tickets' : accountId === me.data?.accountId ? 'you have or had' : 'this person has or had'}` : ''}
        </span>
      </div>
      <LoadError query={report} what="the bugs" />
      {report.isPending && <div className="card h-64 animate-pulse" />}
      {report.data && (
        <div className={clsx('card overflow-x-auto', report.isPlaceholderData && 'opacity-60')}>
          <table className="w-full min-w-5xl table-fixed text-sm lg:min-w-full">
            <thead className="bg-slate-50 text-left text-xs font-medium tracking-wide text-slate-500 uppercase">
              <tr>
                <th className="w-44 px-4 py-2">Key</th>
                <th className="px-2 py-2">Summary</th>
                <th className="w-32 px-2 py-2">Status</th>
                <th className="w-40 px-2 py-2">Assignee now</th>
                <th className="w-72 px-2 py-2">Held by</th>
                <th className="w-28 px-4 py-2 text-right">Updated</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {report.data.bugs.map((bug) => (
                <BugLine key={bug.key} bug={bug} highlight={accountId} />
              ))}
              {report.data.bugs.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                    {everyone ? 'No bugs in the synced range.' : 'No bugs for this person in the synced range.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-slate-400">Assignee history comes from Jira's changelog for bugs updated in the last year; a full sync refreshes it.</p>
    </div>
  );
}

/** One chip per person, in order of first stint, with how many times they held the bug. */
function holders(bug: BugRow) {
  const out = new Map<string, { displayName: string; stints: number; current: boolean; first: string; last: string | null }>();
  for (const h of bug.heldBy) {
    const entry = out.get(h.accountId);
    if (entry) {
      entry.stints += 1;
      entry.current ||= h.toAt === null;
      entry.last = h.toAt;
    } else {
      out.set(h.accountId, { displayName: h.displayName, stints: 1, current: h.toAt === null, first: h.fromAt, last: h.toAt });
    }
  }
  return [...out.entries()].map(([accountId, h]) => ({ accountId, ...h }));
}

function BugLine({ bug, highlight }: { bug: BugRow; highlight: string | undefined }) {
  return (
    <tr>
      <td className="px-4 py-2 align-top whitespace-nowrap">
        <a href={bug.jiraUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-slate-700 hover:text-indigo-700 hover:underline">
          {bug.key}
          <ExternalLink className="h-3 w-3 text-slate-400" />
        </a>
      </td>
      <td className="truncate px-2 py-2 align-top text-slate-800" title={bug.summary}>
        {bug.summary}
      </td>
      <td className="px-2 py-2 align-top">
        <span className={clsx('badge', STATUS_TONE[bug.statusCategory ?? ''] ?? 'bg-slate-100 text-slate-700')}>{bug.status ?? '—'}</span>
      </td>
      <td className="truncate px-2 py-2 align-top text-slate-600">{bug.currentAssigneeDisplayName ?? <span className="text-slate-400">Unassigned</span>}</td>
      <td className="px-2 py-2 align-top">
        <div className="flex flex-wrap gap-1">
          {holders(bug).map((h) => (
            <span
              key={h.accountId}
              className={clsx('badge', h.accountId === highlight ? 'bg-indigo-100 text-indigo-800' : 'bg-slate-100 text-slate-600', h.current && 'ring-1 ring-slate-300')}
              title={`First ${h.first ? formatDateLabel(h.first.slice(0, 10)) : '?'}${h.current ? ', holds it now' : h.last ? `, last until ${formatDateLabel(h.last.slice(0, 10))}` : ''}${h.stints > 1 ? ` · ${h.stints} stints` : ''}`}
            >
              {h.displayName}
              {h.stints > 1 && <span className="ml-1 text-[10px] opacity-70">×{h.stints}</span>}
            </span>
          ))}
        </div>
      </td>
      <td className="px-4 py-2 text-right align-top text-slate-500 tabular-nums">{relativeTime(bug.jiraUpdatedAt)}</td>
    </tr>
  );
}

function TimeReport({ sprint, onSprint }: { sprint: number | undefined; onSprint: (id: number) => void }) {
  const sprints = useSprints();
  const sprintId = sprint ?? sprints.data?.current?.id ?? sprints.data?.sprints[0]?.id;
  const report = useTicketTime(sprintId);
  const period = usePeriod();

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm">
          <span className="label capitalize">{period}</span>
          <select className="input mt-1 max-w-full" value={sprintId ?? ''} onChange={(e) => onSprint(Number(e.target.value))} disabled={!sprints.data}>
            {sprints.data?.sprints.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} · {stateText(s.state, period)}
              </option>
            ))}
          </select>
        </label>
        {report.data && (
          <span className="pb-1.5 text-xs text-slate-500">
            {formatDateLabel(report.data.window.firstDay)} – {formatDateLabel(report.data.window.lastDay)} · {report.data.tickets.length} tickets ·{' '}
            <span className="font-medium text-slate-700">{fmtMinutes(report.data.totals.inWindowMinutes)}</span> in window
            {report.data.totals.outsideWindowMinutes > 0 && <> · {fmtMinutes(report.data.totals.outsideWindowMinutes)} outside</>}
          </span>
        )}
      </div>
      <LoadError query={sprints} what="the sprints" />
      <LoadError query={report} what="the tickets" />
      {sprints.data && sprintId === undefined && <div className="card p-8 text-center text-sm text-slate-500">There is no sprint to report on yet. Sync with Jira, or check the board in Settings.</div>}
      {(sprintId === undefined ? sprints.isPending : report.isPending) && <div className="card h-64 animate-pulse" />}
      {report.data && (
        <div className={clsx('card overflow-x-auto', report.isPlaceholderData && 'opacity-60')}>
          <table className="w-full min-w-5xl table-fixed text-sm lg:min-w-full">
            <thead className="bg-slate-50 text-left text-xs font-medium tracking-wide text-slate-500 uppercase">
              <tr>
                <th className="w-44 px-4 py-2">Key</th>
                <th className="px-2 py-2">Summary</th>
                <th className="w-32 px-2 py-2">Status</th>
                <th className="w-24 px-2 py-2 text-right">In {period}</th>
                <th className="w-80 px-2 py-2">By author</th>
                <th className="w-24 px-4 py-2 text-right">Outside</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {report.data.tickets.map((t) => (
                <TimeLine key={t.key} row={t} />
              ))}
              {report.data.tickets.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                    This {period} has no tickets.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function TimeLine({ row }: { row: TicketTimeRow }) {
  return (
    <tr className={row.inWindowMinutes === 0 && row.outsideWindowMinutes === 0 ? 'text-slate-400' : ''}>
      <td className="px-4 py-2 align-top whitespace-nowrap">
        <a href={row.jiraUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-slate-700 hover:text-indigo-700 hover:underline">
          {row.key}
          <ExternalLink className="h-3 w-3 text-slate-400" />
        </a>
      </td>
      <td className="truncate px-2 py-2 align-top text-slate-800" title={row.summary}>
        {row.summary}
      </td>
      <td className="px-2 py-2 align-top">
        <span className={clsx('badge', STATUS_TONE[row.statusCategory ?? ''] ?? 'bg-slate-100 text-slate-700')}>{row.status ?? '—'}</span>
      </td>
      <td className="px-2 py-2 text-right align-top font-medium tabular-nums">{row.inWindowMinutes ? fmtMinutes(row.inWindowMinutes) : '—'}</td>
      <td className="px-2 py-2 align-top">
        <div className="flex flex-wrap gap-1">
          {row.byAuthor.map((a) => (
            <span key={a.accountId} className="badge bg-slate-100 text-slate-700">
              {a.displayName} <span className="ml-1 text-slate-500 tabular-nums">{fmtMinutes(a.minutes)}</span>
            </span>
          ))}
        </div>
      </td>
      <td className="px-4 py-2 text-right align-top text-slate-500 tabular-nums">{row.outsideWindowMinutes ? fmtMinutes(row.outsideWindowMinutes) : ''}</td>
    </tr>
  );
}
