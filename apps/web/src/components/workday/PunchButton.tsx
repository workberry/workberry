import type { Workday } from '@workberry/api-client';
import { punchName, type PunchKind } from '@workberry/core/workday';
import clsx from 'clsx';
import { ExternalLink, Send } from 'lucide-react';
import { useClockPunch, usePunch, useUndoPunch } from '../../api';
import { errorMessage, useToast } from '../Toast';

/**
 * Opens the time clock, where the punch is made, and marks it here so the rest of the day can be
 * worked out. A link rather than a script, so no popup blocker gets in the way. In direct mode
 * (Settings → Time clock) the button instead sends the punch to the clock itself — still only
 * when it is pressed.
 */
export function PunchButton({ workday, kind, primary }: { workday: Workday; kind: PunchKind; primary: boolean }) {
  const mark = useMarkPunch();
  const direct = useDirectPunch();
  if (workday.clockDirect?.[kind]) {
    return (
      <button
        type="button"
        className={clsx('btn', primary && 'btn-primary')}
        disabled={direct.isPending}
        onClick={() => direct.punch(kind)}
        title="Sends the punch to the time clock and notes the time here"
      >
        {punchName(kind)}
        <Send className="h-3.5 w-3.5" aria-label="sends the punch to the time clock" />
      </button>
    );
  }
  if (!workday.clockUrl) {
    return (
      <button type="button" className={clsx('btn', primary && 'btn-primary')} disabled={mark.isPending} onClick={() => mark.punch(kind)} title="Notes the time here">
        {punchName(kind)}
      </button>
    );
  }
  const { host } = new URL(workday.clockUrl);
  return (
    <a
      href={workday.clockUrl}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(event) => (mark.isPending ? event.preventDefault() : mark.punch(kind))}
      aria-disabled={mark.isPending}
      title={`Opens ${host}, where you punch, and notes the time here`}
      className={clsx('btn', primary && 'btn-primary', mark.isPending && 'opacity-50')}
    >
      {punchName(kind)}
      <ExternalLink className="h-3.5 w-3.5" aria-label="opens the time clock" />
    </a>
  );
}

/** For a punch that was already made in the time clock. */
export function AlreadyDone({ due, className }: { due: { kind: PunchKind; time: string }; className?: string }) {
  const mark = useMarkPunch();
  return (
    <button type="button" className={className ?? 'btn btn-ghost'} disabled={mark.isPending} onClick={() => mark.punch(due.kind, due.time)} title="Only notes it here">
      I already did, at {due.time}
    </button>
  );
}

function useDirectPunch() {
  const clock = useClockPunch();
  const toast = useToast();
  return {
    isPending: clock.isPending,
    punch: (kind: PunchKind) =>
      clock.mutate(kind, {
        onSuccess: ({ workday, attempt }) =>
          attempt.ok
            ? toast.push('success', `Check-${kind} sent to the clock at ${workday.lastPunch?.time}`)
            : toast.push('error', `The clock did not take the check-${kind}`, attempt.reason ?? undefined),
        onError: (e) => toast.push('error', `The check-${kind} was not sent`, errorMessage(e)),
      }),
  };
}

function useMarkPunch() {
  const punch = usePunch();
  const undo = useUndoPunch();
  const toast = useToast();
  return {
    isPending: punch.isPending || undo.isPending,
    punch: (kind: PunchKind, time?: string) =>
      punch.mutate(
        { kind, ...(time ? { time } : {}) },
        {
          onSuccess: (day) => toast.push('success', `Check-${kind} noted at ${day.lastPunch?.time}`, time || !day.clockUrl ? undefined : 'Finish the punch in the time clock'),
          onError: (e) => toast.push('error', `The check-${kind} was not noted here`, errorMessage(e)),
        },
      ),
  };
}
