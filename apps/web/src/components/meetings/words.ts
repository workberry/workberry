import type { DayMeetings } from '@workberry/api-client';
import { plural } from '../../lib/planView';

/** `1 you declined, 2 all-day events`; empty when nothing was left out. */
export function leftOutWords(out: DayMeetings['leftOut'], never = 0): string {
  return [out.declined && `${out.declined} you declined`, out.cancelled && `${out.cancelled} cancelled`, out.allDay && plural(out.allDay, 'all-day event'), never && `${never} you never log`].filter(Boolean).join(', ');
}
