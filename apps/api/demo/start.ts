/** Workberry on a pretend Jira: `pnpm demo` in the project folder, then http://localhost:5180. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SETTING_NAMES } from '../src/config/env';
import { run } from '../src/run';
import { clientForCredential } from '../test/helpers';
import { demoCalendar } from './calendar';
import { daysFromToday, DEMO_EMAIL, demoSite, PEOPLE } from './site';

// Away from apps/api, so its .env is never read, with a database that goes away afterwards.
const folder = mkdtempSync(join(tmpdir(), 'workberry-demo-'));
process.chdir(folder);
process.on('exit', () => {
  process.chdir(tmpdir()); // Windows keeps a folder that something still works in
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
});
for (const name of SETTING_NAMES) if (!['PORT', 'HOST', 'LOG_LEVEL'].includes(name)) delete process.env[name];
Object.assign(process.env, {
  JIRA_SITE_URL: 'https://jira.example.com',
  JIRA_EMAIL: DEMO_EMAIL,
  JIRA_API_TOKEN: 'pretend-token',
  JIRA_PROJECT_KEY: 'APP',
  TEAM_NAME: 'Customer app',
  DATABASE_URL: 'pglite:.data',
  APP_SECRET: 'pretend-secret-for-the-demo',
  DISABLE_SCHEDULER: 'true',
  LOG_LEVEL: process.env.LOG_LEVEL ?? 'warn',
});

const site = demoSite();
await run({ createJira: (options) => clientForCredential(site, options) });

const api = `http://localhost:${process.env.PORT ?? 3000}/api/v1`;
async function send(method: string, path: string, body?: unknown): Promise<void> {
  const answer = await fetch(api + path, {
    method,
    ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  if (!answer.ok) throw new Error(`${method} ${path}: ${answer.status} ${await answer.text()}`);
}

const { asha, ben, chitra, daniel } = PEOPLE;
await send('POST', '/sync/refresh?full=true');
await send('PUT', '/team/core', {
  members: [
    { accountId: asha.accountId, job: 'developer', color: 'blue' },
    { accountId: ben.accountId, job: 'developer', color: 'orange' },
    { accountId: daniel.accountId, job: 'qa', color: 'teal' },
    { accountId: chitra.accountId, job: 'lead', color: 'plum' },
  ],
});
// The lead mostly leads.
await send('PUT', `/team/members/${chitra.accountId}`, { dailyTargetMinutes: 120 });
await send('PUT', '/confluence/settings', { spaceId: '100', parentPageId: '124' });
await send('PUT', '/team/time-off', { accountId: ben.accountId, from: daysFromToday(3), to: daysFromToday(4), kind: 'leave', reason: 'Family visit' });
await send('PUT', '/team/time-off', { accountId: daniel.accountId, from: daysFromToday(1), to: daysFromToday(1), kind: 'half', reason: 'Dentist' });
await send('PUT', '/me/workday/usual', { windows: [{ start: '09:30', end: '13:00' }, { start: '14:00', end: '18:30' }], notify: false });
// Logging meetings starts switched off, as it does for everyone.
await send('PUT', '/me/meetings', { file: { name: 'calendar.ics', data: Buffer.from(demoCalendar()).toString('base64') } });
await send('POST', '/onboarding/finish');

console.log('\nThe demo is ready: http://localhost:5180\nEverything in it is made up, and nothing you do there reaches a real Jira. Ctrl+C stops it.\n');
