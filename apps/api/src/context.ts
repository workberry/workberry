import type { AtlassianHttp, AtlassianHttpOptions } from '@workberry/core';
import type { Db } from '@workberry/db';
import type { FastifyBaseLogger } from 'fastify';
import type { Env } from './config/env';
import type { Encryptor } from './services/crypto';

/**
 * Process-wide state, built once in `server.ts` (assembled by hand in tests). Nothing here knows
 * who is asking: see `AppContext` for that.
 */
export interface AppCore {
  env: Env;
  db: Db;
  log: FastifyBaseLogger;
  /** Injectable clock so tests can pin "today". */
  now: () => Date;
  /** AES-256-GCM over `APP_SECRET`; null when unset, which disables sign-in. */
  secrets: Encryptor | null;
  /** Single-user token mode (`JIRA_EMAIL` + `JIRA_API_TOKEN`): the env credential and its owner. */
  envJira: AtlassianHttp | null;
  envUserId: string | null;
  /** Builds a client for a stored credential; tests hand back fakes. */
  createJira: (options: AtlassianHttpOptions) => AtlassianHttp;
  /** One client per connection id, so a credential shares one limiter and one token refresh. */
  clients: Map<string, AtlassianHttp>;
  /** For the OAuth token endpoints, which are not on the site; injectable for tests. */
  fetchImpl: typeof fetch;
  /** Downloads a calendar feed someone linked; injectable for tests. */
  fetchCalendar: (url: URL) => Promise<string>;
}

/**
 * Everything a service needs for one request or one background run: the core plus who is acting,
 * in which team, with which Atlassian credential. Services only ever see this type.
 */
export interface AppContext extends AppCore {
  jira: AtlassianHttp;
  teamId: string;
  /** Atlassian accountId of the acting user; writes to Jira are made with their credential. */
  currentUserId: string;
}

export const DEFAULT_TEAM_ID = 'default';

export function contextFor(core: AppCore, parts: { jira: AtlassianHttp; teamId: string; userId: string }): AppContext {
  return { ...core, jira: parts.jira, teamId: parts.teamId, currentUserId: parts.userId };
}
