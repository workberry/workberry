/** Meetings from someone's calendar: which ones take time out of a day, and how they are named. */
import { firstWeekday, formatDateLabel, weekday, weekdayName } from '../time/zone';
import type { MinuteSpan } from './fill';

/** Their own answer. `own` is an entry with nobody else in it. Declined meetings are not kept at all. */
export type MeetingAnswer = 'accepted' | 'tentative' | 'waiting' | 'own';

export interface DayMeeting extends MinuteSpan {
  id: string;
  answer: MeetingAnswer;
  /** What they said themselves about logging it this time; null while they have not. */
  counted: boolean | null;
  logged: object | null;
}

/**
 * `counted` takes its real time out of the day before the tickets share the rest, `left` could but was
 * not picked, `later` is not over yet, and `shown` is all of them while meetings are not logged.
 */
export type MeetingState = 'logged' | 'counted' | 'left' | 'later' | 'shown';

/** `now` is the minute of the day, or null for a day that is over. */
export function meetingStates(meetings: readonly DayMeeting[], { logging, now }: { logging: boolean; now: number | null }): Map<string, MeetingState> {
  const states = new Map<string, MeetingState>();
  const open: DayMeeting[] = [];
  const taken: MinuteSpan[] = [];
  for (const m of meetings) {
    if (m.logged) states.set(m.id, 'logged');
    else if (!logging) states.set(m.id, 'shown');
    else if (now !== null && m.end > now) states.set(m.id, 'later');
    else if (m.counted !== null) states.set(m.id, m.counted ? 'counted' : 'left');
    else open.push(m);
    if (m.logged || states.get(m.id) === 'counted') taken.push(m);
  }
  // Nobody is in two meetings at once: of two accepted for the same time, the earlier one is picked.
  for (const m of [...open].sort((a, b) => a.start - b.start || a.end - b.end)) {
    const free = !taken.some((t) => t.start < m.end && m.start < t.end);
    const counts = m.answer === 'accepted' && free;
    states.set(m.id, counts ? 'counted' : 'left');
    if (counts) taken.push(m);
  }
  return states;
}

export const ANSWER_WORDS: Record<MeetingAnswer, string> = {
  accepted: 'you accepted',
  tentative: 'you said maybe',
  waiting: 'you have not answered',
  own: 'only you are in it',
};

const JOIN_SITES: ReadonlyArray<{ name: string; is: (url: URL) => boolean }> = [
  { name: 'Google Meet', is: (u) => u.hostname === 'meet.google.com' && u.pathname.length > 1 },
  { name: 'Microsoft Teams', is: (u) => (u.hostname === 'teams.microsoft.com' && /^\/(l\/meetup-join|meet)\//.test(u.pathname)) || (u.hostname === 'teams.live.com' && u.pathname.startsWith('/meet/')) },
  { name: 'Zoom', is: (u) => /(^|\.)zoom\.us$/.test(u.hostname) && /^\/(j|my|w)\//.test(u.pathname) },
];

/** Where a link leads, if it joins a meeting on a site we know; anything else in an invitation is not offered. */
export function joinSite(link: string): string | null {
  if (!URL.canParse(link)) return null;
  const url = new URL(link);
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  return JOIN_SITES.find((site) => site.is(url))?.name ?? null;
}

/** The first link that joins a meeting, in the order the texts are given. */
export function joinLinkIn(texts: readonly string[]): string | null {
  for (const text of texts)
    for (const [found] of text.matchAll(/https:\/\/[^\s<>"'\\]+/g)) {
      const link = found.replace(/&amp;/g, '&').replace(/[).,;\]]+$/, '');
      if (link.length <= 1000 && joinSite(link)) return link;
    }
  return null;
}

/** `every working day`, `every Tuesday`, `once, Wed 30 Dec`, from the dates it is on in the next four weeks. */
export function repeatWords(dates: readonly string[], repeats: boolean, weekendDays: readonly number[]): string {
  if (!repeats) return dates[0] ? `once, ${formatDateLabel(dates[0])}` : 'once';
  const byDay = new Map<number, string[]>();
  for (const date of dates) byDay.set(weekday(date), [...(byDay.get(weekday(date)) ?? []), date]);
  // One of the four may be cancelled; every other week gives two.
  const weekly = [...byDay].filter(([, on]) => new Set(on).size >= 3).map(([, on]) => on[0]!);
  const working = [0, 1, 2, 3, 4, 5, 6].filter((d) => !weekendDays.includes(d));
  if (weekly.length === 0 || weekly.length < byDay.size) return 'repeats';
  if (weekly.length === working.length && weekly.every((d) => working.includes(weekday(d)))) return 'every working day';
  if (weekly.length === 7) return 'every day';
  const place = (date: string) => (weekday(date) - firstWeekday(weekendDays) + 7) % 7;
  return `every ${weekly.sort((a, b) => place(a) - place(b)).map(weekdayName).join(', ')}`;
}
