import { describe, expect, it } from 'vitest';
import { countsByDefault, fillDay, type FillInput, type FillTicket } from '../src/index';

const m = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const span = (start: string, end: string) => ({ start: m(start), end: m(end) });
const DAY = [span('09:00', '13:00'), span('14:00', '18:00')];

const ticket = (key: string, stretches: Array<[string, string, boolean?]> = [], moments: string[] = []): FillTicket => ({
  key,
  stretches: stretches.map(([start, end, working = true]) => ({ ...span(start, end), status: working ? 'In Progress' : 'QA Testing', working })),
  moments: moments.map((at) => ({ at: m(at), kind: 'commented', text: 'x' })),
});
const fill = (tickets: FillTicket[], more: Partial<FillInput> = {}) => fillDay({ spans: DAY, logged: [], targetMinutes: 480, tickets, ...more });

describe('fillDay', () => {
  it('gives a ticket in hand all day the whole day, breaks left out', () => {
    expect(fill([ticket('A-1', [['00:00', '24:00']])])).toEqual({ gapMinutes: 480, entries: [{ key: 'A-1', minutes: 480, start: '09:00' }], unexplainedMinutes: 0 });
  });

  it('follows the day from one ticket to the next', () => {
    expect(fill([ticket('A-2', [['11:00', '24:00']]), ticket('A-1', [['00:00', '11:00']])]).entries).toEqual([
      { key: 'A-1', minutes: 120, start: '09:00' },
      { key: 'A-2', minutes: 360, start: '11:00' },
    ]);
  });

  it('splits the time two tickets were in hand together, one after the other', () => {
    expect(fill([ticket('A-1', [['00:00', '24:00']]), ticket('A-2', [['00:00', '24:00']])]).entries).toEqual([
      { key: 'A-1', minutes: 240, start: '09:00' },
      { key: 'A-2', minutes: 240, start: '14:00' },
    ]);
  });

  it('says how much nothing accounts for instead of making it up', () => {
    const day = fill([ticket('A-1', [['14:00', '16:00']])]);
    expect(day.entries).toEqual([{ key: 'A-1', minutes: 120, start: '14:00' }]);
    expect(day.unexplainedMinutes).toBe(360);
    expect(fill([])).toEqual({ gapMinutes: 480, entries: [], unexplainedMinutes: 480 });
  });

  it('only fills what is missing, in the time that is still free', () => {
    const day = fill([ticket('A-1', [['00:00', '24:00']])], { logged: [{ key: 'A-9', ...span('09:00', '11:00') }] });
    expect(day).toEqual({ gapMinutes: 360, entries: [{ key: 'A-1', minutes: 360, start: '11:00' }], unexplainedMinutes: 0 });
  });

  it('never goes over the hours of the day', () => {
    expect(fill([ticket('A-1', [['00:00', '24:00']])], { targetMinutes: 360 }).entries).toEqual([{ key: 'A-1', minutes: 360, start: '09:00' }]);
    const full = fill([ticket('A-1', [['00:00', '24:00']], ['10:00'])], { logged: [{ key: 'A-1', ...span('09:00', '18:00') }] });
    expect(full).toEqual({ gapMinutes: 0, entries: [], unexplainedMinutes: 0 });
  });

  it('gives a ticket that was only commented on a quarter of an hour', () => {
    expect(fill([ticket('A-1', [['00:00', '24:00']]), ticket('A-2', [], ['15:20', '16:00'])]).entries).toEqual([
      { key: 'A-1', minutes: 465, start: '09:00' },
      { key: 'A-2', minutes: 15, start: '15:05' },
    ]);
  });

  it('uses another status only where a ticket was not in hand', () => {
    expect(fill([ticket('A-1', [['00:00', '10:00'], ['10:00', '24:00', false]])]).entries).toEqual([{ key: 'A-1', minutes: 60, start: '09:00' }]);
    expect(fill([ticket('A-1', [['14:00', '24:00', false]])]).entries).toEqual([{ key: 'A-1', minutes: 240, start: '14:00' }]);
  });

  it('works in quarter hours that still add up to the gap', () => {
    const day = fill(['A-1', 'A-2', 'A-3'].map((key) => ticket(key, [['00:00', '24:00']])), { targetMinutes: 400 });
    expect(day.entries.map((e) => e.minutes)).toEqual([145, 135, 120]);
    expect(day.entries.reduce((sum, e) => sum + e.minutes, 0)).toBe(400);
    expect(day.unexplainedMinutes).toBe(0);
  });

  it('leaves out tickets there is no quarter hour for', () => {
    const many = Array.from({ length: 6 }, (_, i) => ticket(`A-${i}`, [['00:00', '24:00']]));
    expect(fill(many, { targetMinutes: 60 }).entries).toHaveLength(4);
  });
});

describe('countsByDefault', () => {
  const none = new Set<string>();
  it('counts work in hand and what someone did, not tickets waiting on others or logged already', () => {
    expect(countsByDefault(ticket('A-1', [['00:00', '24:00']]), DAY, none)).toBe(true);
    expect(countsByDefault(ticket('A-1', [], ['20:00']), DAY, none)).toBe(true);
    expect(countsByDefault(ticket('A-1', [['00:00', '24:00', false]]), DAY, none)).toBe(false);
    expect(countsByDefault(ticket('A-1', [['19:00', '24:00']]), DAY, none)).toBe(false);
    expect(countsByDefault(ticket('A-1', [['00:00', '24:00']]), DAY, new Set(['A-1']))).toBe(false);
  });
});
