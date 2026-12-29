import { describe, expect, it } from 'vitest';
import { DurationParseError, formatDuration, formatHours, parseDuration } from '../src/time/duration';

describe('parseDuration', () => {
  it.each([
    ['2h', 7200],
    ['2H', 7200],
    ['1h 30m', 5400],
    ['1h30m', 5400],
    ['45m', 2700],
    ['1.5h', 5400],
    ['1.5', 5400],
    ['0.25', 900],
    [' 6h ', 21600],
  ])('parses %s', (input, seconds) => {
    expect(parseDuration(input)).toBe(seconds);
  });

  it.each(['', '   ', 'abc', '2d', '1w', '0m', '0', '2h and 30m', '30s'])(
    'rejects %j',
    (input) => {
      expect(() => parseDuration(input)).toThrow(DurationParseError);
    },
  );
});

describe('formatDuration', () => {
  it('renders Jira style', () => {
    expect(formatDuration(5400)).toBe('1h 30m');
    expect(formatDuration(2700)).toBe('45m');
    expect(formatDuration(7200)).toBe('2h');
    expect(formatDuration(0)).toBe('0m');
  });
});

describe('formatHours', () => {
  it('renders decimal hours without trailing zeros', () => {
    expect(formatHours(135000)).toBe('37.5h');
    expect(formatHours(21600)).toBe('6h');
    expect(formatHours(19800)).toBe('5.5h');
  });
});
