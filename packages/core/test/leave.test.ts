import { describe, expect, it } from 'vitest';
import { calendarConfig, joinLeave, leaveCost, leaveLengthLabel, leaveOn, type LeaveDay } from '../src/capacity';
import { WEEKEND_DAYS, formatMonthLabel, formatRangeLabel, monthWeeks, startOfMonth } from '../src/time';

const day = (date: string, kind: LeaveDay['kind'] = 'leave', reason: string | null = null): LeaveDay => ({ date, kind, reason });

describe('leave as one stretch', () => {
  it('joins days across a weekend, and only those that belong together', () => {
    const days = [day('2027-01-05'), day('2026-12-31'), day('2027-01-01'), day('2027-01-04'), day('2027-01-06', 'half'), day('2027-01-07', 'half', 'Dentist'), day('2027-01-11')];
    expect(joinLeave(days, WEEKEND_DAYS)).toEqual([
      { from: '2026-12-31', to: '2027-01-05', kind: 'leave', reason: null, days: 4 },
      { from: '2027-01-06', to: '2027-01-06', kind: 'half', reason: null, days: 0.5 },
      { from: '2027-01-07', to: '2027-01-07', kind: 'half', reason: 'Dentist', days: 0.5 },
      { from: '2027-01-11', to: '2027-01-11', kind: 'leave', reason: null, days: 1 },
    ]);
    expect(leaveOn(days, '2027-01-02', WEEKEND_DAYS)).toMatchObject({ from: '2026-12-31', to: '2027-01-05' });
    expect(leaveOn(days, '2027-01-08', WEEKEND_DAYS)).toBeUndefined();
  });

  it('costs only what would have been worked', () => {
    const config = calendarConfig([{ date: '2026-12-31', kind: 'half' }, { date: '2027-01-01', kind: 'holiday' }], 360, WEEKEND_DAYS);
    // Thu is a half day, Fri a holiday, then a weekend, Mon and Tue are full.
    expect(leaveCost('2026-12-31', '2027-01-05', 'leave', config)).toEqual({ workingDays: 3, minutes: 180 + 720 });
    // Half off a half day takes nothing more away.
    expect(leaveCost('2026-12-31', '2027-01-05', 'half', config)).toEqual({ workingDays: 3, minutes: 360 });
    expect(leaveCost('2027-01-01', '2027-01-03', 'leave', config)).toEqual({ workingDays: 0, minutes: 0 });
    // With no hours on the plan the days are still working days; only the cost is nothing.
    expect(leaveCost('2026-12-31', '2027-01-05', 'leave', { ...config, dailyTargetMinutes: 0 })).toEqual({ workingDays: 3, minutes: 0 });
  });

  it('follows the days the team works', () => {
    // Thu, then Sun: one stretch only where Friday and Saturday are the weekend.
    const days = [day('2026-12-31'), day('2027-01-03')];
    expect(joinLeave(days, [5, 6])).toHaveLength(1);
    expect(joinLeave(days, WEEKEND_DAYS)).toHaveLength(2);
    expect(leaveCost('2026-12-31', '2027-01-03', 'leave', calendarConfig([], 360, [5, 6]))).toEqual({ workingDays: 2, minutes: 720 });
  });

  it('says how long it is in words', () => {
    expect([leaveLengthLabel(1, 'leave'), leaveLengthLabel(4, 'leave'), leaveLengthLabel(1, 'half'), leaveLengthLabel(3, 'half')]).toEqual([
      '1 working day', '4 working days', 'Half a working day', '3 half days',
    ]);
  });
});

describe('a month to pick days from', () => {
  it('starts on Monday and leaves other months out', () => {
    const weeks = monthWeeks('2027-01-15');
    expect(weeks).toHaveLength(5);
    expect(weeks[0]).toEqual([null, null, null, null, '2027-01-01', '2027-01-02', '2027-01-03']);
    expect(weeks[4]).toEqual(['2027-01-25', '2027-01-26', '2027-01-27', '2027-01-28', '2027-01-29', '2027-01-30', '2027-01-31']);
    // February 2027 fits four rows exactly.
    expect(monthWeeks('2027-02-01').flat()).not.toContain(null);
  });

  it('moves between months and names them', () => {
    expect([startOfMonth('2026-12-31'), startOfMonth('2026-12-31', 1), startOfMonth('2027-01-05', -1)]).toEqual(['2026-12-01', '2027-01-01', '2026-12-01']);
    expect(formatMonthLabel('2027-01-05')).toBe('January 2027');
    expect([formatRangeLabel('2027-01-05', '2027-01-05'), formatRangeLabel('2026-12-31', '2027-01-05')]).toEqual(['Tue 5 Jan', 'Thu 31 Dec – Tue 5 Jan']);
  });
});
