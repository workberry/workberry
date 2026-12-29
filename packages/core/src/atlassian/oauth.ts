/**
 * Atlassian OAuth 2.0 (3LO) for Jira and Confluence Cloud. These endpoints live on
 * auth.atlassian.com / api.atlassian.com, not on the site, so they bypass `AtlassianHttp`.
 * Access tokens last an hour; `offline_access` yields a rotating refresh token.
 */

export const JIRA_SCOPES = ['read:jira-work', 'write:jira-work', 'read:jira-user', 'offline_access'] as const;
export const CONFLUENCE_SCOPES = ['read:confluence-content.all', 'write:confluence-content', 'search:confluence'] as const;

export interface OAuthClient {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  scopes?: readonly string[];
  fetchImpl?: typeof fetch;
}

export interface OAuthTokens {
  accessToken: string;
  refreshToken: string | null;
  /** Seconds until the access token expires. */
  expiresIn: number;
  scope: string;
}

export interface AccessibleResource {
  /** The cloudId used in `https://api.atlassian.com/ex/jira/<cloudId>`. */
  id: string;
  /** The site, e.g. `https://your-company.atlassian.net`. */
  url: string;
  name: string;
  scopes: string[];
  avatarUrl?: string;
}

export class OAuthError extends Error {
  constructor(
    readonly status: number,
    readonly body: string,
  ) {
    super(`Atlassian OAuth failed with HTTP ${status}${body ? `: ${body.slice(0, 300)}` : ''}`);
    this.name = 'OAuthError';
  }
}

/** Where to send the browser; `state` ties the callback to the session that started it. */
export function authorizeUrl(client: OAuthClient, state: string): string {
  const url = new URL('https://auth.atlassian.com/authorize');
  url.searchParams.set('audience', 'api.atlassian.com');
  url.searchParams.set('client_id', client.clientId);
  url.searchParams.set('scope', (client.scopes ?? JIRA_SCOPES).join(' '));
  url.searchParams.set('redirect_uri', client.redirectUri);
  url.searchParams.set('state', state);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('prompt', 'consent');
  return url.toString();
}

interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  scope?: string;
}

async function tokenRequest(client: OAuthClient, body: Record<string, string>): Promise<OAuthTokens> {
  const fetchImpl = client.fetchImpl ?? fetch;
  const response = await fetchImpl('https://auth.atlassian.com/oauth/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ client_id: client.clientId, client_secret: client.clientSecret, ...body }),
  });
  if (!response.ok) throw new OAuthError(response.status, await response.text().catch(() => ''));
  const json = (await response.json()) as TokenResponse;
  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token ?? null,
    expiresIn: json.expires_in,
    scope: json.scope ?? '',
  };
}

export function exchangeCode(client: OAuthClient, code: string): Promise<OAuthTokens> {
  return tokenRequest(client, { grant_type: 'authorization_code', code, redirect_uri: client.redirectUri });
}

/** Atlassian rotates refresh tokens: store the one that comes back, the old one is dead. */
export function refreshAccessToken(client: OAuthClient, refreshToken: string): Promise<OAuthTokens> {
  return tokenRequest(client, { grant_type: 'refresh_token', refresh_token: refreshToken });
}

/** The sites this token can reach; a person with several sites gets several entries. */
export async function accessibleResources(accessToken: string, fetchImpl: typeof fetch = fetch): Promise<AccessibleResource[]> {
  const response = await fetchImpl('https://api.atlassian.com/oauth/token/accessible-resources', {
    headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' },
  });
  if (!response.ok) throw new OAuthError(response.status, await response.text().catch(() => ''));
  return (await response.json()) as AccessibleResource[];
}

/** Base URL for `AtlassianHttp` when the credential is an OAuth token (gateway form). */
export function gatewayUrl(cloudId: string, product: 'jira' | 'confluence' = 'jira'): string {
  return `https://api.atlassian.com/ex/${product}/${cloudId}`;
}

/** Normalises a site URL for comparison: scheme + host, lower-case, no trailing slash. */
export function normalizeSiteUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.host}`.toLowerCase();
  } catch {
    return url.replace(/\/+$/, '').toLowerCase();
  }
}
