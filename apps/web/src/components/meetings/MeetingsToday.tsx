/** Today's meetings: what is next, a button to join, and, only when they want it, a way to log what is over. */
import type { DayMeetings, Meeting } from '@workberry/api-client';
import { ANSWER_WORDS, clockTime as clock, meetingStates, type MeetingState } from '@workberry/core/workday';
import { formatDateLabel, localDate, localTime, toMinutes } from '@workberry/core/time';
import { Link } from '@tanstack/react-router';
import clsx from 'clsx';
import { CalendarDays, Video } from 'lucide-react';
import { useState } from 'react';
import { useChooseForMeeting, useDayMeetings } from '../../api';
import { fmtMinutes } from '../../lib/format';
import { useTick } from '../../lib/hooks';
import { plural } from '../../lib/planView';
import { errorMessage, useToast } from '../Toast';
import { LoggingSwitch } from './LoggingSwitch';
import { MeetingForm } from './MeetingForm';

/** From this many minutes before it starts, a meeting is the one to get ready for. */
const SOON = 60;

export function MeetingsToday({ today, timeZone }: { today: string; timeZone: string }) {
  const day = useDayMeetings(today).data;
  // Nothing to say until a calendar was added in Settings.
  if (!day?.calendar) return null;
  return <Card day={{ ...day, calendar: day.calendar }} timeZone={timeZone} />;
}

function Card({ day, timeZone }: { day: DayMeetings & { calendar: NonNullable<DayMeetings['calendar']> }; timeZone: string }) {
  const { calendar, meetings } = day;
  const [open, setOpen] = useState<string | null>(null);
  const now = toMinutes(localTime(new Date(useTick()), timeZone));
  const states = meetingStates(meetings.filter((m) => !m.never || m.logged), { logging: calendar.logging, now });
  const next = meetings.find((m) => m.end > now && m.start - now <= SOON)?.id;
  const minutes = meetings.reduce((sum, m) => sum + m.end - m.start, 0);
  const asOf = localDate(calendar.asOf, timeZone);

  return (
    <section className="card p-4" aria-label="Meetings today">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <CalendarDays className="h-4 w-4 text-sky-700" aria-hidden />
          Meetings today
        </h2>
        <span className="text-sm text-slate-600">{meetings.length ? `${plural(meetings.length, 'meeting')}, ${fmtMinutes(minutes)}` : 'none'}</span>
        <LoggingSwitch calendar={calendar} className="ml-auto" />
      </div>
      {meetings.length > 0 && (
        <ul className="mt-2 space-y-0.5">
          {meetings.map((m) => (
            <Row key={m.id} meeting={m} state={states.get(m.id) ?? null} logging={calendar.logging} now={now} next={m.id === next} date={day.date} timeZone={timeZone} open={open === m.id} onOpen={(on) => setOpen(on ? m.id : null)} />
          ))}
        </ul>
      )}
      <p className={clsx('mt-2 text-xs', calendar.old || calendar.error ? 'text-amber-800' : 'text-slate-500')}>
        {calendar.source === 'file' ? (
          <>
            From your calendar file of {asOf === day.date ? 'today' : formatDateLabel(asOf)}. A meeting added or moved since then is not here:{' '}
            <Link to="/settings" hash="meetings" className="text-indigo-700 underline">
              add a newer file
            </Link>
            .
          </>
        ) : calendar.error ? (
          `Your calendar could not be read, so these are the meetings from last time. ${calendar.error}`
        ) : (
          'From your calendar, read every half hour.'
        )}
      </p>
    </section>
  );
}

function Row({
  meeting,
  state,
  logging,
  now,
  next,
  date,
  timeZone,
  open,
  onOpen,
}: {
  meeting: Meeting;
  /** Null for one that is never logged. */
  state: MeetingState | null;
  logging: boolean;
  now: number;
  next: boolean;
  date: string;
  timeZone: string;
  open: boolean;
  onOpen: (open: boolean) => void;
}) {
  const choose = useChooseForMeeting();
  const toast = useToast();
  const over = meeting.end <= now;
  const skipped = meeting.counted === false;
  const loggable = over && (state === 'counted' || state === 'left');
  const about = [meeting.join?.site, meeting.answer !== 'accepted' && ANSWER_WORDS[meeting.answer]].filter(Boolean).join(' · ');
  const set = (choice: { counted?: boolean | null; never?: boolean }) => {
    onOpen(false);
    choose.mutate({ id: meeting.id, choice }, { onError: (e) => toast.push('error', 'Could not change that', errorMessage(e)) });
  };

  const words = meeting.logged
    ? `${fmtMinutes(meeting.logged.minutes)} logged on ${meeting.logged.key}`
    : !over
      ? meeting.start <= now
        ? `Now, until ${clock(meeting.end % 1440)}`
        : next
          ? `Starts in ${plural(meeting.start - now, 'minute')}`
          : 'Later'
      : !logging
        ? 'Over'
        : meeting.never
          ? 'Never logged'
          : skipped
            ? 'Not logging it today'
            : 'Over, not logged';

  return (
    <li className={clsx('rounded-md border px-3 py-2', next ? 'border-sky-200 bg-sky-50' : 'border-transparent')}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
        <span className="w-24 shrink-0 text-sm font-medium tabular-nums">
          {clock(meeting.start)}–{clock(meeting.end % 1440)}
        </span>
        <span className="min-w-0 flex-1 basis-60">
          <span className="block truncate text-sm font-medium">{meeting.title}</span>
          <span className="block truncate text-xs text-slate-500">{loggable && !skipped && meeting.issueKey ? `Goes on ${meeting.issueKey} ${meeting.issueSummary ?? ''}` : about}</span>
        </span>
        <span className={clsx('text-xs', meeting.logged ? 'font-medium text-emerald-700' : next ? 'font-semibold text-sky-800' : 'text-slate-600')}>{words}</span>
        {!over && meeting.join && (
          <a href={meeting.join.url} target="_blank" rel="noreferrer" className={clsx('btn btn-sm', next && 'btn-primary')} aria-label={`Join ${meeting.title}`}>
            <Video className="h-3.5 w-3.5" />
            Join
          </a>
        )}
        {loggable && !skipped && (
          <span className="flex gap-1.5">
            <button type="button" className="btn btn-ghost btn-sm" disabled={choose.isPending} aria-label={`Do not log ${meeting.title}`} onClick={() => set({ counted: false })}>
              Don’t log
            </button>
            <button type="button" className="btn btn-sm" aria-expanded={open} aria-label={`Check and log ${meeting.title}`} onClick={() => onOpen(!open)}>
              {open ? 'Close' : 'Check and log'}
            </button>
          </span>
        )}
        {loggable && skipped && (
          <span className="flex gap-1.5">
            <button type="button" className="btn btn-ghost btn-sm" disabled={choose.isPending} onClick={() => set({ counted: null })}>
              Undo
            </button>
            {meeting.repeats && (
              <button type="button" className="btn btn-sm" disabled={choose.isPending} onClick={() => set({ never: true, counted: null })}>
                Never log this meeting
              </button>
            )}
          </span>
        )}
        {over && logging && meeting.never && !meeting.logged && (
          <button type="button" className="btn btn-ghost btn-sm" disabled={choose.isPending} onClick={() => set({ never: false })}>
            Undo
          </button>
        )}
      </div>
      {open && loggable && !skipped && <MeetingForm meeting={meeting} date={date} today={date} timeZone={timeZone} changeTicket={false} onClose={() => onOpen(false)} />}
    </li>
  );
}
