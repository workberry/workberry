import { describe, expect, it } from 'vitest';
import { fillDay, joinSite, meetingStates, repeatWords, type DayMeeting } from '../src/index';

const meeting = (id: string, start: number, end: number, more: Partial<DayMeeting> = {}): DayMeeting => ({ id, start, end, answer: 'accepted', counted: null, logged: null, ...more });
const states = (list: DayMeeting[], options: Partial<{ logging: boolean; now: number | null }> = {}) => [...meetingStates(list, { logging: true, now: null, ...options })].sort(([a], [b]) => a.localeCompare(b)).map(([id, state]) => `${id} ${state}`);

describe('meetingStates', () => {
  it('counts accepted meetings, and any other only when picked', () => {
    expect(states([meeting('a', 600, 625), meeting('b', 700, 730, { answer: 'waiting' }), meeting('c', 800, 830, { answer: 'own' }), meeting('d', 900, 930, { answer: 'tentative', counted: true }), meeting('e', 1000, 1030, { counted: false })])).toEqual(['a counted', 'b left', 'c left', 'd counted', 'e left']);
  });
  it('counts nothing while logging is off, but still says what is logged', () => {
    expect(states([meeting('a', 600, 625, { counted: true }), meeting('b', 700, 730, { logged: {} })], { logging: false })).toEqual(['a shown', 'b logged']);
  });
  it('waits until a meeting is over', () => {
    expect(states([meeting('a', 600, 625), meeting('b', 700, 730)], { now: 700 })).toEqual(['a counted', 'b later']);
  });
  it('puts nobody in two meetings at once unless they say so', () => {
    expect(states([meeting('a', 600, 660), meeting('b', 630, 690), meeting('c', 660, 700)])).toEqual(['a counted', 'b left', 'c counted']);
    expect(states([meeting('a', 600, 660), meeting('b', 630, 690, { counted: true })])).toEqual(['a left', 'b counted']);
    expect(states([meeting('a', 600, 660), meeting('b', 630, 690, { logged: {} })])).toEqual(['a left', 'b logged']);
  });
  it('takes its real time out of the day before the tickets share the rest', () => {
    const tickets = [{ key: 'A-1', moments: [], stretches: [{ start: 0, end: 1440, status: 'In Progress', working: true }] }];
    const day = fillDay({ spans: [{ start: 570, end: 780 }, { start: 840, end: 1110 }], logged: [{ key: 'A-2', start: 600, end: 625 }], targetMinutes: 360, tickets });
    expect(day).toMatchObject({ gapMinutes: 335, entries: [{ key: 'A-1', minutes: 335, start: '09:30' }], unexplainedMinutes: 0 });
  });
});

describe('meeting words', () => {
  it('says how often a meeting is on', () => {
    const weekend = [0, 6];
    const weeks = (day: number, n: number, step = 7) => Array.from({ length: n }, (_, i) => `2027-01-${String(day + i * step).padStart(2, '0')}`);
    expect(repeatWords(['2026-12-30'], false, weekend)).toBe('once, Wed 30 Dec');
    expect(repeatWords([4, 5, 6, 7, 8].flatMap((d) => weeks(d, 3)), true, weekend)).toBe('every working day');
    expect(repeatWords(weeks(5, 4), true, weekend)).toBe('every Tue');
    expect(repeatWords([6, 7, 4].flatMap((d) => weeks(d, 3)), true, weekend)).toBe('every Mon, Wed, Thu');
    expect(repeatWords([5, 6, 7, 8, 9, 10, 11].flatMap((d) => weeks(d, 3)), true, weekend)).toBe('every day');
    expect(repeatWords(weeks(5, 2, 14), true, weekend)).toBe('repeats');
  });
  it('knows the sites a meeting can be joined on', () => {
    expect(['https://meet.google.com/abc', 'https://teams.microsoft.com/l/meetup-join/1', 'https://eu02web.zoom.us/j/123', 'https://notzoom.us/j/1', 'https://user@meet.google.com/abc', 'nope'].map(joinSite)).toEqual(['Google Meet', 'Microsoft Teams', 'Zoom', null, null, null]);
  });
});
