import type { CalendarFeed, CalendarPreview, Plan } from '@workberry/api-client';
import { personColor } from '@workberry/core/planning';
import { formatDateLabel } from '@workberry/core/time';
import clsx from 'clsx';
import { CalendarDays, CircleCheck, RefreshCw, TriangleAlert } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
import { useCalendarFeeds, useConnectCalendar, useDisconnectCalendar, usePreviewCalendar, useSyncCalendars } from '../../api';
import { relativeTime } from '../../lib/format';
import { useTick } from '../../lib/hooks';
import { plural } from '../../lib/planView';
import { Modal } from '../Modal';
import { errorMessage, useToast } from '../Toast';
import { PersonBadge } from './PersonBadge';

/**
 * Whose calendars Workberry reads leave from, and whether that still works. Leave is marked by hand for
 * now, so the card stays out of the way until a calendar is connected through the API.
 */
export function AutomaticLeaveCard({ plan, canEdit, onConnect }: { plan: Plan; canEdit: boolean; onConnect: (accountId: string | null) => void }) {
  const feeds = useCalendarFeeds();
  const sync = useSyncCalendars();
  const toast = useToast();
  const now = useTick();
  const byOwner = new Map(feeds.data?.feeds.map((feed) => [feed.accountId, feed]));
  // A developer sees their own calendar and the team's; a lead helps everyone.
  const people = plan.people.filter((p) => canEdit || p.me);

  const check = () =>
    sync.mutate(undefined, {
      onSuccess: ({ feeds: checked }) => {
        const failed = checked.filter((feed) => feed.error).length;
        if (failed) toast.push('error', `${plural(failed, 'calendar')} could not be read`, 'The leave it gave last time is kept');
        else toast.push('success', 'Calendars checked', 'Time off is up to date');
      },
      onError: (e) => toast.push('error', 'Could not check the calendars', errorMessage(e)),
    });

  if (byOwner.size === 0) return null;
  return (
    <section className="card min-w-0 p-4" aria-label="Automatic leave">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-semibold text-slate-900">Automatic leave</h2>
        <button type="button" className="btn btn-sm ml-auto" disabled={sync.isPending} onClick={check}>
          <RefreshCw className={clsx('h-3.5 w-3.5', sync.isPending && 'animate-spin')} />
          {sync.isPending ? 'Checking…' : 'Check now'}
        </button>
      </div>
      <p className="mt-0.5 text-xs text-slate-500">Connected calendars are read every half hour. Leave shows up here by itself, and goes away if it is cancelled.</p>
      {feeds.data && !feeds.data.available && <p className="mt-3 rounded-md bg-amber-50 p-3 text-sm text-amber-900">Calendar links are stored encrypted. Set APP_SECRET on the Workberry server to turn this on.</p>}
      {feeds.data?.available && (
        <ul className="mt-2 divide-y divide-slate-100">
          {people.map((person) => (
            <FeedRow
              key={person.accountId}
              icon={<PersonBadge name={person.displayName} color={personColor(person.color)} />}
              name={person.displayName}
              feed={byOwner.get(person.accountId)}
              now={now}
              onConnect={() => onConnect(person.accountId)}
            />
          ))}
          <FeedRow
            icon={
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-900">
                <CalendarDays className="h-4 w-4" />
              </span>
            }
            name="Team holidays"
            feed={byOwner.get(null)}
            now={now}
            onConnect={canEdit ? () => onConnect(null) : undefined}
          />
        </ul>
      )}
    </section>
  );
}

function FeedRow({ icon, name, feed, now, onConnect }: { icon: ReactNode; name: string; feed: CalendarFeed | undefined; now: number; onConnect: (() => void) | undefined }) {
  return (
    <li className="flex items-center gap-3 py-2">
      {icon}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-slate-900">{name}</span>
        {!feed ? (
          <span className="block text-xs text-slate-500">Not connected</span>
        ) : feed.error ? (
          <span className="flex items-start gap-1 text-xs text-rose-700">
            <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              {feed.error} Last worked {relativeTime(feed.okAt, now)}.
            </span>
          </span>
        ) : (
          <span className="flex items-start gap-1 text-xs text-slate-600">
            <CircleCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700" />
            <span>
              {feed.daysAhead === 0 ? 'No days off ahead' : `${plural(feed.daysAhead, 'day')} off ahead`} · checked {relativeTime(feed.checkedAt, now)}
            </span>
          </span>
        )}
      </span>
      {onConnect && (
        <button type="button" className="btn btn-sm" aria-label={`${feed ? 'Change' : 'Connect'} calendar: ${name}`} onClick={onConnect}>
          {feed ? 'Change' : 'Connect'}
        </button>
      )}
    </li>
  );
}

const STEPS = {
  outlook: {
    label: 'Outlook',
    steps: ['Open Outlook in the browser, then Settings → Calendar → Shared calendars.', 'Under “Publish a calendar”, pick your calendar and “Can view when I’m busy”.', 'Press Publish and copy the ICS link, not the HTML one.'],
  },
  google: {
    label: 'Google',
    steps: ['Open Google Calendar in the browser, then Settings and pick your calendar on the left.', 'Go to “Integrate calendar”.', 'Copy the “Secret address in iCal format”.'],
  },
} as const;

/** Paste a link, see what it would bring in, then connect it. */
export function CalendarDialog({ plan, accountId, onClose }: { plan: Plan; accountId: string | null; onClose: () => void }) {
  const feed = useCalendarFeeds().data?.feeds.find((f) => f.accountId === accountId);
  const preview = usePreviewCalendar();
  const connect = useConnectCalendar();
  const disconnect = useDisconnectCalendar();
  const toast = useToast();
  const [app, setApp] = useState<keyof typeof STEPS>('outlook');
  const [url, setUrl] = useState('');
  const person = plan.people.find((p) => p.accountId === accountId);
  const owner = accountId === null ? 'Team holidays' : person?.me ? 'Your calendar' : `${person?.displayName ?? 'This person'}’s calendar`;
  const busy = connect.isPending || disconnect.isPending;
  const found = preview.data;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const body = { accountId, url: url.trim() };
    if (!found) return preview.mutate(body);
    connect.mutate(body, {
      onSuccess: ({ daysAhead }) => {
        toast.push('success', `${owner} is connected`, daysAhead ? `${plural(daysAhead, 'day')} off added` : 'Leave will show up here once it is in the calendar');
        onClose();
      },
    });
  };
  const problem = preview.error ?? connect.error;

  return (
    <Modal
      title={owner}
      description={accountId === null ? 'Every all-day event in this calendar becomes a day off for the whole team, so use your company’s own holiday calendar.' : 'Workberry copies only which days are off, never what they are called. The link is stored encrypted.'}
      busy={busy}
      onClose={onClose}
    >
      <form onSubmit={submit} className="space-y-4">
        <div>
          <div className="flex gap-1" role="tablist" aria-label="Calendar app">
            {(Object.keys(STEPS) as Array<keyof typeof STEPS>).map((key) => (
              <button key={key} type="button" role="tab" aria-selected={app === key} className={clsx('btn btn-sm', app === key ? 'border-indigo-300 bg-indigo-50 text-indigo-800' : 'btn-ghost')} onClick={() => setApp(key)}>
                {STEPS[key].label}
              </button>
            ))}
          </div>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-slate-600">
            {STEPS[app].steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </div>
        <label className="block">
          <span className="label">{feed ? `New link (now reading ${feed.host})` : 'Calendar link'}</span>
          <input
            className="input mt-1 w-full"
            required
            autoComplete="off"
            spellCheck={false}
            inputMode="url"
            maxLength={2000}
            value={url}
            disabled={busy}
            onChange={(e) => {
              setUrl(e.target.value);
              preview.reset();
              connect.reset();
            }}
            placeholder="https://…/calendar.ics"
          />
        </label>
        {problem && (
          <p role="alert" className="flex items-start gap-1.5 text-sm text-rose-700">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
            {errorMessage(problem)}
          </p>
        )}
        {found && <Found preview={found} team={accountId === null} />}
        <div className="flex items-center justify-end gap-2">
          {feed && (
            <button
              type="button"
              className="btn btn-danger mr-auto"
              disabled={busy}
              onClick={() =>
                disconnect.mutate(feed.id, {
                  onSuccess: () => {
                    toast.push('success', `${owner} is disconnected`, 'Its upcoming days off are removed');
                    onClose();
                  },
                  onError: (e) => toast.push('error', 'Could not disconnect the calendar', errorMessage(e)),
                })
              }
            >
              Disconnect
            </button>
          )}
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || preview.isPending || !url.trim()}>
            {connect.isPending ? 'Connecting…' : preview.isPending ? 'Checking…' : found ? 'Connect' : 'Check link'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

const SHOWN = 8;

function Found({ preview, team }: { preview: CalendarPreview; team: boolean }) {
  const { days } = preview;
  if (days.length === 0)
    return (
      <p className="rounded-md bg-slate-50 p-3 text-sm text-slate-700">
        The link works, but it has no days off ahead. {team ? 'Only all-day events count.' : 'Leave counts when it is marked “Out of office”, or is an all-day event with a title like “Annual leave”.'}
      </p>
    );
  return (
    <div className="rounded-md bg-slate-50 p-3 text-sm text-slate-700">
      <p className="font-medium text-slate-900">The link works: {plural(days.length, 'day')} off ahead</p>
      <ul className="mt-1.5 space-y-0.5">
        {days.slice(0, SHOWN).map((day) => (
          <li key={day.date}>
            {formatDateLabel(day.date, true)}
            {day.kind === 'half' && ' · half day'}
            {day.note && ` · ${day.note}`}
          </li>
        ))}
      </ul>
      {days.length > SHOWN && <p className="mt-1 text-xs text-slate-500">and {days.length - SHOWN} more</p>}
    </div>
  );
}
