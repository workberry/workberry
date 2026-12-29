import { describe, expect, it } from 'vitest';
import { dayCapacityMinutes, dayKind, type CapacityConfig } from '../src/capacity/calendar';
import { buildSprintGrid } from '../src/capacity/grid';
import { eachDate } from '../src/time/zone';

const IST = 'Asia/Kolkata';
const sprint15: CapacityConfig = {
  dailyTargetMinutes: 360,
  halfDays: ['2026-12-14', '2026-12-24'],
};
const window = { startDate: '2026-12-13T18:30:00.000Z', endDate: '2026-12-23T22:00:00.000Z' };

describe('day capacity', () => {
  it('classifies the Orbit-15 days', () => {
    expect(dayKind('2026-12-14', sprint15)).toBe('half');
    expect(dayKind('2026-12-15', sprint15)).toBe('full');
    expect(dayKind('2026-12-19', sprint15)).toBe('weekend');
    expect(dayKind('2026-12-24', sprint15)).toBe('half');
    expect(dayKind('2026-12-25', { ...sprint15, holidays: ['2026-12-25'] })).toBe('holiday');
  });

  it('adds up to 48h for the 14-24 Dec model', () => {
    const minutes = eachDate('2026-12-14', '2026-12-24').reduce(
      (sum, date) => sum + dayCapacityMinutes(date, sprint15),
      0,
    );
    expect(minutes).toBe(48 * 60);
  });

  it('holiday beats half-day beats weekend', () => {
    const config: CapacityConfig = {
      dailyTargetMinutes: 360,
      halfDays: ['2026-12-19'],
      holidays: ['2026-12-19'],
    };
    expect(dayCapacityMinutes('2026-12-19', config)).toBe(0);
    expect(dayCapacityMinutes('2026-12-19', { ...config, holidays: [] })).toBe(180);
  });
});

describe('buildSprintGrid', () => {
  const alice = { accountId: 'a', displayName: 'Alice' };
  const bob = { accountId: 'b', displayName: 'Bob' };

  it('buckets by IST day, excludes out-of-window logs and computes missing hours', () => {
    const grid = buildSprintGrid({
      window,
      timeZone: IST,
      capacity: sprint15,
      people: [alice, bob],
      worklogs: [
        { authorAccountId: 'a', authorDisplayName: 'Alice', started: '2026-12-14T10:00:00.000+0530', timeSpentSeconds: 6 * 3600 },
        { authorAccountId: 'a', authorDisplayName: 'Alice', started: '2026-12-23T23:30:00.000+0530', timeSpentSeconds: 1800 },
        // 03:00 IST on 24 Dec is after the sprint's 03:30 end? No — 03:00 < 03:30, but either way
        // the model counts the whole calendar day, so this lands on 24 Dec.
        { authorAccountId: 'a', authorDisplayName: 'Alice', started: '2026-12-24T09:00:00.000+0530', timeSpentSeconds: 3 * 3600 },
        // Outside the window: 13 Dec IST.
        { authorAccountId: 'a', authorDisplayName: 'Alice', started: '2026-12-13T18:00:00.000+0530', timeSpentSeconds: 3600 },
        // Author not in `people` still gets a row.
        { authorAccountId: 'c', authorDisplayName: 'Cara', started: '2026-12-15T10:00:00.000+0530', timeSpentSeconds: 3600 },
      ],
    });

    expect(grid.days.map((day) => day.date)).toEqual(eachDate('2026-12-14', '2026-12-24'));
    expect(grid.rows.map((row) => row.displayName)).toEqual(['Alice', 'Bob', 'Cara']);

    const aliceRow = grid.rows[0]!;
    expect(aliceRow.minutesByDay).toEqual({
      '2026-12-14': 360,
      '2026-12-23': 30,
      '2026-12-24': 180,
    });
    expect(aliceRow.loggedMinutes).toBe(570);
    expect(aliceRow.expectedMinutes).toBe(2880);
    expect(aliceRow.missingMinutes).toBe(2310);
    expect(aliceRow.outsideWindowMinutes).toBe(60);

    const bobRow = grid.rows[1]!;
    expect(bobRow.loggedMinutes).toBe(0);
    expect(bobRow.missingMinutes).toBe(2880);

    expect(grid.totals.expectedMinutes).toBe(3 * 2880);
    expect(grid.totals.loggedMinutes).toBe(630);
    expect(grid.totals.outsideWindowMinutes).toBe(60);
  });

  it('adds up the gaps, so that one person’s extra hours hide nobody else’s', () => {
    const grid = buildSprintGrid({
      window,
      timeZone: IST,
      capacity: sprint15,
      people: [{ ...alice, dailyTargetMinutes: 0 }, bob],
      worklogs: [{ authorAccountId: 'a', authorDisplayName: 'Alice', started: '2026-12-15T10:00:00.000+0530', timeSpentSeconds: 6 * 3600 }],
    });
    expect(grid.rows.map((row) => [row.expectedMinutes, row.missingMinutes])).toEqual([[0, -360], [2880, 2880]]);
    expect(grid.totals).toMatchObject({ expectedMinutes: 2880, loggedMinutes: 360, missingMinutes: 2880 });
  });

  it('reports negative missing minutes when someone logs over capacity', () => {
    const grid = buildSprintGrid({
      window,
      timeZone: IST,
      capacity: sprint15,
      worklogs: [
        { authorAccountId: 'a', authorDisplayName: 'Alice', started: '2026-12-14T10:00:00.000+0530', timeSpentSeconds: 6 * 3600 },
      ],
    });
    const row = grid.rows[0]!;
    expect(row.missingMinutes).toBe(2880 - 360);
    // On the half-day itself Alice is 3h over.
    expect(row.minutesByDay['2026-12-14']! - grid.days[0]!.capacityMinutes).toBe(180);
  });
});
