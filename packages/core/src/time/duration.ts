/**
 * Jira-style durations. Accepts `2h`, `1h 30m`, `45m`, `1.5h` and a bare number meaning hours
 * (`1.5` → 1h 30m). Days and weeks are rejected on purpose: the team's day is 6h, Jira's default
 * is 8h, and a silent mismatch is worse than an error.
 */

export class DurationParseError extends Error {
  constructor(readonly input: string) {
    super(`Cannot parse duration "${input}". Use forms like 2h, 1h 30m, 45m or 1.5`);
    this.name = 'DurationParseError';
  }
}

const UNIT_SECONDS: Record<'h' | 'm', number> = { h: 3600, m: 60 };

export function parseDuration(input: string): number {
  const text = input.trim().toLowerCase();
  if (!text) throw new DurationParseError(input);

  if (/^\d+(\.\d+)?$/.test(text)) {
    const seconds = Math.round(Number(text) * 3600);
    if (seconds <= 0) throw new DurationParseError(input);
    return seconds;
  }

  let total = 0;
  let matched = false;
  const rest = text.replace(/(\d+(?:\.\d+)?)\s*(h|m)(?![a-z])/g, (_match, amount: string, unit: string) => {
    total += Number(amount) * UNIT_SECONDS[unit as 'h' | 'm'];
    matched = true;
    return '';
  });
  if (!matched || rest.trim() !== '') throw new DurationParseError(input);

  const seconds = Math.round(total);
  if (seconds <= 0) throw new DurationParseError(input);
  return seconds;
}

/** `5400` → `1h 30m`, `2700` → `45m`, `0` → `0m`. */
export function formatDuration(seconds: number): string {
  const totalMinutes = Math.round(seconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes}m`;
  if (minutes === 0) return `${hours}h`;
  return `${hours}h ${minutes}m`;
}

/** Decimal hours for totals: `135000` → `37.5h`. */
export function formatHours(seconds: number, fractionDigits = 2): string {
  const hours = seconds / 3600;
  return `${Number(hours.toFixed(fractionDigits))}h`;
}
