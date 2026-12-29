/** The capacity grid as CSV. Decimal hours, one row per person, a Team row last. */
import type { SprintGridResponse } from './capacity';

function cell(value: string | number): string {
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const hours = (minutes: number) => (Math.round((minutes / 60) * 100) / 100).toString();

export function gridCsv(data: SprintGridResponse): string {
  const { grid, toDate, today } = data;
  const over = grid.days.every((d) => d.date <= today);
  const header = ['Person', ...grid.days.map((d) => `${d.date} (${d.kind})`), 'Logged h', over ? 'Expected h' : 'Expected so far h', 'Missing h', 'Outside window h'];
  const lines = [header.map(cell).join(',')];
  for (const row of grid.rows) {
    const pt = toDate.perPerson.find((p) => p.accountId === row.accountId);
    const expected = over ? row.expectedMinutes : (pt?.expectedMinutes ?? row.expectedMinutes);
    const missing = over ? row.missingMinutes : (pt?.missingMinutes ?? row.missingMinutes);
    lines.push(
      [
        row.displayName,
        ...grid.days.map((d) => hours(row.minutesByDay[d.date] ?? 0)),
        hours(row.loggedMinutes),
        hours(expected),
        hours(Math.max(0, missing)),
        hours(row.outsideWindowMinutes),
      ]
        .map(cell)
        .join(','),
    );
  }
  lines.push(
    [
      'Team',
      ...grid.days.map((d) => hours(grid.rows.reduce((s, r) => s + (r.minutesByDay[d.date] ?? 0), 0))),
      hours(grid.totals.loggedMinutes),
      hours(over ? grid.totals.expectedMinutes : toDate.expectedMinutes),
      hours(over ? grid.totals.missingMinutes : toDate.missingMinutes),
      hours(grid.totals.outsideWindowMinutes),
    ]
      .map(cell)
      .join(','),
  );
  return lines.join('\n') + '\n';
}

export function gridCsvFilename(sprintName: string): string {
  return `${sprintName.replace(/[^\w.-]+/g, '_')}-capacity.csv`;
}
