/**
 * Suggests how to fill a day that is short of hours, from what Jira says happened on it. Nothing
 * here is ever logged by itself: each suggestion is a form someone reads, corrects and saves.
 */
import { toTime } from '../time/clock';

/** Minutes since midnight in the team's zone; `end` is 1440 at midnight. */
export interface MinuteSpan {
  start: number;
  end: number;
}

/** A stretch of the day a ticket was theirs and in one status. */
export interface FillStretch extends MinuteSpan {
  status: string;
  /** In the team's status for work in hand, rather than waiting for a review or a test. */
  working: boolean;
}

/** Something they did themselves on a ticket. */
export interface FillMoment {
  at: number;
  kind: 'moved' | 'commented';
  text: string;
}

export interface FillTicket {
  key: string;
  stretches: FillStretch[];
  moments: FillMoment[];
}

export interface FillInput {
  /** When they were at work that day. */
  spans: readonly MinuteSpan[];
  /** What is already logged on that day; its time is not given out twice. */
  logged: ReadonlyArray<MinuteSpan & { key: string }>;
  targetMinutes: number;
  /** The tickets to share the time between. */
  tickets: readonly FillTicket[];
}

export interface FillEntry {
  key: string;
  minutes: number;
  /** `HH:MM` */
  start: string;
}

export interface FilledDay {
  /** Still to log to reach the day's hours. */
  gapMinutes: number;
  /** One per ticket that gets time, in the order the day went. */
  entries: FillEntry[];
  /** What nothing in Jira accounts for. */
  unexplainedMinutes: number;
}

/** Suggestions come in quarter hours. */
const STEP = 15;
/** What a comment or a move is taken to have cost on a ticket that was not being worked on. */
const TOUCH = 15;

/** Whether a ticket is offered time before anyone has chosen: worked on that day, and not logged yet. */
export function countsByDefault(ticket: FillTicket, spans: readonly MinuteSpan[], loggedKeys: ReadonlySet<string>): boolean {
  if (loggedKeys.has(ticket.key)) return false;
  return ticket.moments.length > 0 || ticket.stretches.some((s) => s.working && spans.some((w) => overlap(s, w) > 0));
}

const overlap = (a: MinuteSpan, b: MinuteSpan) => Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));

/** `spans` without `taken`, in order. */
function without(spans: readonly MinuteSpan[], taken: readonly MinuteSpan[]): MinuteSpan[] {
  let left = [...spans].sort((a, b) => a.start - b.start);
  for (const cut of taken) {
    left = left.flatMap((s) =>
      overlap(s, cut) === 0
        ? [s]
        : [
            { start: s.start, end: cut.start },
            { start: cut.end, end: s.end },
          ].filter((part) => part.end > part.start),
    );
  }
  return left;
}

/** The time a ticket stands for: in hand, or else in whatever status someone picked it for. */
function stretchesOf(ticket: FillTicket): FillStretch[] {
  const working = ticket.stretches.filter((s) => s.working);
  return working.length ? working : ticket.stretches;
}

/** Shares `total` out in quarter hours, close to `weights`; the odd minutes go to the largest. */
function inQuarters(weights: readonly number[], total: number): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum <= 0) return weights.map(() => 0);
  const units = Math.floor(total / STEP);
  const exact = weights.map((w) => (w / sum) * units);
  const out = exact.map(Math.floor);
  const byRest = exact.map((x, i) => ({ i, rest: x - Math.floor(x) })).sort((a, b) => b.rest - a.rest || a.i - b.i);
  const missing = units - out.reduce((a, b) => a + b, 0);
  for (const { i } of byRest.slice(0, missing)) out[i]! += 1;
  const minutes = out.map((n) => n * STEP);
  minutes[weights.indexOf(Math.max(...weights))]! += total - units * STEP;
  return minutes;
}

export function fillDay({ spans, logged, targetMinutes, tickets }: FillInput): FilledDay {
  const loggedMinutes = logged.reduce((sum, l) => sum + l.end - l.start, 0);
  const gapMinutes = Math.max(0, Math.round(targetMinutes - loggedMinutes));
  const free = without(spans, logged);

  const inHand = tickets.map((ticket) => ({ ticket, stretches: stretchesOf(ticket) })).filter(({ stretches }) => stretches.some((s) => free.some((f) => overlap(s, f) > 0)));
  const touched = tickets.filter((t) => t.moments.length > 0 && !inHand.some((h) => h.ticket === t));

  let left = gapMinutes;
  const entries: Array<FillEntry & { at: number }> = [];
  for (const ticket of touched) {
    if (left < TOUCH) break;
    const at = Math.max(0, Math.min(...ticket.moments.map((m) => m.at)) - TOUCH);
    entries.push({ key: ticket.key, minutes: TOUCH, start: toTime(at), at });
    left -= TOUCH;
  }

  // Cut the free time wherever a ticket comes or goes; the tickets in hand share each piece equally.
  const edges = [...new Set([...free, ...inHand.flatMap((h) => h.stretches)].flatMap((s) => [s.start, s.end]))].sort((a, b) => a - b);
  const share = inHand.map(() => 0);
  const first = inHand.map(() => Infinity);
  const last = inHand.map(() => 0);
  let covered = 0;
  edges.slice(1).forEach((end, i) => {
    const piece = { start: edges[i]!, end };
    if (!free.some((f) => overlap(f, piece) > 0)) return;
    const active = inHand.flatMap((h, index) => (h.stretches.some((s) => overlap(s, piece) > 0) ? [index] : []));
    if (!active.length) return;
    const length = piece.end - piece.start;
    covered += length;
    for (const index of active) {
      share[index]! += length / active.length;
      first[index] = Math.min(first[index]!, piece.start);
      last[index] = Math.max(last[index]!, piece.end);
    }
  });

  const given = inQuarters(share, Math.min(covered, left));
  // One after the other through the free time, so tickets in hand together do not all begin at once.
  let cursor = 0;
  const order = inHand.map((_, i) => i).sort((a, b) => first[a]! - first[b]! || last[a]! - last[b]! || a - b);
  for (const i of order) {
    const minutes = given[i]!;
    if (minutes <= 0) continue;
    const next = nextFree(free, Math.max(cursor, first[i]!));
    const at = next !== null && next < last[i]! ? next : first[i]!;
    entries.push({ key: inHand[i]!.ticket.key, minutes, start: toTime(at), at });
    cursor = after(free, at, minutes);
    left -= minutes;
  }

  entries.sort((a, b) => a.at - b.at);
  return { gapMinutes, entries: entries.map(({ key, minutes, start }) => ({ key, minutes, start })), unexplainedMinutes: left };
}

function nextFree(free: readonly MinuteSpan[], from: number): number | null {
  const span = free.find((f) => f.end > from);
  return span ? Math.max(span.start, from) : null;
}

/** Where the free time stands once `minutes` of it are used from `at`. */
function after(free: readonly MinuteSpan[], at: number, minutes: number): number {
  let need = minutes;
  for (const f of free) {
    if (f.end <= at) continue;
    const start = Math.max(f.start, at);
    if (f.end - start >= need) return start + need;
    need -= f.end - start;
  }
  return 24 * 60;
}
