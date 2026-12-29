/**
 * Writes the OpenAPI document to packages/api-client/openapi.json without a database or Jira:
 * the routes are registered against stubs and never called.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { buildApp } from '../src/app';
import type { Env } from '../src/config/env';

const env: Env = {
  NODE_ENV: 'test',
  PORT: 0,
  HOST: '127.0.0.1',
  LOG_LEVEL: 'silent',
  JIRA_SITE_URL: 'https://example.atlassian.net',
  JIRA_EMAIL: 'spec@example.test',
  JIRA_API_TOKEN: 'not-a-real-token',
  TEAM_NAME: 'spec',
  TEAM_TIMEZONE: 'UTC',
  GITHUB_BASE_BRANCH: 'main',
  DAILY_TARGET_MINUTES: 360,
  DATABASE_URL: 'pglite:',
  SYNC_INTERVAL_MS: 60_000,
  DISABLE_SCHEDULER: true,
  SESSION_DAYS: 30,
  MOBILE_SCHEME: 'workberry',
};

const { app } = await buildApp({
  env,
  db: {} as never,
  jira: { siteUrl: env.JIRA_SITE_URL, stats: { requests: 0, retries: 0 }, request: async () => undefined as never },
  currentUserId: 'spec',
  logger: false,
});
await app.ready();
const spec = app.swagger();
await app.close();

const target = fileURLToPath(new URL('../../../packages/api-client/openapi.json', import.meta.url));
await mkdir(new URL('../../../packages/api-client/', import.meta.url), { recursive: true });
await writeFile(target, JSON.stringify(spec, null, 2) + '\n');
process.stdout.write(`wrote ${target} (${Object.keys((spec as { paths: object }).paths).length} paths)\n`);
