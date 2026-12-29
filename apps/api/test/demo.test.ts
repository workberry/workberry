/** The demo is made around today's date, so it has to add up on every day of the week. */
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.useRealTimers();
  vi.resetModules();
});

describe('the pretend team of `pnpm demo`', () => {
  it.each(['2027-03-01', '2027-03-02', '2027-03-03', '2027-03-04', '2027-03-05', '2027-03-06', '2027-03-07'])('makes sense on %s', async (day) => {
    vi.useFakeTimers({ now: new Date(`${day}T12:00:00`), toFake: ['Date'] });
    const { demoSite, today } = await import('../demo/site');
    expect(today).toBe(day);
    const { issues, worklogs } = demoSite();

    for (const { key, startDate, dueDate } of issues) if (startDate && dueDate) expect(startDate <= dueDate, `${key}: ${startDate} to ${dueDate}`).toBe(true);
    const logs = [...worklogs.values()].flat();
    expect(logs.length).toBeGreaterThan(20);
    for (const log of logs) expect(Date.parse(log.started) + log.timeSpentSeconds * 1000).toBeLessThanOrEqual(Date.now());
  });
});
