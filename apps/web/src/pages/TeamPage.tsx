import { Link, useNavigate } from '@tanstack/react-router';
import type { Member, MemberPatch } from '@workberry/api-client';
import { JOBS, jobLabel, type Job } from '@workberry/core/planning';
import { formatDateLabel, localDate } from '@workberry/core/time';
import clsx from 'clsx';
import { Download, ExternalLink, FileUp } from 'lucide-react';
import { useState } from 'react';
import {
  gridCsvUrl,
  useCalendar,
  useConfluenceSettings,
  useGrid,
  useMe,
  useMembers,
  usePublishReport,
  useReportStatus,
  useSettings,
  useSprints,
  useUpdateMember,
} from '../api';
import { CapacityGrid } from '../components/CapacityGrid';
import { HoursDialog } from '../components/plan/HoursDialog';
import { TeamDayDialog } from '../components/plan/TeamDayDialog';
import { LoadError } from '../components/LoadError';
import { errorMessage, useToast } from '../components/Toast';
import { fmtMinutes, relativeTime } from '../lib/format';
import { stateText, usePeriod } from '../lib/period';
import { teamRoute } from '../router';

type Role = Member['role'];

const ACCESS: ReadonlyArray<{ id: Role; label: string; help: string }> = [
  { id: 'developer', label: 'Member', help: 'Logs work, appears in the grid and gets reminders' },
  { id: 'lead', label: 'Workberry lead', help: 'A member who can also change the team, its calendar and its settings' },
  { id: 'viewer', label: 'Viewer', help: 'Only follows along; left out of the grid unless they logged time' },
];

export function TeamPage() {
  const { sprint: sprintParam } = teamRoute.useSearch();
  const navigate = useNavigate({ from: '/team' });
  const sprints = useSprints();
  const me = useMe();
  const members = useMembers();
  const calendar = useCalendar();
  /** The day being made a holiday or half day. */
  const [day, setDay] = useState<string | null>(null);
  /** Whose hours a day are being changed. */
  const [hoursOf, setHoursOf] = useState<string | null>(null);
  const settings = useSettings();
  const update = useUpdateMember();
  const toast = useToast();

  const sprintId = sprintParam ?? sprints.data?.current?.id ?? sprints.data?.sprints[0]?.id;
  const grid = useGrid(sprintId);
  const canEdit = me.data?.role === 'lead';
  const selected = sprints.data?.sprints.find((s) => s.id === sprintId);
  // Sprint days follow the team zone, not the browser's.
  const zone = grid.data?.grid.timeZone ?? me.data?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const confluence = useConfluenceSettings();
  const report = useReportStatus(sprintId);
  const publish = usePublishReport();
  const period = usePeriod();

  const publishReport = () => {
    if (sprintId === undefined) return;
    publish.mutate(sprintId, {
      onSuccess: (page) => toast.push('success', `${page.created ? 'Published' : 'Updated'} “${page.title}”`, `Version ${page.version} in Confluence`),
      onError: (error) => toast.push('error', 'Could not publish to Confluence', errorMessage(error)),
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">Team capacity</h1>
          <p className="text-sm text-slate-500">
            Hours logged on {period === 'sprint' ? 'sprint tickets' : 'the project’s tickets'}, per person and day. {canEdit ? 'Click a day header to make it a holiday or half day.' : ''}
          </p>
        </div>
        <label className="text-sm">
          <span className="label capitalize">{period}</span>
          <select
            className="input mt-1"
            value={sprintId ?? ''}
            onChange={(e) => void navigate({ search: { sprint: Number(e.target.value) } })}
            disabled={!sprints.data}
          >
            {sprints.data?.sprints.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} · {stateText(s.state, period)}
              </option>
            ))}
          </select>
        </label>
      </div>

      {selected && (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-slate-600">
          <span>
            <span className="font-medium text-slate-800">{selected.name}</span> · {stateText(selected.state, period)}
          </span>
          {selected.startAt && selected.endAt && (
            <span>
              {formatDateLabel(localDate(selected.startAt, zone))} – {formatDateLabel(localDate(selected.endAt, zone))}
            </span>
          )}
          {selected.goal && <span className="min-w-0 max-w-full text-slate-500 md:truncate">Goal: {selected.goal}</span>}
          <span className="flex flex-wrap items-center gap-2 md:ml-auto">
            <a href={gridCsvUrl(selected.id)} className="btn btn-sm" download title="Download this grid as CSV">
              <Download className="h-3.5 w-3.5" />
              Export CSV
            </a>
            {confluence.data?.configured ? (
              <>
                <button type="button" className="btn btn-sm" onClick={publishReport} disabled={publish.isPending || !grid.data} title={`Create or update the capacity report of ${selected.name} in ${confluence.data.spaceName ?? 'Confluence'}`}>
                  <FileUp className="h-3.5 w-3.5" />
                  {publish.isPending ? 'Publishing…' : report.data ? 'Update Confluence page' : 'Publish to Confluence'}
                </button>
                {report.data && (
                  <a href={report.data.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-indigo-700 hover:underline" title={report.data.title}>
                    v{report.data.version} · {relativeTime(report.data.publishedAt)}
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </>
            ) : (
              confluence.data && (
                <Link to="/settings" className="text-xs text-slate-500 hover:text-indigo-700 hover:underline">
                  Choose a Confluence space in Settings to publish this grid
                </Link>
              )
            )}
          </span>
        </div>
      )}

      <LoadError query={sprints} what="the sprints" />
      <LoadError query={grid} what="the grid" />
      {grid.data ? (
        <>
          <CapacityGrid
            data={grid.data}
            canEdit={Boolean(canEdit)}
            onDay={setDay}
          />
          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500">
            <Legend swatch="bg-emerald-50 border-emerald-200" label="Target met" />
            <Legend swatch="bg-amber-50 border-amber-200" label="Partly logged" />
            <Legend swatch="bg-rose-50 border-rose-200" label="Nothing logged on a work day" />
            <Legend swatch="bg-sky-50 border-sky-200" label="On leave" />
            <Legend swatch="bg-slate-100 border-slate-200" label="Weekend or holiday" />
            <span className="ml-auto">
              Day target {fmtMinutes(grid.data.grid.days.find((d) => d.kind === 'full')?.capacityMinutes ?? 0)} · zone {grid.data.grid.timeZone}
            </span>
          </div>
        </>
      ) : sprints.data && sprintId === undefined ? (
        <div className="card p-8 text-center text-sm text-slate-500">There is no sprint to show yet. Sync with Jira, or check the board in Settings.</div>
      ) : (
        !grid.isError && !(sprints.isError && sprintId === undefined) && <div className="card h-64 animate-pulse" />
      )}

      <section>
        <h2 className="text-sm font-semibold">Members</h2>
        <p className="mt-0.5 mb-2 text-sm text-slate-500">
          The job says what someone does. Access says who may change Workberry, and is separate from it.
        </p>
        <LoadError query={members} what="the members" className="mb-2" />
        {members.isPending && <div className="card h-32 animate-pulse" />}
        <div className={clsx('card divide-y divide-slate-100', !members.data && 'hidden')}>
          <div className={clsx(MEMBER_ROW, 'hidden bg-slate-50 py-2 text-xs font-medium text-slate-500 sm:grid')} aria-hidden>
            <span>Person</span>
            <span>Job</span>
            <span>Hours a day</span>
            <span>Access</span>
          </div>
          {members.data?.map((m) => (
            <MemberRow
              key={m.accountId}
              member={m}
              teamMinutes={settings.data?.dailyTargetMinutes}
              canEdit={canEdit}
              busy={update.isPending}
              onHours={() => setHoursOf(m.accountId)}
              onChange={(patch) => update.mutate({ accountId: m.accountId, patch }, { onError: (error) => toast.push('error', `Could not change ${m.displayName}`, errorMessage(error)) })}
            />
          ))}
          {members.data?.length === 0 && <p className="px-4 py-3 text-sm text-slate-500">No members yet. Run a sync first.</p>}
        </div>
      </section>
      {hoursOf && <HoursDialog accountId={hoursOf} onClose={() => setHoursOf(null)} />}
      {day && calendar.data && <TeamDayDialog date={day} day={calendar.data.find((d) => d.date === day)} onClose={() => setDay(null)} />}
    </div>
  );
}

const MEMBER_ROW = 'grid gap-x-4 gap-y-2 px-4 sm:grid-cols-[minmax(0,1fr)_10rem_7rem_9rem] sm:items-center';

function MemberRow({
  member: m,
  teamMinutes,
  canEdit,
  busy,
  onHours,
  onChange,
}: {
  member: Member;
  teamMinutes: number | undefined;
  canEdit: boolean;
  busy: boolean;
  onHours: () => void;
  onChange: (patch: MemberPatch) => void;
}) {
  const minutes = m.dailyTargetMinutes ?? teamMinutes;
  const hoursText = minutes === undefined ? '…' : fmtMinutes(minutes);
  const access = ACCESS.find((a) => a.id === m.role)!;
  return (
    <div className={clsx(MEMBER_ROW, 'grid-cols-6 py-2 text-sm')}>
      <span className="col-span-4 flex min-w-0 items-center gap-3 sm:col-span-1">
        {m.avatarUrl ? (
          <img src={m.avatarUrl} alt="" className="h-7 w-7 rounded-full" />
        ) : (
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-semibold text-slate-600">{m.displayName.slice(0, 1)}</span>
        )}
        <span className="min-w-0 sm:flex sm:items-center sm:gap-3">
          <span className="block truncate font-medium text-slate-800">{m.displayName}</span>
          <span className="flex shrink-0 items-center gap-2 text-xs text-slate-500">
            {m.me && <span>you</span>}
            {m.inCore && <span className="sm:rounded-full sm:bg-slate-100 sm:px-2 sm:py-0.5 sm:font-medium sm:text-slate-600">Core team</span>}
          </span>
        </span>
      </span>
      {canEdit ? (
        <select className="input order-1 col-span-3 w-full min-w-0 py-1 text-xs sm:order-none sm:col-span-1" aria-label={`Job of ${m.displayName}`} value={m.job ?? ''} disabled={busy} onChange={(e) => onChange({ job: (e.target.value || null) as Job | null })}>
          {/* The planning screens list the core team by job, so there it cannot be left open. */}
          {(!m.inCore || !m.job) && <option value="">Not set</option>}
          {JOBS.map((job) => (
            <option key={job.id} value={job.id}>
              {job.label}
            </option>
          ))}
        </select>
      ) : (
        <span className={clsx('order-1 col-span-3 text-xs sm:order-none sm:col-span-1', m.job ? 'text-slate-700' : 'text-slate-400')}>{m.job ? jobLabel(m.job) : 'Not set'}</span>
      )}
      {canEdit ? (
        <button type="button" className="btn btn-sm col-span-2 self-center justify-self-end sm:col-span-1 sm:justify-self-start" onClick={onHours} aria-label={`${m.displayName} has ${hoursText} a day. Change it`}>
          {hoursText}
          <span className="font-normal sm:hidden">a day</span>
          {m.dailyTargetMinutes === null && <span className="hidden font-normal text-slate-500 sm:inline">default</span>}
        </button>
      ) : (
        <span className="col-span-2 self-center justify-self-end text-xs text-slate-700 sm:col-span-1 sm:justify-self-start">
          {hoursText}
          <span className="sm:hidden"> a day</span>
        </span>
      )}
      {canEdit ? (
        <select className="input order-1 col-span-3 w-full min-w-0 py-1 text-xs sm:order-none sm:col-span-1" aria-label={`Access of ${m.displayName}`} value={m.role} disabled={busy} title={access.help} onChange={(e) => onChange({ role: e.target.value as Role })}>
          {ACCESS.map((a) => (
            <option key={a.id} value={a.id} title={a.help}>
              {a.label}
            </option>
          ))}
        </select>
      ) : (
        <span className="order-1 col-span-3 text-xs text-slate-700 sm:order-none sm:col-span-1" title={access.help}>
          {access.label}
        </span>
      )}
    </div>
  );
}

function Legend({ swatch, label }: { swatch: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={clsx('inline-block h-3 w-3 rounded-sm border', swatch)} />
      {label}
    </span>
  );
}
