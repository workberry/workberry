/** Display helpers; parsing and zone math live in @workberry/core. */

export function fmtMinutes(minutes: number): string {
  const rounded = Math.round(minutes);
  if (rounded === 0) return '0h';
  const h = Math.floor(rounded / 60);
  const m = rounded % 60;
  if (m === 0) return `${h}h`;
  if (h === 0) return `${m}m`;
  return `${h}h ${m}m`;
}

/** `270` → `4.5`, `360` → `6`; for dense grid cells. */
export function fmtHoursCompact(minutes: number): string {
  const hours = minutes / 60;
  return (Math.round(hours * 10) / 10).toString();
}

export function fmtSeconds(seconds: number): string {
  return fmtMinutes(seconds / 60);
}

export function relativeTime(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return 'never';
  const diff = Math.max(0, now - Date.parse(iso));
  const minutes = Math.round(diff / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

/** `10 Nov`, with the year when it is not this one. */
export function fmtDay(iso: string, now = new Date()): string {
  const date = new Date(iso);
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
}

export function pad2(n: number): string {
  return n.toString().padStart(2, '0');
}

/** The browser's current date as `YYYY-MM-DD`; the server's team-zone date wins when known. */
export function todayLocal(now = new Date()): string {
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

export function statusCategoryLabel(category: string | null): string {
  switch (category) {
    case 'indeterminate':
      return 'In progress';
    case 'new':
      return 'To do';
    case 'done':
      return 'Done';
    default:
      return 'Other';
  }
}
