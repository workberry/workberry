/**
 * Per-user Atlassian credentials. A user has at most one connection: an API token
 * (email + token, Basic auth against the site) or an OAuth 3LO grant (bearer against the
 * api.atlassian.com gateway, refreshed here when it is about to expire). Secrets are stored as
 * AES-256-GCM ciphertext and decrypted only to build an HTTP client.
 */
import { gatewayUrl, normalizeSiteUrl, refreshAccessToken, type AtlassianHttp, type OAuthClient } from '@workberry/core';
import { jiraConnections, teams, users } from '@workberry/db';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { contextFor, type AppContext, type AppCore } from '../context';
import { HttpError } from './errors';

export interface TokenCredential {
  kind: 'token';
  siteUrl: string;
  email: string;
  apiToken: string;
}

export interface OAuthCredential {
  kind: 'oauth';
  siteUrl: string;
  cloudId: string;
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date;
  scopes: string;
}

export type Credential = TokenCredential | OAuthCredential;

const REFRESH_AHEAD_MS = 2 * 60_000;

export function requireSecrets(core: AppCore) {
  if (!core.secrets) throw new HttpError(503, 'Sign-in is not enabled: set APP_SECRET on the API');
  return core.secrets;
}

export function oauthClient(core: AppCore): OAuthClient | null {
  const { ATLASSIAN_CLIENT_ID: id, ATLASSIAN_CLIENT_SECRET: secret, PUBLIC_URL } = core.env;
  if (!id || !secret) return null;
  const base = (PUBLIC_URL ?? `http://localhost:${core.env.PORT}`).replace(/\/+$/, '');
  return { clientId: id, clientSecret: secret, redirectUri: `${base}/api/v1/auth/atlassian/callback`, fetchImpl: core.fetchImpl };
}

/** Replaces the user's credential; the old client (if any) is dropped from the cache. */
export async function saveCredential(core: AppCore, userId: string, credential: Credential): Promise<string> {
  const secrets = requireSecrets(core);
  const [existing] = await core.db.select({ id: jiraConnections.id }).from(jiraConnections).where(eq(jiraConnections.userId, userId));
  if (existing) {
    core.clients.delete(existing.id);
    await core.db.delete(jiraConnections).where(eq(jiraConnections.id, existing.id));
  }
  const id = randomUUID();
  const row =
    credential.kind === 'token'
      ? {
          id,
          userId,
          siteUrl: normalizeSiteUrl(credential.siteUrl),
          authType: 'token',
          loginEnc: secrets.encrypt(credential.email),
          accessTokenEnc: secrets.encrypt(credential.apiToken),
          createdAt: core.now(),
        }
      : {
          id,
          userId,
          siteUrl: normalizeSiteUrl(credential.siteUrl),
          cloudId: credential.cloudId,
          authType: 'oauth',
          accessTokenEnc: secrets.encrypt(credential.accessToken),
          refreshTokenEnc: credential.refreshToken ? secrets.encrypt(credential.refreshToken) : null,
          expiresAt: credential.expiresAt,
          scopes: credential.scopes,
          createdAt: core.now(),
        };
  await core.db.insert(jiraConnections).values(row);
  return id;
}

export async function deleteCredential(core: AppCore, userId: string): Promise<void> {
  const [existing] = await core.db.select({ id: jiraConnections.id }).from(jiraConnections).where(eq(jiraConnections.userId, userId));
  if (!existing) return;
  core.clients.delete(existing.id);
  await core.db.delete(jiraConnections).where(eq(jiraConnections.id, existing.id));
}

export interface ConnectionInfo {
  type: 'token' | 'oauth' | 'env' | 'none';
  siteUrl: string;
  createdAt: string | null;
  expiresAt: string | null;
}

export async function connectionInfo(core: AppCore, userId: string): Promise<ConnectionInfo> {
  const [row] = await core.db.select().from(jiraConnections).where(eq(jiraConnections.userId, userId));
  if (row) {
    return {
      type: row.authType as 'token' | 'oauth',
      siteUrl: row.siteUrl,
      createdAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt?.toISOString() ?? null,
    };
  }
  if (core.envJira && userId === core.envUserId) {
    return { type: 'env', siteUrl: normalizeSiteUrl(core.env.JIRA_SITE_URL), createdAt: null, expiresAt: null };
  }
  return { type: 'none', siteUrl: normalizeSiteUrl(core.env.JIRA_SITE_URL), createdAt: null, expiresAt: null };
}

function buildClient(core: AppCore, row: typeof jiraConnections.$inferSelect): AtlassianHttp {
  const secrets = requireSecrets(core);
  if (row.authType === 'token') {
    if (!row.loginEnc || !row.accessTokenEnc) throw new HttpError(503, 'Stored credential is incomplete; sign in again');
    return core.createJira({
      siteUrl: row.siteUrl,
      auth: { kind: 'basic', email: secrets.decrypt(row.loginEnc), apiToken: secrets.decrypt(row.accessTokenEnc) },
    });
  }
  if (!row.cloudId || !row.accessTokenEnc) throw new HttpError(503, 'Stored credential is incomplete; sign in again');
  let accessToken = secrets.decrypt(row.accessTokenEnc);
  let refreshToken = row.refreshTokenEnc ? secrets.decrypt(row.refreshTokenEnc) : null;
  let expiresAt = row.expiresAt ?? new Date(0);
  let refreshing: Promise<string> | null = null;

  const refresh = async (): Promise<string> => {
    const client = oauthClient(core);
    if (!client || !refreshToken) throw new HttpError(401, 'Atlassian access has expired; sign in again');
    const tokens = await refreshAccessToken(client, refreshToken);
    accessToken = tokens.accessToken;
    refreshToken = tokens.refreshToken ?? refreshToken;
    expiresAt = new Date(core.now().getTime() + tokens.expiresIn * 1000);
    await core.db
      .update(jiraConnections)
      .set({
        accessTokenEnc: secrets.encrypt(accessToken),
        refreshTokenEnc: refreshToken ? secrets.encrypt(refreshToken) : null,
        expiresAt,
      })
      .where(eq(jiraConnections.id, row.id));
    return accessToken;
  };

  return core.createJira({
    siteUrl: gatewayUrl(row.cloudId),
    auth: {
      kind: 'bearer',
      getToken: async () => {
        if (expiresAt.getTime() - core.now().getTime() > REFRESH_AHEAD_MS) return accessToken;
        refreshing ??= refresh().finally(() => {
          refreshing = null;
        });
        return refreshing;
      },
    },
  });
}

/** The client for a person's own credential, or the env credential for its owner; null otherwise. */
export async function jiraForUser(core: AppCore, userId: string): Promise<AtlassianHttp | null> {
  const [row] = await core.db.select().from(jiraConnections).where(eq(jiraConnections.userId, userId));
  if (!row) return core.envJira && userId === core.envUserId ? core.envJira : null;
  let client = core.clients.get(row.id);
  if (!client) {
    client = buildClient(core, row);
    core.clients.set(row.id, client);
  }
  return client;
}

/** Context for a background run (sync, webhooks, reminders) on behalf of a team. */
export async function teamContext(core: AppCore, teamId: string): Promise<AppContext> {
  const [team] = await core.db.select().from(teams).where(eq(teams.id, teamId));
  if (!team) throw new HttpError(404, `Team ${teamId} not found`);
  const userId = team.syncUserId ?? core.envUserId;
  const jira = userId ? await jiraForUser(core, userId) : null;
  if (!userId || !jira) {
    throw new HttpError(503, `Team ${team.name} has no Atlassian credential to sync with; a lead must sign in`);
  }
  return contextFor(core, { jira, teamId, userId });
}

/** Every team in creation order; the scheduler walks this list. */
export async function listAllTeams(core: AppCore) {
  return core.db.select().from(teams).orderBy(teams.createdAt);
}

export async function userExists(core: AppCore, userId: string): Promise<boolean> {
  const [row] = await core.db.select({ id: users.id }).from(users).where(eq(users.id, userId));
  return Boolean(row);
}
