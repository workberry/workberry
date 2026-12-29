import { describe, expect, it } from 'vitest';
import {
  addDays,
  eachDate,
  formatDateLabel,
  isValidDate,
  WEEKEND_DAYS,
  firstWeekday,
  isWeekend,
  localDate,
  localTime,
  parseAtlassianInstant,
  startOfWeek,
  toAtlassianInstant,
  weekday,
  zoneOffsetMinutes,
  zonedToInstant,
} from '../src/time/zone';

const IST = 'Asia/Kolkata';

describe('parseAtlassianInstant', () => {
  it('accepts Jira offsets without a colon', () => {
    expect(parseAtlassianInstant('2026-12-23T10:00:00.000+0530').toISOString()).toBe(
      '2026-12-23T04:30:00.000Z',
    );
  });

  it('rejects garbage', () => {
    expect(() => parseAtlassianInstant('yesterday')).toThrow();
  });
});

describe('localDate / localTime', () => {
  it('keeps a 23:30 IST entry on the same IST day although UTC has moved back a day', () => {
    const started = '2026-12-23T23:30:00.000+0530';
    expect(localDate(started, IST)).toBe('2026-12-23');
    expect(localDate(started, 'UTC')).toBe('2026-12-23');
    expect(localTime(started, IST)).toBe('23:30');
  });

  it('moves a 00:30 IST entry forward a day relative to UTC', () => {
    const started = '2026-12-24T00:30:00.000+0530';
    expect(localDate(started, IST)).toBe('2026-12-24');
    expect(localDate(started, 'UTC')).toBe('2026-12-23');
  });

  it('maps the Orbit-15 sprint window from UTC to IST calendar days', () => {
    expect(localDate('2026-12-13T18:30:00.000Z', IST)).toBe('2026-12-14');
    expect(localDate('2026-12-23T22:00:00.000Z', IST)).toBe('2026-12-24');
  });
});

describe('zone offsets and Jira timestamps', () => {
  it('knows IST is +330 and New York changes with DST', () => {
    expect(zoneOffsetMinutes(new Date('2026-12-26T00:00:00Z'), IST)).toBe(330);
    expect(zoneOffsetMinutes(new Date('2026-07-01T00:00:00Z'), 'America/New_York')).toBe(-240);
    expect(zoneOffsetMinutes(new Date('2026-01-01T00:00:00Z'), 'America/New_York')).toBe(-300);
  });

  it('turns a local date and time into the right instant', () => {
    expect(zonedToInstant('2026-12-26', '10:00', IST).toISOString()).toBe('2026-12-26T04:30:00.000Z');
    expect(zonedToInstant('2026-12-26', '00:15', IST).toISOString()).toBe('2026-12-25T18:45:00.000Z');
  });

  it('formats Jira started values with the zone offset', () => {
    const instant = zonedToInstant('2026-12-26', '10:00', IST);
    expect(toAtlassianInstant(instant, IST)).toBe('2026-12-26T10:00:00.000+0530');
    expect(toAtlassianInstant(instant, 'UTC')).toBe('2026-12-26T04:30:00.000+0000');
    expect(toAtlassianInstant(instant, 'America/New_York')).toBe('2026-12-25T23:30:00.000-0500');
  });

  it('round-trips through Jira format', () => {
    const value = '2026-12-24T03:15:00.000+0530';
    expect(toAtlassianInstant(parseAtlassianInstant(value), IST)).toBe(value);
  });
});

describe('eachDate / addDays / weekday / startOfWeek', () => {
  it('lists inclusive ranges', () => {
    const days = eachDate('2026-12-14', '2026-12-24');
    expect(days).toHaveLength(11);
    expect(days[0]).toBe('2026-12-14');
    expect(days.at(-1)).toBe('2026-12-24');
  });

  it('crosses month and year boundaries', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(eachDate('2026-12-30', '2027-01-02')).toEqual([
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
    ]);
  });

  it('knows 14 Dec 2026 is a Monday and 19 Dec a Saturday', () => {
    expect(weekday('2026-12-14')).toBe(1);
    expect(weekday('2026-12-19')).toBe(6);
    expect(weekday('2026-12-20')).toBe(0);
  });

  it('finds the Monday of the week, including for a Sunday', () => {
    expect(startOfWeek('2026-12-26')).toBe('2026-12-21');
    expect(startOfWeek('2026-12-27')).toBe('2026-12-21');
    expect(startOfWeek('2026-12-21')).toBe('2026-12-21');
  });

  it('validates dates strictly', () => {
    expect(isValidDate('2026-02-29')).toBe(false);
    expect(isValidDate('2028-02-29')).toBe(true);
    expect(isValidDate('26-12-2026')).toBe(false);
  });

  it('knows Saturday and Sunday', () => {
    expect(eachDate('2026-12-28', '2027-01-03').filter((d) => isWeekend(d, WEEKEND_DAYS))).toEqual(['2027-01-02', '2027-01-03']);
  });

  it('begins the week of a team that works other days on its own first day', () => {
    // Off on Friday and Saturday, Friday only, Sunday only, never, and midweek.
    expect([[5, 6], [5], [0], [], [0, 3, 6]].map((off) => firstWeekday(off))).toEqual([0, 6, 1, 1, 1]);
    expect(startOfWeek('2026-12-26', 0)).toBe('2026-12-20');
    expect(startOfWeek('2026-12-27', 0)).toBe('2026-12-27');
    expect(startOfWeek('2026-12-28', 6)).toBe('2026-12-26');
  });

  it('labels dates with their weekday', () => {
    expect(formatDateLabel('2026-12-24')).toBe('Thu 24 Dec');
    expect(formatDateLabel('2026-12-24', true)).toBe('Thu 24 Dec 2026');
  });
});
