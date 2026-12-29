import type { DayHints, DayMeetings, DayWorklog, HintTicket } from '@workberry/api-client';
import { formatDateLabel, formatDuration, localDate, localTime, toMinutes } from '@workberry/core/time';
import { clockTime as clock, countsByDefault, dayAxis, fillDay, isOnAxis, meetingStates, placeOn, stretchWords, type FillEntry, type MinuteSpan } from '@workberry/core/workday';
import clsx from 'clsx';
import { ExternalLink, RefreshCw, TriangleAlert } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useDayHints, useDayMeetings } from '../api';
import { fillDraftKey } from '../lib/drafts';
import { fmtMinutes } from '../lib/format';
import { useTick } from '../lib/hooks';
import { TipBody, useTip } from '../lib/tip';
import { LoadError } from './LoadError';
import { LogForm, type LogEntry } from './LogForm';
import { FillMeetings } from './meetings/FillMeetings';
import { useLogEntry } from './useLogEntry';

const SPANS_FROM: Record<DayHints['spansFrom'], string> = {
  marked: 'from your check-ins',
  planned: 'your planned work times',
  guess: 'a guess, as you have no work times set',
};

const JIRA_SAYS = 'What Jira says you did';

/** Draws what Jira says happened on a day and offers to log it, one entry at a time. */
export function FillDay({ date, today, timeZone, worklogs }: { date: string; today: string; timeZone: string; worklogs: DayWorklog[] }) {
  const hints = useDayHints(date);
  const meetings = useDayMeetings(date);
  return (
    <div className="mt-3 border-t border-slate-200 pt-3">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold">{meetings.data?.calendar ? 'Fill this day' : JIRA_SAYS}</h3>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => void hints.refetch()} disabled={hints.isFetching}>
          <RefreshCw className={clsx('h-3 w-3', hints.isFetching && 'animate-spin')} />
          {hints.isFetching ? 'Reading Jira…' : 'Read again'}
        </button>
      </div>
      <LoadError query={hints} what="this day from Jira" className="mt-2" />
      <LoadError query={meetings} what="your meetings" className="mt-2" />
      {hints.isPending && <div className="mt-2 h-24 animate-pulse rounded-md bg-slate-100" />}
      {hints.data && <Suggestions hints={hints.data} meetings={meetings.data} worklogs={worklogs} today={today} timeZone={timeZone} />}
    </div>
  );
}

function Suggestions({ hints, meetings, worklogs, today, timeZone }: { hints: DayHints; meetings: DayMeetings | undefined; worklogs: DayWorklog[]; today: string; timeZone: string }) {
  /** What was ticked or unticked by hand; the rest follows the default. */
  const [chosen, setChosen] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const [open, setOpen] = useState<string | null>(null);

  const logged = useMemo(
    () => worklogs.map((w) => ({ key: w.issueKey, start: toMinutes(w.startedTime), end: toMinutes(w.startedTime) + Math.round(w.timeSpentSeconds / 60) })),
    [worklogs],
  );
  const now = useTick();
  const calendar = meetings?.calendar ?? null;
  const offered = useMemo(() => (meetings?.calendar ? meetings.meetings.filter((m) => !m.never || m.logged) : []), [meetings]);
  const states = meetingStates(offered, { logging: calendar?.logging ?? false, now: hints.date === today ? toMinutes(localTime(new Date(now), timeZone)) : null });
  /** Ticked meetings take their real time first, as if it were logged already. */
  const ticked = offered.filter((m) => states.get(m.id) === 'counted').map((m) => ({ key: m.id, start: m.start, end: m.end }));
  const taken = offered.filter((m) => ['counted', 'logged'].includes(states.get(m.id)!));

  // A meeting logged on a ticket says nothing about the work on that ticket.
  const loggedKeys = useMemo(() => {
    const asMeetings = new Set(offered.flatMap((m) => (m.logged ? [m.logged.worklogId] : [])));
    return new Set(worklogs.filter((w) => !asMeetings.has(w.id)).map((w) => w.issueKey));
  }, [worklogs, offered]);
  const byDefault = (t: HintTicket) => countsByDefault(t, hints.spans, loggedKeys);
  const counted = (t: HintTicket) => chosen.get(t.key) ?? byDefault(t);
  const day = fillDay({ spans: hints.spans, logged: [...logged, ...ticked], targetMinutes: hints.targetMinutes, tickets: hints.tickets.filter(counted) });
  const sum = (spans: readonly MinuteSpan[]) => spans.reduce((total, s) => total + s.end - s.start, 0);
  const meetingMinutes = sum(ticked);
  const gapMinutes = Math.max(0, Math.round(hints.targetMinutes - sum(logged)));
  const entries = new Map(day.entries.map((e) => [e.key, e]));

  const main = hints.tickets.filter((t) => byDefault(t) || loggedKeys.has(t.key));
  const others = hints.tickets.filter((t) => !main.includes(t));
  const axis = dayAxis(hints, [...logged, ...offered]);
  const toggle = (t: HintTicket) => {
    setChosen((now) => new Map(now).set(t.key, !counted(t)));
    if (open === t.key) setOpen(null);
  };
  const row = (t: HintTicket) => (
    <TicketRow
      key={t.key}
      ticket={t}
      hints={hints}
      axis={axis}
      counted={counted(t)}
      entry={entries.get(t.key)}
      loggedMinutes={logged.filter((l) => l.key === t.key).reduce((sum, l) => sum + l.end - l.start, 0)}
      open={open === t.key}
      today={today}
      timeZone={timeZone}
      full={gapMinutes === 0}
      meetings={taken}
      onToggle={() => toggle(t)}
      onOpen={() => setOpen(open === t.key ? null : t.key)}
      onLogged={() => {
        setOpen(null);
        // Back to the default, or a ticket ticked by hand would be offered more time at once.
        setChosen((now) => new Map([...now].filter(([key]) => key !== t.key)));
      }}
    />
  );

  return (
    <div className="mt-1">
      <p className="text-sm text-slate-600">
        {hints.targetMinutes === 0 ? (
          'No hours are expected of you on this day.'
        ) : gapMinutes === 0 ? (
          <span className="text-emerald-700">This day is full. Nothing is left to log.</span>
        ) : (
          <>
            <span className="font-medium text-slate-900">{fmtMinutes(gapMinutes)} left to log.</span>{' '}
            {meetingMinutes > gapMinutes ? `Your ticked meetings come to ${fmtMinutes(meetingMinutes)}. ` : meetingMinutes > 0 && `${fmtMinutes(meetingMinutes)} of it in meetings. `}
            The times below are estimates: check each one before you log it.
          </>
        )}
      </p>
      {hints.spans.length > 0 && (
        <p className="text-xs text-slate-500">
          At work {hints.spans.map((s) => `${clock(s.start)}–${clock(s.end)}`).join(', ')} ({SPANS_FROM[hints.spansFrom]})
        </p>
      )}
      {hints.partial && <p className="mt-1 text-xs text-amber-700">Jira could not be asked about everything, so a ticket you passed on or only commented on may be missing.</p>}

      {calendar?.old && (
        <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <TriangleAlert className="h-4 w-4 shrink-0" />
          <span>
            <span className="font-medium">Your calendar file is from {formatDateLabel(localDate(calendar.asOf, timeZone))}.</span> Meetings added, moved or cancelled since then are not in it.
          </span>
          <Link to="/settings" hash="meetings" className="btn btn-sm ml-auto">
            Add a newer file
          </Link>
        </p>
      )}
      {calendar?.error && <p className="mt-2 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">Your calendar could not be read, so these are the meetings from last time. {calendar.error}</p>}

      {(offered.length > 0 || hints.tickets.length > 0) && <Axis axis={axis} hints={hints} logged={logged} meetings={offered.length > 0} />}
      {meetings && calendar && <FillMeetings day={{ ...meetings, calendar }} meetings={offered} states={states} axis={axis} spans={hints.spans} full={gapMinutes === 0} today={today} timeZone={timeZone} />}
      {calendar && (
        <h4 className="mt-4 text-sm font-semibold">
          {JIRA_SAYS}
          {day.gapMinutes > 0 && hints.tickets.length > 0 && <span className="font-normal text-slate-500"> sharing {taken.length ? 'the other ' : ''}{fmtMinutes(day.gapMinutes)}</span>}
        </h4>
      )}
      {hints.tickets.length === 0 ? (
        <p className="py-3 text-sm text-slate-500">Jira shows no ticket of yours in progress, moved or commented on that day. Open the ticket below to log time on it.</p>
      ) : (
        <>
          <ul className="divide-y divide-slate-100">{main.map(row)}</ul>
          {main.length === 0 && <p className="py-2 text-sm text-slate-500">Nothing was in {hints.workStatus} during your work times. Tick a ticket below if you worked on it.</p>}
          {others.length > 0 && (
            <details className="mt-1" open={main.length === 0 || undefined}>
              <summary className="cursor-pointer py-1 text-sm text-slate-600 hover:text-slate-900">
                {others.length} more {others.length === 1 ? 'ticket was' : 'tickets were'} yours, waiting in another status or outside your work times
              </summary>
              <ul className="divide-y divide-slate-100">{others.map(row)}</ul>
            </details>
          )}
          {day.gapMinutes > 0 && day.unexplainedMinutes > 0 && (
            <p className="mt-2 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
              Nothing {calendar?.logging ? 'here' : 'in Jira'} accounts for the other {fmtMinutes(day.unexplainedMinutes)}. Tick {calendar?.logging ? 'a meeting or ' : ''}another ticket, or open one below and log it there.
            </p>
          )}
        </>
      )}
    </div>
  );
}

const place = (span: MinuteSpan, axis: MinuteSpan) => placeOn(axis, span);
const visible = (span: MinuteSpan, axis: MinuteSpan) => isOnAxis(axis, span);

function Axis({ axis, hints, logged, meetings }: { axis: MinuteSpan; hints: DayHints; logged: ReadonlyArray<MinuteSpan & { key: string }>; meetings: boolean }) {
  const tip = useTip();
  const hours = (axis.end - axis.start) / 60;
  const every = hours > 14 ? 4 : hours > 7 ? 2 : 1;
  const ticks = Array.from({ length: Math.floor(hours / every) + 1 }, (_, i) => axis.start + i * every * 60);
  return (
    <div className="mt-3 pl-7">
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
        {meetings && <Key swatch="bg-sky-500">Meeting</Key>}
        <Key swatch="bg-indigo-500">{hints.workStatus}</Key>
        <Key swatch="bg-slate-400">Another status</Key>
        <Key swatch="bg-emerald-600">Logged</Key>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-slate-900" />
          You moved it or commented
        </span>
        <Key swatch="bg-slate-200">At work</Key>
      </div>
      <div className="relative mt-2 h-4 text-[11px] text-slate-500 tabular-nums" aria-hidden>
        {ticks.map((t, i) => (
          <span key={t} className={clsx('absolute', i === 0 ? '' : t === axis.end ? '-translate-x-full' : '-translate-x-1/2')} style={{ left: place({ start: t, end: t }, axis).left }}>
            {clock(t)}
          </span>
        ))}
      </div>
      <div className="relative h-3" role="img" aria-label={logged.length ? `Logged: ${logged.map((l) => `${l.key} ${clock(l.start)} to ${clock(l.end)}`).join(', ')}` : 'Nothing logged'}>
        <WorkTimes axis={axis} spans={hints.spans} />
        {logged.filter((l) => visible(l, axis)).map((l, i) => (
          <span key={i} className="absolute inset-y-0.5 rounded-sm border border-white bg-emerald-600" style={place(l, axis)} {...tip.bind(<TipBody title={`${l.key}: ${formatDuration((l.end - l.start) * 60)} logged`} note={`${clock(l.start)}–${clock(l.end)}`} />)} />
        ))}
      </div>
    </div>
  );
}

function Key({ swatch, children }: { swatch: string; children: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={clsx('h-2 w-3.5 rounded-sm', swatch)} />
      {children}
    </span>
  );
}

function WorkTimes({ axis, spans }: { axis: MinuteSpan; spans: readonly MinuteSpan[] }) {
  return spans.map((s) => <span key={s.start} className="absolute inset-y-0 rounded-sm bg-slate-200" style={place(s, axis)} />);
}

function TicketRow({
  ticket,
  hints,
  axis,
  counted,
  entry,
  loggedMinutes,
  open,
  full,
  meetings,
  today,
  timeZone,
  onToggle,
  onOpen,
  onLogged,
}: {
  ticket: HintTicket;
  hints: DayHints;
  axis: MinuteSpan;
  counted: boolean;
  entry: FillEntry | undefined;
  loggedMinutes: number;
  open: boolean;
  /** The day has its hours already. */
  full: boolean;
  /** Meetings that take their time out of the day. */
  meetings: readonly MinuteSpan[];
  today: string;
  timeZone: string;
  onToggle: () => void;
  onOpen: () => void;
  onLogged: () => void;
}) {
  const tip = useTip();
  const { submit: log, busy } = useLogEntry();
  const { date } = hints;
  const why = [
    ...ticket.stretches.map((s) => stretchWords(s, date, timeZone)),
    ...ticket.moments.filter((m) => m.kind === 'commented' || !ticket.stretches.length).map((m) => (m.kind === 'commented' ? `commented at ${clock(m.at)}` : `moved ${m.text} at ${clock(m.at)}`)),
  ].join(' · ');

  const submit = async (values: LogEntry, seconds: number): Promise<boolean> => {
    const saved = await log(ticket.key, values, seconds);
    if (saved) onLogged();
    return saved;
  };
  const draftKey = fillDraftKey(date, ticket.key);

  return (
    <li className="py-2.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 sm:flex-nowrap">
        <input type="checkbox" className="h-4 w-4 shrink-0 accent-indigo-600" checked={counted} onChange={onToggle} disabled={full} aria-label={`Count ${ticket.key} for this day`} title="Untick it to share its time between the others" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm">
            <a href={ticket.jiraUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-indigo-700 hover:underline">
              {ticket.key}
              <ExternalLink className="h-3 w-3" />
            </a>
            <span className="text-slate-600"> · {ticket.summary}</span>
          </div>
          <div className="text-xs text-slate-500">{why}</div>
        </div>
        <div className="ml-7 flex w-full shrink-0 items-center gap-2 text-sm sm:ml-0 sm:w-auto sm:justify-end">
          {loggedMinutes > 0 && <span className="text-xs text-emerald-700">{fmtMinutes(loggedMinutes)} logged</span>}
          {entry && (
            <span className="tabular-nums">
              <span className="font-medium">{fmtMinutes(entry.minutes)}</span> <span className="text-slate-500">from {entry.start}</span>
            </span>
          )}
          {(entry || open) && (
            <button type="button" className={clsx('btn btn-sm', !open && 'btn-primary')} aria-expanded={open} onClick={onOpen}>
              {open ? 'Close' : 'Check and log'}
            </button>
          )}
        </div>
      </div>
      <div className="mt-1.5 pl-7">
        <div className="relative h-3" role="img" aria-label={why}>
          <WorkTimes axis={axis} spans={hints.spans} />
          {ticket.stretches.filter((s) => visible(s, axis)).map((s) => (
            <span
              key={`${s.start}-${s.status}`}
              className={clsx('absolute inset-y-0.5 rounded-sm border border-white', s.working ? 'bg-indigo-500' : 'bg-slate-400', !counted && 'opacity-40')}
              style={place(s, axis)}
              {...tip.bind(<TipBody title={`${ticket.key}: ${s.status}`} note={stretchWords(s, date, timeZone)} />)}
            />
          ))}
          {meetings.filter((m) => visible(m, axis)).map((m) => (
            <span key={m.start} className="absolute inset-y-0 rounded-sm border-x-2 border-white bg-sky-200" style={place(m, axis)} />
          ))}
          {ticket.moments.map((m, i) => (
            <span
              key={i}
              className="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-slate-900"
              style={{ left: place({ start: m.at, end: m.at }, axis).left }}
              {...tip.bind(<TipBody title={`${clock(m.at)} ${m.kind}`} note={m.text} />)}
            />
          ))}
        </div>
      </div>
      {open && (
        <div className="mt-3 ml-7 rounded-md border border-indigo-100 bg-indigo-50/50 p-3">
          <LogForm
            key={draftKey}
            draftKey={draftKey}
            initial={{ duration: entry ? formatDuration(entry.minutes * 60) : '', date, time: entry?.start ?? null, comment: '' }}
            today={today}
            timeZone={timeZone}
            submitLabel="Log work"
            busy={busy}
            autoFocus
            onSubmit={submit}
            onCancel={onOpen}
          />
        </div>
      )}
    </li>
  );
}
