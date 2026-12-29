/**
 * App sign-in. Two ways in, both ending in a session:
 *  - Atlassian API token: the person pastes email + token; we verify it against `/myself`.
 *  - Atlassian OAuth 2.0 (3LO) when ATLASSIAN_CLIENT_ID/SECRET are set: redirect, callback, exchange.
 * Sessions are random tokens, stored hashed; the web keeps one in an HttpOnly cookie, mobile sends
 * it as a bearer. In token mode, requests without a session can act as the env token owner.
 */
import {
  accessibleResources,
  authorizeUrl,
  exchangeCode,
  gatewayUrl,
  getMyself,
  normalizeSiteUrl,
  AtlassianHttpError,
  JIRA_SCOPES,
  type JiraUser,
} from '@workberry/core';
import { sessions, teamMembers, teams, users } from '@workberry/db';
import { and, asc, eq, gt, isNull } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { envUserAllowed } from '../config/env';
import { DEFAULT_TEAM_ID, type AppCore } from '../context';
import { jiraForUser, oauthClient, requireSecrets, saveCredential } from './connections';
import { hashToken, randomToken } from './crypto';
import { HttpError, badRequest, forbidden } from './errors';

export const SESSION_COOKIE = 'workberry_session';
export const OAUTH_COOKIE = 'workberry_oauth';

export type SessionKind = 'cookie' | 'bearer';

export interface AuthInfo {
  userId: string;
  /** Null when the person has not joined or created a team yet. */
  teamId: string | null;
  sessionId: string | null;
  kind: SessionKind | 'env';
}

export interface SignedIn {
  token: string;
  sessionId: string;
  userId: string;
  teamId: string | null;
  expiresAt: Date;
}

function sessionExpiry(core: AppCore): Date {
  return new Date(core.now().getTime() + core.env.SESSION_DAYS * 86_400_000);
}

/** Teams the person belongs to, oldest first; the first becomes the session's team. */
export async function teamsOf(core: AppCore, userId: string) {
  return core.db
    .select({ id: teams.id, name: teams.name, projectKey: teams.projectKey, role: teamMembers.role, createdAt: teams.createdAt })
    .from(teamMembers)
    .innerJoin(teams, eq(teams.id, teamMembers.teamId))
    .where(eq(teamMembers.userId, userId))
    .orderBy(asc(teams.createdAt));
}

export async function createSession(core: AppCore, input: { userId: string; kind: SessionKind; userAgent?: string | undefined; teamId?: string | null }): Promise<SignedIn> {
  const token = randomToken();
  const id = randomUUID();
  const expiresAt = sessionExpiry(core);
  const teamId = input.teamId !== undefined ? input.teamId : ((await teamsOf(core, input.userId))[0]?.id ?? null);
  await core.db.insert(sessions).values({
    id,
    tokenHash: hashToken(token),
    userId: input.userId,
    teamId,
    kind: input.kind,
    userAgent: input.userAgent?.slice(0, 200) ?? null,
    createdAt: core.now(),
    lastSeenAt: core.now(),
    expiresAt,
  });
  return { token, sessionId: id, userId: input.userId, teamId, expiresAt };
}

export async function resolveSession(core: AppCore, token: string): Promise<AuthInfo | null> {
  const [row] = await core.db
    .select()
    .from(sessions)
    .where(and(eq(sessions.tokenHash, hashToken(token)), gt(sessions.expiresAt, core.now())));
  if (!row) return null;
  if (core.now().getTime() - row.lastSeenAt.getTime() > 5 * 60_000) {
    await core.db.update(sessions).set({ lastSeenAt: core.now() }).where(eq(sessions.id, row.id));
  }
  return { userId: row.userId, teamId: row.teamId, sessionId: row.id, kind: row.kind as SessionKind };
}

export async function revokeSession(core: AppCore, sessionId: string): Promise<void> {
  await core.db.delete(sessions).where(eq(sessions.id, sessionId));
}

export async function revokeAllSessions(core: AppCore, userId: string): Promise<number> {
  const gone = await core.db.delete(sessions).where(eq(sessions.userId, userId)).returning({ id: sessions.id });
  return gone.length;
}

/** Moves a session into another team the person belongs to. */
export async function switchSessionTeam(core: AppCore, sessionId: string, userId: string, teamId: string): Promise<void> {
  const member = (await teamsOf(core, userId)).find((t) => t.id === teamId);
  if (!member) throw forbidden('You are not a member of that team');
  await core.db.update(sessions).set({ teamId }).where(eq(sessions.id, sessionId));
}

/** Sessions of a person that have no team yet adopt the one they just created or joined. */
export async function adoptTeam(core: AppCore, userId: string, teamId: string): Promise<void> {
  await core.db.update(sessions).set({ teamId }).where(and(eq(sessions.userId, userId), isNull(sessions.teamId)));
}

/** The env token owner when allowed, else null. They work in the team from env, else in their first. */
export async function envAuth(core: AppCore): Promise<AuthInfo | null> {
  if (!core.envUserId || !envUserAllowed(core.env)) return null;
  const mine = await teamsOf(core, core.envUserId);
  const team = mine.find((t) => t.id === DEFAULT_TEAM_ID) ?? mine[0];
  return { userId: core.envUserId, teamId: team?.id ?? null, sessionId: null, kind: 'env' };
}

async function upsertUser(core: AppCore, me: JiraUser): Promise<void> {
  await core.db
    .insert(users)
    .values({
      id: me.accountId,
      displayName: me.displayName,
      emailAddress: me.emailAddress ?? null,
      avatarUrl: me.avatarUrls?.['48x48'] ?? null,
      timeZone: me.timeZone ?? null,
    })
    .onConflictDoUpdate({
      target: users.id,
      set: { displayName: me.displayName, emailAddress: me.emailAddress ?? null, avatarUrl: me.avatarUrls?.['48x48'] ?? null },
    });
}

function assertDeploymentSite(core: AppCore, siteUrl: string): string {
  const wanted = normalizeSiteUrl(core.env.JIRA_SITE_URL);
  const given = normalizeSiteUrl(siteUrl);
  if (given !== wanted) throw badRequest(`This Workberry serves ${wanted}; sign in with an account on that site`);
  return wanted;
}

export interface TokenSignInInput {
  siteUrl?: string | undefined;
  email: string;
  apiToken: string;
  kind: SessionKind;
  userAgent?: string | undefined;
}

/** Fallback: email + API token, verified against `/myself` before anything is stored. */
export async function signInWithToken(core: AppCore, input: TokenSignInInput): Promise<SignedIn & { me: JiraUser }> {
  requireSecrets(core);
  const siteUrl = assertDeploymentSite(core, input.siteUrl ?? core.env.JIRA_SITE_URL);
  const email = input.email.trim();
  const apiToken = input.apiToken.trim();
  if (!email.includes('@')) throw badRequest('Enter the email address of your Atlassian account');
  if (apiToken.length < 10) throw badRequest('That does not look like an Atlassian API token');
  const probe = core.createJira({ siteUrl, auth: { kind: 'basic', email, apiToken } });
  let me: JiraUser;
  try {
    me = await getMyself(probe);
  } catch (error) {
    if (error instanceof AtlassianHttpError && (error.status === 401 || error.status === 403)) {
      throw new HttpError(401, 'Atlassian rejected that email and token');
    }
    throw error;
  }
  await upsertUser(core, me);
  await saveCredential(core, me.accountId, { kind: 'token', siteUrl, email, apiToken });
  const session = await createSession(core, { userId: me.accountId, kind: input.kind, userAgent: input.userAgent });
  return { ...session, me };
}

/**
 * Single-user mode on a client that needs a session (the phone): a session for the env token owner.
 * Adds nothing the mode does not already allow, since such a server serves that person to anyone.
 */
export async function signInAsEnvUser(core: AppCore, input: { kind: SessionKind; userAgent?: string | undefined }): Promise<SignedIn & { displayName: string }> {
  const env = await envAuth(core);
  if (!env) throw new HttpError(404, 'This server has no single-user token; sign in with your own Atlassian account');
  const [user] = await core.db.select({ displayName: users.displayName }).from(users).where(eq(users.id, env.userId));
  const session = await createSession(core, { userId: env.userId, kind: input.kind, userAgent: input.userAgent, teamId: env.teamId });
  return { ...session, displayName: user?.displayName ?? env.userId };
}

export interface OAuthStart {
  url: string;
  /** Opaque value the callback must present; the web keeps it in a short-lived cookie. */
  state: string;
  client: 'web' | 'mobile';
  returnTo: string;
}

export function startOAuth(core: AppCore, input: { client: 'web' | 'mobile'; returnTo?: string | undefined }): OAuthStart {
  requireSecrets(core);
  const client = oauthClient(core);
  if (!client) throw new HttpError(503, 'Atlassian OAuth is not configured: set ATLASSIAN_CLIENT_ID and ATLASSIAN_CLIENT_SECRET');
  const state = randomToken(24);
  const returnTo = input.returnTo && /^\/[^/]/.test(input.returnTo) ? input.returnTo : '/';
  return { url: authorizeUrl({ ...client, scopes: JIRA_SCOPES }, state), state, client: input.client, returnTo };
}

/** Exchanges the code, picks the deployment's site among the account's sites, signs the person in. */
export async function finishOAuth(core: AppCore, input: { code: string; kind: SessionKind; userAgent?: string | undefined }): Promise<SignedIn & { me: JiraUser }> {
  const client = oauthClient(core);
  if (!client) throw new HttpError(503, 'Atlassian OAuth is not configured');
  const tokens = await exchangeCode(client, input.code);
  const resources = await accessibleResources(tokens.accessToken, core.fetchImpl);
  const wanted = normalizeSiteUrl(core.env.JIRA_SITE_URL);
  const site = resources.find((r) => normalizeSiteUrl(r.url) === wanted);
  if (!site) throw forbidden(`Your Atlassian account has no access to ${wanted}`);
  const probe = core.createJira({ siteUrl: gatewayUrl(site.id), auth: { kind: 'bearer', getToken: () => tokens.accessToken } });
  const me = await getMyself(probe);
  await upsertUser(core, me);
  await saveCredential(core, me.accountId, {
    kind: 'oauth',
    siteUrl: wanted,
    cloudId: site.id,
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    expiresAt: new Date(core.now().getTime() + tokens.expiresIn * 1000),
    scopes: tokens.scope,
  });
  const session = await createSession(core, { userId: me.accountId, kind: input.kind, userAgent: input.userAgent });
  return { ...session, me };
}

/** The acting user's Jira client; 401 when their credential is gone. */
export async function jiraForAuth(core: AppCore, auth: AuthInfo) {
  const jira = await jiraForUser(core, auth.userId);
  if (!jira) throw new HttpError(401, 'No Atlassian credential for this account; sign in again');
  return jira;
}

export interface AuthConfig {
  siteUrl: string;
  tokenSignIn: boolean;
  oauth: boolean;
  envUser: boolean;
}

export function authConfig(core: AppCore): AuthConfig {
  return {
    siteUrl: normalizeSiteUrl(core.env.JIRA_SITE_URL),
    tokenSignIn: core.secrets !== null,
    oauth: core.secrets !== null && oauthClient(core) !== null,
    envUser: core.envUserId !== null && envUserAllowed(core.env),
  };
}
