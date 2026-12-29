import { Type, type Static } from '@sinclair/typebox';
import { ownTimeZone } from '@workberry/core';
import envSchema from 'env-schema';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

const schema = Type.Object({
  NODE_ENV: Type.String({ default: 'development' }),
  PORT: Type.Number({ default: 3000, minimum: 1, maximum: 65535 }),
  /**
   * Which network this listens on. The default is this machine only: in single-user mode anyone who
   * can reach the API acts as the token owner. `0.0.0.0` opens it to the network.
   */
  HOST: Type.String({ default: 'localhost' }),
  LOG_LEVEL: Type.String({ default: 'info' }),
  /** The one Atlassian site this deployment serves; every sign-in must belong to it. */
  JIRA_SITE_URL: Type.String({ pattern: '^https://' }),
  /**
   * Single-user token mode: the token owner is signed in without a session and the
   * bootstrap team syncs with this credential. Leave both unset to run sign-in only.
   */
  JIRA_EMAIL: Type.Optional(Type.String({ minLength: 3 })),
  JIRA_API_TOKEN: Type.Optional(Type.String({ minLength: 10 })),
  /**
   * Optional, token mode only: creates the first team from this project at start, with the four
   * settings below. Without it the setup guide asks for them on screen.
   */
  JIRA_PROJECT_KEY: Type.Optional(Type.String({ minLength: 1 })),
  /** Optional: pin the board; otherwise the project's first board is used, one with sprints if there is one. */
  JIRA_BOARD_ID: Type.Optional(Type.Number()),
  TEAM_NAME: Type.String({ default: 'Team' }),
  TEAM_TIMEZONE: Type.String({ default: ownTimeZone() }),
  DAILY_TARGET_MINUTES: Type.Number({ default: 360, minimum: 60, maximum: 1440 }),
  /** `postgres://…` or `pglite:` / `pglite:<dir>`. */
  DATABASE_URL: Type.String({ minLength: 1 }),
  SYNC_INTERVAL_MS: Type.Number({ default: 5 * 60_000, minimum: 10_000 }),
  /** Set to 1 to run without the background sync loop (tests, one-off scripts). */
  DISABLE_SCHEDULER: Type.Boolean({ default: false }),
  /** Shared secret Jira must send as `?secret=` on `POST /api/v1/webhooks/jira`. */
  JIRA_WEBHOOK_SECRET: Type.Optional(Type.String({ minLength: 16 })),
  /** Where this API is reachable from outside, e.g. `https://workberry.example.com`. */
  PUBLIC_URL: Type.Optional(Type.String({ pattern: '^https?://' })),
  /** Where the web app lives when it is not served from PUBLIC_URL (OAuth redirects land there). */
  WEB_URL: Type.Optional(Type.String({ pattern: '^https?://' })),

  // ---- Work times --------------------------------------------------------------------------------
  /** The time clock page that Check in and Check out open, for teams that have not set their own. */
  TIME_CLOCK_URL: Type.Optional(Type.String({ pattern: '^https?://' })),

  // ---- Start work: branches on GitHub ------------------------------------------------------------
  /** `owner/name` of the repository branches are cut in. */
  GITHUB_REPO: Type.Optional(Type.String({ pattern: '^[A-Za-z0-9][A-Za-z0-9-]*/[A-Za-z0-9._-]+$' })),
  /** The branch new ones start from, unless the person picks another. */
  GITHUB_BASE_BRANCH: Type.String({ default: 'main', minLength: 1 }),
  /**
   * Token of the JIRA_* token owner, with "Contents: read and write" on GITHUB_REPO. Not called
   * GITHUB_TOKEN on purpose: one of those is often set in a shell for something else.
   */
  GITHUB_API_TOKEN: Type.Optional(Type.String({ minLength: 10 })),

  // ---- Sign-in --------------------------------------------------------------------------
  /** Encrypts stored Atlassian credentials (AES-256-GCM). Required for sign-in; 16+ characters. */
  APP_SECRET: Type.Optional(Type.String({ minLength: 16 })),
  /**
   * Requests with no session act as the `JIRA_*` token owner. Defaults to on outside production so
   * a local run keeps working; production must opt in.
   */
  ALLOW_ENV_USER: Type.Optional(Type.Boolean()),
  SESSION_DAYS: Type.Number({ default: 30, minimum: 1, maximum: 365 }),
  /** Atlassian OAuth 2.0 (3LO) app from developer.atlassian.com; both unset = token sign-in only. */
  ATLASSIAN_CLIENT_ID: Type.Optional(Type.String({ minLength: 1 })),
  ATLASSIAN_CLIENT_SECRET: Type.Optional(Type.String({ minLength: 1 })),
  /** Custom URL scheme the mobile app registers; the OAuth callback redirects there. */
  MOBILE_SCHEME: Type.String({ default: 'workberry' }),
});

export type Env = Static<typeof schema>;

export const SETTING_NAMES = Object.keys(schema.properties);

export const ENV_FILE = '.env';

/** A setting left empty counts as not set, so the example file can list them all. */
function filledIn(values: Record<string, string | undefined>): Record<string, string> {
  return Object.fromEntries(Object.entries(values).filter((entry): entry is [string, string] => Boolean(entry[1]?.trim())));
}

/**
 * Node reads `NAME= ` followed by a line break as if the next line were the value, so a stray space
 * would hand one secret over in place of another.
 */
const ONLY_BLANKS = /^([^=\n]*=)[ \t]+(?=\r?$)/gm;

/** The settings as written, unchecked. What the shell sets wins over the file, which may be missing. */
export function readSettings(file: string = ENV_FILE): Record<string, string> {
  let written: Record<string, string | undefined> = {};
  try {
    written = parseEnv(readFileSync(file, 'utf8').replace(ONLY_BLANKS, '$1'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  return { ...filledIn(written), ...filledIn(process.env) };
}

/** Reads `.env` from the working directory, validates, and fails on a bad value. */
export function loadEnv(overrides: Partial<Record<keyof Env, string>> = {}, file: string = ENV_FILE): Env {
  const env = envSchema<Env>({ schema, env: false, data: { ...readSettings(file), ...filledIn(overrides) } });
  if ((env.JIRA_EMAIL && !env.JIRA_API_TOKEN) || (!env.JIRA_EMAIL && env.JIRA_API_TOKEN)) {
    throw new Error('Set both JIRA_EMAIL and JIRA_API_TOKEN, or neither');
  }
  if ((env.ATLASSIAN_CLIENT_ID && !env.ATLASSIAN_CLIENT_SECRET) || (!env.ATLASSIAN_CLIENT_ID && env.ATLASSIAN_CLIENT_SECRET)) {
    throw new Error('Set both ATLASSIAN_CLIENT_ID and ATLASSIAN_CLIENT_SECRET, or neither');
  }
  if (env.GITHUB_API_TOKEN && !env.GITHUB_REPO) {
    throw new Error('GITHUB_REPO is required with GITHUB_API_TOKEN (it names the repository branches are cut in)');
  }
  return env;
}

/** Whether unauthenticated requests may act as the env token owner. */
export function envUserAllowed(env: Env): boolean {
  if (!env.JIRA_API_TOKEN) return false;
  return env.ALLOW_ENV_USER ?? env.NODE_ENV !== 'production';
}

const LOOPBACK = ['localhost', '127.0.0.1', '[::1]'];

/** Origins the web app is served from. The names of this machine are interchangeable. */
export function webOrigins(env: Env): Set<string> {
  const origins = new Set<string>();
  for (const configured of [env.PUBLIC_URL, env.WEB_URL, webUrl(env)]) {
    if (!configured) continue;
    const url = new URL(configured);
    origins.add(url.origin);
    if (!LOOPBACK.includes(url.hostname)) continue;
    for (const name of LOOPBACK) origins.add(`${url.protocol}//${name}${url.port ? `:${url.port}` : ''}`);
  }
  return origins;
}

/** Where the browser is sent after sign-in: WEB_URL, else PUBLIC_URL, else the local Vite port. */
export function webUrl(env: Env): string {
  return (env.WEB_URL ?? env.PUBLIC_URL ?? 'http://localhost:5180').replace(/\/+$/, '');
}
