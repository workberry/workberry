/**
 * Follows a day against its windows: what is due now, how much is worked, and when the hours are
 * full. Someone marks a punch when they make it; Workberry never makes one up. Where nothing was
 * marked the plan is taken to have been kept, and is shown as assumed.
 */
import { toMinutes, toTime } from '../time/clock';
import { sortWindows, type WorkWindow } from './windows';

export type PunchKind = 'in' | 'out';

/** A punch someone marked, at a time of day. */
export interface Punch {
  kind: PunchKind;
  time: string;
}

export interface DayStep {
  kind: PunchKind;
  time: string;
  /** `marked` by the person, `assumed` from the plan, `due` now, or still to come (`planned`). */
  state: 'marked' | 'assumed' | 'due' | 'planned';
}

export interface DayDue {
  kind: PunchKind;
  /** When it fell due, breaks that ran over included. */
  time: string;
  /** Stays the same while the day shifts, so each punch is announced once. */
  id: string;
}

export interface FollowedDay {
  steps: DayStep[];
  due: DayDue | null;
  /** Checked in right now, as far as Workberry knows. */
  working: boolean;
  since: string | null;
  /** Whether `working` comes from a marked punch rather than from the plan. */
  sure: boolean;
  workedMinutes: number;
  targetMinutes: number;
  /** When the target is reached if the rest goes to plan; null when it was reached, or will not be today. */
  finish: string | null;
  /** First check-in to the finish. */
  spanMinutes: number | null;
  over: boolean;
}

const END_OF_DAY = 24 * 60 - 1;

interface Span {
  start: number;
  end: number;
}

export function followDay(windows: readonly WorkWindow[], punches: readonly Punch[], nowTime: string): FollowedDay {
  const plan: Span[] = sortWindows(windows).map((w) => ({ start: toMinutes(w.start), end: toMinutes(w.end) }));
  const target = plan.reduce((sum, w) => sum + w.end - w.start, 0);
  const now = toMinutes(nowTime);

  const steps: DayStep[] = [];
  const add = (kind: PunchKind, at: number, state: DayStep['state']) => steps.push({ kind, time: toTime(Math.min(at, END_OF_DAY)), state });

  let worked = 0;
  let working = false;
  let since = 0;
  let sure = false;
  let lastOut: number | null = null;
  /** The window being worked, or the next one. */
  let w = 0;
  /** The window the last check-in was made in. */
  let from = 0;

  /** The next check-in. A break keeps its length when it began late. */
  const inAt = () => Math.max(plan[w]!.start, lastOut !== null && w > 0 ? lastOut + plan[w]!.start - plan[w - 1]!.end : 0);
  /** The end of the current window, for a check-in at `from`. Later than planned, it keeps its length. */
  const outAt = (start: number) => (plan[w]!.end > start ? plan[w]!.end : start + plan[w]!.end - plan[w]!.start);
  const checkOut = (at: number, state: DayStep['state']) => {
    worked += at - since;
    add('out', at, state);
    working = false;
    sure = state === 'marked';
    lastOut = at;
  };
  const checkIn = (at: number, state: DayStep['state']) => {
    add('in', at, state);
    working = true;
    sure = state === 'marked';
    since = at;
    from = w;
  };

  /** Up to `until`, fills in what was not marked. */
  const assume = (until: number) => {
    while (w < plan.length) {
      if (!working) {
        const start = inAt();
        if (outAt(start) > until) return;
        checkIn(start, 'assumed');
      } else if (w + 1 < plan.length && plan[w + 1]!.start <= until) {
        // A marked check-in with no check-out means the break was worked through.
        if (!sure) checkOut(outAt(since), 'assumed');
        w += 1;
      } else return;
    }
  };

  for (const punch of punches) {
    const at = toMinutes(punch.time);
    assume(at);
    if (punch.kind === 'in') {
      if (working && sure) continue;
      // Marked now, so the check-in assumed before it did not happen.
      if (working) steps.pop();
      const inside = plan.findIndex((x) => x.start <= at && at < x.end);
      const next = plan.findIndex((x) => x.start > at);
      w = inside >= 0 ? inside : next >= 0 ? next : plan.length - 1;
      checkIn(at, 'marked');
    } else {
      if (!working) {
        if (w >= plan.length || inAt() > at) continue;
        checkIn(inAt(), 'assumed');
      }
      checkOut(at, 'marked');
      // The planned check-out this one stands for is the nearest that has not been used.
      let nearest = from;
      for (let i = nearest + 1; i < plan.length; i += 1) if (Math.abs(plan[i]!.end - at) < Math.abs(plan[nearest]!.end - at)) nearest = i;
      w = nearest + 1;
    }
  }
  assume(now);

  const state = { working, since: working ? toTime(since) : null, sure };
  const [closed, began] = [worked, since];

  // The rest of the day, as it will go from here.
  let due: DayDue | null = null;
  let finish: number | null = null;
  const step = (kind: PunchKind, at: number, index: number) => {
    const isDue = at <= now && !due;
    if (isDue) due = { kind, time: toTime(Math.min(at, END_OF_DAY)), id: `${kind}@${toTime(kind === 'in' ? plan[index]!.start : plan[index]!.end)}` };
    add(kind, at, isDue ? 'due' : 'planned');
  };
  let done = worked;
  if (done < target) {
    while (w < plan.length) {
      if (!working) {
        since = inAt();
        step('in', since, w);
        working = true;
      }
      const end = outAt(since);
      const full = since + target - done;
      if (full <= end || w === plan.length - 1) {
        // Past midnight there is no finish to promise.
        if (full <= END_OF_DAY) finish = full;
        step('out', full, w);
        break;
      }
      step('out', end, w);
      // Still at work after the break was to begin: it begins when they check out.
      const left = sure && end < now ? now : end;
      done += left - since;
      lastOut = left;
      working = false;
      w += 1;
    }
  }

  // Nobody marked that they are still at work, so the plan is only taken as far as it goes.
  const open = steps.find((s) => s.state === 'due');
  const until = open?.kind === 'out' && !state.sure ? Math.min(now, toMinutes(open.time)) : now;
  const first = steps[0];
  return {
    steps,
    due,
    ...state,
    workedMinutes: closed + (state.working ? Math.max(0, until - began) : 0),
    targetMinutes: target,
    finish: finish === null ? null : toTime(finish),
    spanMinutes: finish === null || !first ? null : finish - toMinutes(first.time),
    over: !state.working && (worked >= target || w >= plan.length),
  };
}
