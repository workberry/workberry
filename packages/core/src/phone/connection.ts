/** Reaching Jira from a phone: which address is allowed, and a client that never guesses about a lost answer. */
import { AtlassianHttpError, createAtlassianHttp, jiraErrorMessage, type AtlassianHttp } from '../atlassian/http';

/** No answer came: no internet, or the connection dropped or took too long. */
export class JiraUnreachable extends TypeError {
  constructor(message = 'Jira could not be reached. Check the internet connection and try again.') {
    super(message);
    this.name = 'JiraUnreachable';
  }
}

/** Something to tell the person as it stands. */
export class PhoneError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PhoneError';
  }
}

export interface JiraLogin {
  siteUrl: string;
  email: string;
  apiToken: string;
}

/**
 * The address of a Jira Cloud site, from however someone writes it, or null. The token goes to this
 * address, so nothing but Atlassian's own domain over https is taken; `allowLocal` is for a pretend
 * Jira on the developer's own computer.
 */
export function jiraSite(text: string, allowLocal = false): string | null {
  const typed = text.trim().toLowerCase();
  if (allowLocal && /^http:\/\/(localhost|127\.0\.0\.1|10\.0\.2\.2):\d{1,5}\/?$/.test(typed)) return typed.replace(/\/$/, '');
  const host = /^(?:https:\/\/)?([a-z0-9][a-z0-9.-]*)(?:[/?#].*)?$/.exec(typed)?.[1];
  if (!host) return null;
  const name = /^([a-z0-9](?:[a-z0-9-]*[a-z0-9])?)(?:\.atlassian\.net)?$/.exec(host)?.[1];
  return name ? `https://${name}.atlassian.net` : null;
}

const TIMEOUT_MS = 30_000;

export function createPhoneJira(login: JiraLogin, options: { fetchImpl?: typeof fetch; timeoutMs?: number; sleep?: (ms: number) => Promise<void> } = {}): AtlassianHttp {
  const { fetchImpl = fetch, timeoutMs = TIMEOUT_MS, sleep } = options;
  const send = async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), timeoutMs);
    try {
      const response = await fetchImpl(String(url), {
        ...init,
        // Only the token says who is asking; a cookie left by another account must not.
        credentials: 'omit',
        cache: 'no-store',
        headers: { ...(init?.headers as Record<string, string>), 'X-Atlassian-Token': 'no-check' },
        signal: stop.signal,
      });
      // Read here, so an answer that breaks off halfway counts as no answer.
      const text = await response.text();
      return { ok: response.ok, status: response.status, headers: response.headers, text: async () => text } as Response;
    } catch {
      // Every phone words this its own way, and some words repeat the address asked for.
      throw new JiraUnreachable();
    } finally {
      clearTimeout(timer);
    }
  };
  return createAtlassianHttp({
    siteUrl: login.siteUrl,
    auth: { kind: 'basic', email: login.email, apiToken: login.apiToken },
    maxRetries: 2,
    fetchImpl: send as typeof fetch,
    ...(sleep ? { sleep } : {}),
  });
}

/** Whether Jira does not accept the token (any more). */
export const isRefused = (error: unknown): boolean => error instanceof AtlassianHttpError && error.status === 401;

/** What went wrong with Jira, in words for the person holding the phone. */
export function phoneErrorMessage(error: unknown): string {
  if (!(error instanceof AtlassianHttpError)) return error instanceof SyntaxError ? 'Jira sent something Workberry cannot read. Try again in a moment.' : jiraErrorMessage(error);
  if (error.status === 401) return 'Jira does not accept this token. It may have expired or been cancelled.';
  if (error.status === 429) return 'Jira is asking for a pause. Try again in a minute.';
  if (error.status >= 500) return 'Jira has a problem right now. Try again in a moment.';
  return `Jira: ${jiraErrorMessage(error)}`;
}
