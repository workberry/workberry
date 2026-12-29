/** The meetings part of "Fill this day": they take their real time first, the tickets share the rest. */
import type { DayMeetings, Meeting } from '@workberry/api-client';
import { ANSWER_WORDS, clockTime as clock, placeOn, type MeetingState, type MinuteSpan } from '@workberry/core/workday';
import { formatDateLabel, localDate } from '@workberry/core/time';
import clsx from 'clsx';
import { CalendarDays } from 'lucide-react';
import { useState } from 'react';
import { useChooseForMeeting } from '../../api';
import { fmtMinutes } from '../../lib/format';
import { errorMessage, useToast } from '../Toast';
import { LoggingSwitch } from './LoggingSwitch';
import { MeetingForm } from './MeetingForm';
import { leftOutWords } from './words';

export function FillMeetings({
  day,
  meetings,
  states,
  axis,
  spans,
  full,
  today,
  timeZone,
}: {
  day: DayMeetings & { calendar: NonNullable<DayMeetings['calendar']> };
  /** Without the ones that are never logged. */
  meetings: Meeting[];
  states: ReadonlyMap<string, MeetingState>;
  axis: MinuteSpan;
  spans: readonly MinuteSpan[];
  full: boolean;
  today: string;
  timeZone: string;
}) {
  const [open, setOpen] = useState<{ id: string; change: boolean } | null>(null);
  const { calendar } = day;
  const never = day.meetings.length - meetings.length;
  const left = leftOutWords(day.leftOut, never);
  return (
    <section className="mt-3" aria-label="Your meetings">
      <div className="flex flex-wrap items-center gap-2">
        <CalendarDays className="h-4 w-4 text-sky-700" aria-hidden />
        <h4 className="text-sm font-semibold">Your meetings</h4>
        <LoggingSwitch calendar={calendar} className="ml-auto" />
      </div>
      {!calendar.logging && meetings.length > 0 && <p className="pl-7 text-xs text-slate-500">Only shown, to remind you of the day. They take no time, so your tickets share all of it.</p>}
      <ul className="divide-y divide-slate-100">
        {meetings.map((m) => (
          <Row
            key={m.id}
            meeting={m}
            state={states.get(m.id) ?? 'shown'}
            axis={axis}
            spans={spans}
            full={full}
            date={day.date}
            today={today}
            timeZone={timeZone}
            open={open?.id === m.id ? open : null}
            onOpen={(change) => setOpen(open?.id === m.id && open.change === change ? null : { id: m.id, change })}
            onClose={() => setOpen(null)}
          />
        ))}
      </ul>
      <p className="mt-2 pl-7 text-xs text-slate-500">
        {meetings.length === 0 && 'No meetings on this day. '}
        {day.date < calendar.from || day.date > calendar.to
          ? `Your calendar covers ${formatDateLabel(calendar.from)} to ${formatDateLabel(calendar.to)} here.`
          : calendar.source === 'file'
            ? `From your calendar file of ${formatDateLabel(localDate(calendar.asOf, timeZone))}.`
            : 'From your calendar.'}
        {left && ` Left out: ${left}.`}
      </p>
    </section>
  );
}

function Row({
  meeting,
  state,
  axis,
  spans,
  full,
  date,
  today,
  timeZone,
  open,
  onOpen,
  onClose,
}: {
  meeting: Meeting;
  state: MeetingState;
  axis: MinuteSpan;
  spans: readonly MinuteSpan[];
  full: boolean;
  date: string;
  today: string;
  timeZone: string;
  open: { change: boolean } | null;
  onOpen: (changeTicket: boolean) => void;
  onClose: () => void;
}) {
  const choose = useChooseForMeeting();
  const toast = useToast();
  const counted = state === 'counted';
  const pickable = counted || state === 'left';
  const time = `${clock(meeting.start)}–${clock(meeting.end % 1440 || 1440)}`;
  const clash = state === 'left' && meeting.answer === 'accepted' && meeting.counted === null;

  const pick = () => {
    if (open) onClose();
    choose.mutate({ id: meeting.id, choice: { counted: !counted } }, { onError: (e) => toast.push('error', 'Could not change that', errorMessage(e)) });
  };

  return (
    <li className="py-2.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 sm:flex-nowrap">
        {pickable ? (
          <input type="checkbox" className="h-4 w-4 shrink-0 accent-indigo-600" checked={counted} disabled={choose.isPending} onChange={pick} aria-label={`Log ${meeting.title}, ${time}`} title="Untick it to leave it out this time" />
        ) : (
          <span className="w-4 shrink-0" />
        )}
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">{meeting.title}</div>
          <div className="text-xs text-slate-500">
            {time} · {ANSWER_WORDS[meeting.answer]}
          </div>
          {pickable && meeting.issueKey && (
            <div className="truncate text-xs text-slate-600">
              Goes on <span className="font-medium text-indigo-700">{meeting.issueKey}</span> {meeting.issueSummary}{' '}
              <button type="button" className="ml-1 text-indigo-700 underline" onClick={() => onOpen(true)}>
                Change
              </button>
            </div>
          )}
        </div>
        <div className="ml-7 flex w-full shrink-0 items-center gap-2 text-sm sm:ml-0 sm:w-auto sm:justify-end">
          {state === 'logged' && meeting.logged && (
            <span className="font-medium text-emerald-700">
              {fmtMinutes(meeting.logged.minutes)} logged on {meeting.logged.key}
            </span>
          )}
          {state === 'later' && <span className="text-slate-500">Not over yet</span>}
          {state === 'left' && <span className="text-slate-500">{clash ? 'Not counted, at the same time as another' : 'Not counted'}</span>}
          {state === 'shown' && <span className="font-medium text-slate-600 tabular-nums">{fmtMinutes(meeting.end - meeting.start)}</span>}
          {counted && (
            <>
              <span className="tabular-nums">
                <span className="font-medium">{fmtMinutes(meeting.end - meeting.start)}</span> <span className="text-slate-500">from {clock(meeting.start)}</span>
              </span>
              <button type="button" className={clsx('btn btn-sm', !open && meeting.issueKey && !full && 'btn-primary', !open && !meeting.issueKey && 'border-indigo-300 text-indigo-700')} aria-expanded={open !== null} onClick={() => (open ? onClose() : onOpen(false))}>
                {open ? 'Close' : !meeting.issueKey ? 'Choose a ticket' : 'Check and log'}
              </button>
            </>
          )}
        </div>
      </div>
      <div className="mt-1.5 pl-7">
        <div className="relative h-3" role="img" aria-label={`${meeting.title}, ${time}`}>
          {spans.map((s) => (
            <span key={s.start} className="absolute inset-y-0 rounded-sm bg-slate-200" style={placeOn(axis, s)} />
          ))}
          <span className={clsx('absolute inset-y-0.5 min-w-1 rounded-sm', state === 'logged' ? 'bg-emerald-600' : 'bg-sky-500', (state === 'left' || state === 'later') && 'opacity-40')} style={placeOn(axis, meeting)} />
        </div>
      </div>
      {open && pickable && (
        <div className="ml-7">
          <MeetingForm key={String(open.change)} meeting={meeting} date={date} today={today} timeZone={timeZone} changeTicket={open.change} onClose={onClose} />
        </div>
      )}
    </li>
  );
}
