import { describe, expect, it } from 'vitest';
import { endOfWork, isValidTime, startOfWork, suggestedStart, typeTime } from '../src/time';

describe('when work started and ended', () => {
  it('counts back from the end, but not into the day before', () => {
    expect(startOfWork('16:40', 5400)).toBe('15:10');
    expect(startOfWork('01:13', 7200)).toBe('00:00');
  });

  it('counts on from the start and says when midnight is passed', () => {
    expect(endOfWork('09:30', 3600)).toEqual({ time: '10:30', nextDay: false });
    expect(endOfWork('23:30', 1800)).toEqual({ time: '00:00', nextDay: true });
  });
});

describe('the start offered until one is typed', () => {
  // 16:40 on Thursday in Kolkata, still 11:10 in UTC.
  const now = new Date('2026-12-24T11:10:00Z');

  it('ends the work now when it is for today, in the zone of the team', () => {
    expect(suggestedStart('2026-12-24', 7200, 'Asia/Kolkata', now)).toBe('14:40');
    expect(suggestedStart('2026-12-24', 7200, 'UTC', now)).toBe('09:10');
    expect(suggestedStart('2026-12-24', 0, 'Asia/Kolkata', now)).toBe('16:40');
  });

  it('is a plain morning on any other day, also once midnight has passed', () => {
    expect(suggestedStart('2026-12-23', 7200, 'Asia/Kolkata', now)).toBe('10:00');
    expect(suggestedStart('2026-12-24', 7200, 'Asia/Kolkata', new Date('2026-12-24T18:31:00Z'))).toBe('10:00');
  });
});

describe('typing a time', () => {
  it('adds the colon and the leading zero', () => {
    expect(['9', '93', '930', '0930', '14', '145', '1450', '14:505', ''].map(typeTime)).toEqual(['09', '09:3', '09:30', '09:30', '14', '14:5', '14:50', '14:50', '']);
  });

  it('can be deleted again, one character at a time', () => {
    expect(['09:3', '09:', '0', ''].map(typeTime)).toEqual(['09:3', '09', '0', '']);
  });

  it('knows a complete time', () => {
    expect(['09:30', '23:59', '24:00', '09:60', '09:3', ''].map(isValidTime)).toEqual([true, true, false, false, false, false]);
  });
});
