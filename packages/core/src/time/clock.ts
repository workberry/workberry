/** Times of day as `HH:MM`, for forms that ask when work started. */
import { localTime, todayIn } from './zone';

const MINUTES_A_DAY = 24 * 60;

export function isValidTime(time: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(time);
}

/** Minutes since midnight. */
export function toMinutes(time: string): number {
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
}

export function toTime(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/** When work of this length that ends at `end` began; never before midnight. */
export function startOfWork(end: string, seconds: number): string {
  return toTime(Math.max(0, toMinutes(end) - Math.round(seconds / 60)));
}

/** The start to offer until one is typed: work logged for today has just ended, in the team's zone. */
export function suggestedStart(date: string, seconds: number, timeZone: string, now: Date = new Date()): string {
  return date === todayIn(timeZone, now) ? startOfWork(localTime(now, timeZone), seconds) : '10:00';
}

/** When work of this length that began at `start` ends; `nextDay` once it runs past midnight. */
export function endOfWork(start: string, seconds: number): { time: string; nextDay: boolean } {
  const minutes = toMinutes(start) + Math.round(seconds / 60);
  return { time: toTime(minutes % MINUTES_A_DAY), nextDay: minutes >= MINUTES_A_DAY };
}

/** Puts the colon in while digits are typed: `930` and `0930` both become `09:30`. */
export function typeTime(text: string): string {
  let digits = text.replace(/\D/g, '');
  if (digits[0] && digits[0] > '2') digits = `0${digits}`;
  digits = digits.slice(0, 4);
  return digits.length > 2 ? `${digits.slice(0, 2)}:${digits.slice(2)}` : digits;
}
