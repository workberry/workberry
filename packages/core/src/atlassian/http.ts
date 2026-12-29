/**
 * Minimal Atlassian Cloud HTTP client: Basic auth with an account API token, a concurrency
 * limiter, and retry with back-off on 429 / 5xx. A 5xx on a POST that creates something is not
 * retried: the first attempt may have gone through. Runs on a server and on a phone alike.
 *
 * `siteUrl` is either the site (`https://<site>.atlassian.net`, unscoped tokens) or the
 * gateway form for scoped tokens (`https://api.atlassian.com/ex/jira/<cloudId>`); every path
 * is appended to it unchanged, so both work.
 */

export interface AtlassianBasicAuth {
  kind: 'basic';
  email: string;
  apiToken: string;
}

/**
 * OAuth 2.0 (3LO) bearer. `getToken` runs before every request so the owner can refresh an
 * expiring access token; the client never caches it.
 */
export interface AtlassianBearerAuth {
  kind: 'bearer';
  getToken: () => string | Promise<string>;
}

export type AtlassianAuth = AtlassianBasicAuth | AtlassianBearerAuth;

export interface RequestInfo {
  method: HttpMethod;
  url: string;
  status: number;
  attempt: number;
  ms: number;
}

export interface AtlassianHttpOptions {
  siteUrl: string;
  auth: AtlassianAuth;
  /** Max in-flight requests. Default 5 — comfortably under Jira Cloud's rate limits. */
  concurrency?: number;
  /** Retries on 429 / 5xx before giving up. Default 4. */
  maxRetries?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  onRequest?: (info: RequestInfo) => void;
}

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE';

export interface RequestOptions {
  query?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
  /** Set on a POST that only reads (searches, lookups), so it may be repeated after a 5xx. */
  readOnly?: boolean;
}

export interface AtlassianHttp {
  readonly siteUrl: string;
  readonly stats: { requests: number; retries: number };
  request<T>(method: HttpMethod, path: string, options?: RequestOptions): Promise<T>;
}

export class AtlassianHttpError extends Error {
  constructor(
    readonly status: number,
    readonly method: HttpMethod,
    readonly url: string,
    readonly responseBody: string,
  ) {
    super(
      `${method} ${url} -> HTTP ${status}${responseBody ? `: ${responseBody.slice(0, 300)}` : ''}`,
    );
    this.name = 'AtlassianHttpError';
  }
}

/**
 * True when a failed write may still have gone through: Jira broke while answering, or the
 * connection dropped. A 4xx is a plain refusal.
 */
export function isOutcomeUnknown(error: unknown): boolean {
  if (error instanceof AtlassianHttpError) return error.status >= 500;
  return error instanceof TypeError; // what `fetch` throws when the connection fails
}

/** The human-readable message inside a Jira error body. */
export function jiraErrorMessage(error: unknown): string {
  if (error instanceof AtlassianHttpError) {
    try {
      const body = JSON.parse(error.responseBody) as {
        errorMessages?: string[];
        errors?: Record<string, string>;
        message?: string;
      };
      const messages = [...(body.errorMessages ?? []), ...Object.values(body.errors ?? {})];
      if (body.message) messages.push(body.message);
      if (messages.length) return messages.join('; ');
    } catch {
      // not JSON
    }
    return `Jira returned HTTP ${error.status}`;
  }
  if (error instanceof TypeError && error.message === 'fetch failed') return 'could not be reached; check the connection';
  return error instanceof Error ? error.message : String(error);
}

/** Runs at most `max` tasks at once; the rest queue in FIFO order. */
export function createLimiter(max: number): <T>(task: () => Promise<T>) => Promise<T> {
  if (!Number.isInteger(max) || max < 1) throw new Error('limiter max must be a positive integer');
  let active = 0;
  const queue: Array<() => void> = [];
  const release = () => {
    active -= 1;
    queue.shift()?.();
  };
  return <T>(task: () => Promise<T>) =>
    new Promise<T>((resolve, reject) => {
      const run = () => {
        active += 1;
        task().then(
          (value) => {
            release();
            resolve(value);
          },
          (error: unknown) => {
            release();
            reject(error instanceof Error ? error : new Error(String(error)));
          },
        );
      };
      if (active < max) run();
      else queue.push(run);
    });
}

/** UTF-8 text as base64; `btoa` alone only takes Latin letters. */
function base64(text: string): string {
  return btoa(String.fromCharCode(...new TextEncoder().encode(text)));
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function createAtlassianHttp(options: AtlassianHttpOptions): AtlassianHttp {
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? defaultSleep;
  const maxRetries = options.maxRetries ?? 4;
  const limit = createLimiter(options.concurrency ?? 5);
  const siteUrl = options.siteUrl.replace(/\/+$/, '');
  const stats = { requests: 0, retries: 0 };
  const auth = options.auth;
  const authorization =
    auth.kind === 'basic'
      ? async () => `Basic ${base64(`${auth.email}:${auth.apiToken}`)}`
      : async () => `Bearer ${await auth.getToken()}`;

  async function request<T>(
    method: HttpMethod,
    path: string,
    requestOptions: RequestOptions = {},
  ): Promise<T> {
    const url = new URL(siteUrl + path);
    for (const [key, value] of Object.entries(requestOptions.query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    const hasBody = requestOptions.body !== undefined;
    const repeatable = method !== 'POST' || requestOptions.readOnly === true;
    const headers: Record<string, string> = {
      Authorization: await authorization(),
      Accept: 'application/json',
    };
    if (hasBody) headers['Content-Type'] = 'application/json';
    const init: RequestInit = { method, headers };
    if (hasBody) init.body = JSON.stringify(requestOptions.body);

    return limit(async () => {
      for (let attempt = 0; ; attempt += 1) {
        const startedAt = Date.now();
        stats.requests += 1;
        const response = await fetchImpl(url, init);
        options.onRequest?.({
          method,
          url: url.toString(),
          status: response.status,
          attempt,
          ms: Date.now() - startedAt,
        });

        if (response.ok) {
          if (response.status === 204) return undefined as T;
          const text = await response.text();
          return (text ? JSON.parse(text) : undefined) as T;
        }

        // 429 means Jira did not start on the request; after a 5xx only a repeatable one is safe.
        const retryable = response.status === 429 || (response.status >= 500 && repeatable);
        if (retryable && attempt < maxRetries) {
          stats.retries += 1;
          await response.text().catch(() => '');
          const retryAfterSeconds = Number(response.headers.get('retry-after'));
          const delayMs =
            Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
              ? retryAfterSeconds * 1000
              : Math.min(500 * 2 ** attempt, 10_000);
          await sleep(delayMs);
          continue;
        }

        const errorBody = await response.text().catch(() => '');
        throw new AtlassianHttpError(response.status, method, url.toString(), errorBody);
      }
    });
  }

  return { siteUrl, stats, request };
}
