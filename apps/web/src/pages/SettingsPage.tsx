import { Link } from '@tanstack/react-router';
import clsx from 'clsx';
import { useEffect, useState, type FormEvent } from 'react';
import { useMe, useRefreshSync, useSettings, useSyncStatus, useUpdateSettings } from '../api';
import { ComputerCard } from '../components/settings/ComputerCard';
import { ConfluenceCard } from '../components/settings/ConfluenceCard';
import { ConnectionCard } from '../components/settings/ConnectionCard';
import { Field, LeadsOnly } from '../components/settings/Field';
import { MeetingsCard } from '../components/settings/MeetingsCard';
import { ReminderCard } from '../components/settings/ReminderCard';
import { TimeClockCard } from '../components/settings/TimeClockCard';
import { BoardField, PointHoursField, StartStatusField, TimeZoneField, WorkingDaysField, pointMinutes } from '../components/settings/TeamFields';
import { WebhookCard } from '../components/settings/WebhookCard';
import { LoadError } from '../components/LoadError';
import { errorMessage, useToast } from '../components/Toast';
import { desktop } from '../lib/desktop';
import { relativeTime } from '../lib/format';
import { useTick } from '../lib/hooks';

interface FormState {
  teamName: string;
  timeZone: string;
  dailyTargetHours: string;
  useTeamTarget: boolean;
  myTargetHours: string;
  boardId: number | null;
  weekendDays: number[];
  pointHours: string;
  startStatus: string;
  timeClockUrl: string;
}

export function SettingsPage() {
  const settings = useSettings();
  const me = useMe();
  const lead = me.data?.role === 'lead';
  const update = useUpdateSettings();
  const sync = useSyncStatus();
  const refresh = useRefreshSync();
  const toast = useToast();
  useTick();
  const [form, setForm] = useState<FormState | null>(null);

  useEffect(() => {
    if (settings.data && !form) {
      setForm({
        teamName: settings.data.teamName,
        timeZone: settings.data.timeZone,
        dailyTargetHours: (settings.data.dailyTargetMinutes / 60).toString(),
        useTeamTarget: settings.data.myDailyTargetMinutes === null,
        myTargetHours: ((settings.data.myDailyTargetMinutes ?? settings.data.dailyTargetMinutes) / 60).toString(),
        boardId: settings.data.boardId,
        weekendDays: settings.data.weekendDays,
        pointHours: (settings.data.minutesPerPoint / 60).toString(),
        startStatus: settings.data.startStatus,
        timeClockUrl: settings.data.timeClockUrl ?? '',
      });
    }
  }, [settings.data, form]);

  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!form) return;
    const dailyTargetMinutes = Math.round(Number(form.dailyTargetHours) * 60);
    const myDailyTargetMinutes = form.useTeamTarget ? null : Math.round(Number(form.myTargetHours) * 60);
    if (lead && (!Number.isFinite(dailyTargetMinutes) || dailyTargetMinutes < 60)) {
      toast.push('error', 'Daily target must be at least 1 hour');
      return;
    }
    update.mutate(
      {
        // The server refuses team fields from anyone but a lead, changed or not.
        ...(lead
          ? {
              teamName: form.teamName.trim(),
              timeZone: form.timeZone.trim(),
              dailyTargetMinutes,
              boardId: form.boardId,
              weekendDays: form.weekendDays,
              minutesPerPoint: pointMinutes(form.pointHours),
              startStatus: form.startStatus,
              timeClockUrl: form.timeClockUrl.trim() || null,
            }
          : {}),
        myDailyTargetMinutes,
      },
      {
        onSuccess: () => {
          toast.push('success', 'Settings saved');
          setForm(null);
        },
        onError: (error) => toast.push('error', 'Could not save settings', errorMessage(error)),
      },
    );
  };

  const runSync = (full: boolean) =>
    refresh.mutate(full, {
      onSuccess: (r) => toast.push('success', `${full ? 'Full' : 'Incremental'} sync done`, `${r.issues} issues, ${r.worklogs} worklogs, ${r.requests} Jira requests in ${Math.round(r.ms / 1000)}s`),
      onError: (error) => toast.push('error', 'Sync failed', errorMessage(error)),
    });

  return (
    <div className="grid gap-6 *:min-w-0 lg:grid-cols-2">
      <section className="card p-5">
        <h1 className="text-lg font-semibold">Team settings</h1>
        <p className="mt-1 text-sm text-slate-500">
          {settings.data && (
            <>
              Connected to <span className="font-medium text-slate-700">{settings.data.siteUrl}</span>
              {settings.data.projectKey && <> · project {settings.data.projectKey}</>}
            </>
          )}
        </p>
        {form ? (
          <form onSubmit={save} className="mt-4 space-y-4">
            {me.data && !lead && <LeadsOnly>The team’s settings are changed by its leads. Your own daily target is yours to set.</LeadsOnly>}
            <fieldset disabled={!lead} className="space-y-4 disabled:opacity-70">
              <Field label="Team name">
                <input className="input w-full" value={form.teamName} onChange={(e) => setForm({ ...form, teamName: e.target.value })} required maxLength={80} />
              </Field>
              <TimeZoneField value={form.timeZone} onChange={(timeZone) => setForm({ ...form, timeZone })} hint="Days begin and end by it, like Europe/Berlin" />
              <div className="grid grid-cols-2 gap-4">
                <Field label="Team daily target (hours)">
                  <input type="number" min={1} max={24} step={0.5} className="input w-full" value={form.dailyTargetHours} onChange={(e) => setForm({ ...form, dailyTargetHours: e.target.value })} required />
                </Field>
                <PointHoursField value={form.pointHours} onChange={(pointHours) => setForm({ ...form, pointHours })} />
              </div>
              <WorkingDaysField weekendDays={form.weekendDays} onChange={(weekendDays) => setForm({ ...form, weekendDays })} />
              <BoardField projectKey={settings.data?.projectKey ?? null} value={form.boardId} onChange={(boardId) => setForm({ ...form, boardId })} />
              <StartStatusField projectKey={settings.data?.projectKey ?? null} value={form.startStatus} onChange={(startStatus) => setForm({ ...form, startStatus })} />
              <Field label="Time clock page" hint="Check in and Check out open it. Blank if you do not have one">
                <input type="url" className="input w-full" placeholder="https://…" value={form.timeClockUrl} onChange={(e) => setForm({ ...form, timeClockUrl: e.target.value })} maxLength={500} />
              </Field>
            </fieldset>
            <fieldset className="rounded-md border border-slate-200 p-3">
              <legend className="px-1 text-xs font-medium text-slate-500">My daily target</legend>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={form.useTeamTarget} onChange={(e) => setForm({ ...form, useTeamTarget: e.target.checked })} />
                Use the team target
              </label>
              {!form.useTeamTarget && (
                <input
                  type="number"
                  min={0}
                  max={24}
                  step={0.5}
                  aria-label="My hours a day"
                  className="input mt-2 w-32"
                  value={form.myTargetHours}
                  onChange={(e) => setForm({ ...form, myTargetHours: e.target.value })}
                  required
                />
              )}
              {!form.useTeamTarget && <span className="mt-1 block text-[11px] text-slate-500">0 means you add no capacity, and are not reminded to log time.</span>}
            </fieldset>
            <div className="flex items-center gap-2">
              <button type="submit" className="btn btn-primary" disabled={update.isPending}>
                {update.isPending ? 'Saving…' : lead ? 'Save settings' : 'Save my target'}
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => setForm(null)} disabled={update.isPending}>
                Reset
              </button>
            </div>
          </form>
        ) : settings.isError ? (
          <LoadError query={settings} what="the settings" className="mt-4" />
        ) : (
          <div className="mt-4 h-64 animate-pulse rounded bg-slate-100" />
        )}
      </section>

      <section className="card p-5">
        <h2 className="text-lg font-semibold">Jira sync</h2>
        <p className="mt-1 text-sm text-slate-500">
          Incremental sync runs every few minutes; a full sync re-reads every ticket {settings.data?.usesSprints === false ? 'in progress or changed in the last 45 days' : 'in the active and last closed sprints'}.
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button type="button" className="btn" onClick={() => runSync(false)} disabled={refresh.isPending || sync.data?.running}>
            Sync now
          </button>
          <button type="button" className="btn" onClick={() => runSync(true)} disabled={refresh.isPending || sync.data?.running}>
            Full sync
          </button>
          <span className="text-sm text-slate-500">
            {sync.data?.running || refresh.isPending ? 'Running…' : `Last successful sync ${relativeTime(sync.data?.lastOkAt)}`}
          </span>
        </div>
        <LoadError query={sync} what="the sync history" className="mt-4" />
        <div className={clsx('mt-4 overflow-x-auto', !sync.data && 'hidden')}>
          <table className="w-full text-xs whitespace-nowrap">
            <thead className="text-left text-slate-500">
              <tr>
                <th className="py-1 pr-2 font-medium">Started</th>
                <th className="py-1 pr-2 font-medium">Kind</th>
                <th className="py-1 pr-2 font-medium">Status</th>
                <th className="py-1 pr-2 text-right font-medium">Issues</th>
                <th className="py-1 pr-2 text-right font-medium">Worklogs</th>
                <th className="py-1 pr-2 text-right font-medium">Requests</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sync.data?.runs.map((run) => (
                <tr key={run.id} title={run.error ?? ''}>
                  <td className="py-1 pr-2 text-slate-600 tabular-nums">{new Date(run.startedAt).toLocaleString()}</td>
                  <td className="py-1 pr-2">{run.kind}</td>
                  <td className={clsx('py-1 pr-2 font-medium', run.status === 'ok' ? 'text-emerald-700' : run.status === 'failed' ? 'text-rose-700' : 'text-slate-500')}>
                    {run.status}
                    {run.error && <span className="ml-1 font-normal text-rose-600">· {run.error.slice(0, 60)}</span>}
                  </td>
                  <td className="py-1 pr-2 text-right tabular-nums">{run.issues ?? '—'}</td>
                  <td className="py-1 pr-2 text-right tabular-nums">{run.worklogs ?? '—'}</td>
                  <td className="py-1 pr-2 text-right tabular-nums">{run.requests ?? '—'}</td>
                </tr>
              ))}
              {sync.data?.runs.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-3 text-slate-500">
                    No sync has run yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <ComputerCard />
      <ConnectionCard />
      <ReminderCard />
      <MeetingsCard />
      <TimeClockCard lead={lead} />
      <ConfluenceCard />
      {/* Jira cannot reach a program on someone's own computer. */}
      {!desktop && <WebhookCard />}
      <section className="card p-5">
        <h2 className="text-lg font-semibold">Setup guide</h2>
        <p className="mt-1 text-sm text-slate-500">Go through the steps again{lead && ', or see what else the env file can turn on'}.</p>
        <Link to="/welcome" search={{ step: lead ? 'extras' : 'day' }} className="btn mt-4">
          Open the guide
        </Link>
      </section>
    </div>
  );
}
