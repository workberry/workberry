/**
 * Sending the punch to the company time clock, for clocks that take requests. The shapes here hold
 * no secrets: a secret is always written as `{{env:KEY}}` and read from the env file only when a
 * request is sent, and a fetched token exists only as `{{token}}`, kept in memory.
 */

export type ClockMethod = 'GET' | 'POST' | 'PUT';

export interface ClockHeader {
  name: string;
  value: string;
}

/** One request template; the url, header values and body may use the placeholders. */
export interface ClockRequest {
  method: ClockMethod;
  url: string;
  headers: ClockHeader[];
  body: string | null;
}

export type ClockAuth =
  /** The clock asks for nothing, or the templates carry it themselves. */
  | { kind: 'none' }
  /** A key in its own header, like `X-API-KEY`. */
  | { kind: 'apiKey'; header: string; envKey: string }
  /** `Authorization: Bearer <the env value>`, for tokens that do not expire. */
  | { kind: 'bearer'; envKey: string }
  /** `Cookie: <the env value>`, for clocks that only know browser sessions. */
  | { kind: 'cookie'; envKey: string }
  /**
   * A short-lived token fetched first: `request` is sent, `tokenPath` picks the token out of the
   * JSON answer (empty = the whole body), and the token serves as `{{token}}` for `lifetimeMinutes`.
   * Covers OAuth client credentials, sign-in endpoints that answer with a JWT, and the like.
   */
  | { kind: 'token'; request: ClockRequest; tokenPath: string; lifetimeMinutes: number };

export interface TimeClockConfig {
  /** `open`: the buttons open the clock page. `direct`: Workberry sends the punch when one is pressed. */
  mode: 'open' | 'direct';
  auth: ClockAuth;
  checkIn: ClockRequest | null;
  checkOut: ClockRequest | null;
}

/** What the placeholders stand for when a request is rendered. */
export interface ClockFacts {
  /** YYYY-MM-DD in the team's time zone. */
  date: string;
  /** HH:MM. */
  time: string;
  kind: 'in' | 'out';
  /** The fetched token; absent while only previewing. */
  token?: string | undefined;
  env: (key: string) => string | undefined;
}

export interface RenderedClockRequest {
  method: ClockMethod;
  url: string;
  headers: ClockHeader[];
  body: string | null;
  /** Env keys the templates mention that are not set. */
  missing: string[];
}

export const MASK = '••••••';

const PLACEHOLDER = /\{\{\s*(date|time|kind|token|env:([A-Za-z0-9_]+))\s*\}\}/g;

function renderText(text: string, facts: ClockFacts, mask: boolean, missing: Set<string>): string {
  return text.replace(PLACEHOLDER, (_, name: string, envKey: string | undefined) => {
    if (envKey !== undefined) {
      const value = facts.env(envKey);
      if (value === undefined) {
        missing.add(envKey);
        return mask ? MASK : '';
      }
      return mask ? MASK : value;
    }
    if (name === 'token') return mask ? MASK : (facts.token ?? '');
    return facts[name as 'date' | 'time' | 'kind'];
  });
}

/** The headers an auth kind adds, as templates. A header the request already sets itself wins. */
export function authHeaders(auth: ClockAuth): ClockHeader[] {
  switch (auth.kind) {
    case 'none':
      return [];
    case 'apiKey':
      return [{ name: auth.header, value: `{{env:${auth.envKey}}}` }];
    case 'bearer':
      return [{ name: 'Authorization', value: `Bearer {{env:${auth.envKey}}}` }];
    case 'cookie':
      return [{ name: 'Cookie', value: `{{env:${auth.envKey}}}` }];
    case 'token':
      return [{ name: 'Authorization', value: 'Bearer {{token}}' }];
  }
}

/**
 * Fills a request template in. With `mask`, every secret (env values and the token) is shown as
 * `••••••`, so the result is safe to put on screen.
 */
export function renderClockRequest(request: ClockRequest, auth: ClockAuth, facts: ClockFacts, mask = false): RenderedClockRequest {
  const missing = new Set<string>();
  const own = new Set(request.headers.map((h) => h.name.toLowerCase()));
  const headers = [...request.headers, ...authHeaders(auth).filter((h) => !own.has(h.name.toLowerCase()))].map((h) => ({
    name: h.name,
    value: renderText(h.value, facts, mask, missing),
  }));
  return {
    method: request.method,
    url: renderText(request.url, facts, mask, missing),
    headers,
    body: request.body === null ? null : renderText(request.body, facts, mask, missing),
    missing: [...missing].sort(),
  };
}

/** Picks the token out of a token-request answer: a dot path into JSON, or the whole body when empty. */
export function tokenFromResponse(body: string, path: string): string | null {
  const trimmed = body.trim();
  if (!path) return trimmed || null;
  let value: unknown;
  try {
    value = JSON.parse(trimmed);
  } catch {
    return null;
  }
  for (const step of path.split('.')) {
    if (value === null || typeof value !== 'object') return null;
    value = (value as Record<string, unknown>)[step];
  }
  if (typeof value === 'string') return value || null;
  if (typeof value === 'number') return String(value);
  return null;
}

/** Every env key a config mentions, for showing which are set. */
export function clockEnvKeys(config: TimeClockConfig): string[] {
  const keys = new Set<string>();
  const scan = (text: string | null) => {
    if (text === null) return;
    for (const match of text.matchAll(PLACEHOLDER)) if (match[2] !== undefined) keys.add(match[2]);
  };
  const scanRequest = (request: ClockRequest | null) => {
    if (!request) return;
    scan(request.url);
    for (const h of request.headers) scan(h.value);
    scan(request.body);
  };
  scanRequest(config.checkIn);
  scanRequest(config.checkOut);
  const { auth } = config;
  if (auth.kind === 'apiKey' || auth.kind === 'bearer' || auth.kind === 'cookie') keys.add(auth.envKey);
  if (auth.kind === 'token') scanRequest(auth.request);
  return [...keys].sort();
}

const HEADER_NAME = /^[A-Za-z0-9-]{1,80}$/;
const ENV_KEY = /^[A-Z][A-Z0-9_]{0,63}$/;

function checkRequest(request: ClockRequest, what: string): string | null {
  let url: URL;
  try {
    url = new URL(request.url.replace(PLACEHOLDER, 'x'));
  } catch {
    return `The ${what} address is not a full web address`;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return `The ${what} address must start with https:// or http://`;
  for (const h of request.headers) if (!HEADER_NAME.test(h.name)) return `"${h.name}" is not a header name`;
  return null;
}

/** Why a config cannot be saved, or null when it can. */
export function checkClockConfig(config: TimeClockConfig): string | null {
  if (config.mode === 'direct' && !config.checkIn && !config.checkOut) return 'Direct mode needs a check-in or a check-out request';
  for (const [request, what] of [
    [config.checkIn, 'check-in'],
    [config.checkOut, 'check-out'],
  ] as const) {
    if (!request) continue;
    const wrong = checkRequest(request, what);
    if (wrong) return wrong;
  }
  const { auth } = config;
  if ((auth.kind === 'apiKey' || auth.kind === 'bearer' || auth.kind === 'cookie') && !ENV_KEY.test(auth.envKey)) {
    return 'The env name must be CAPITALS_WITH_UNDERSCORES, like TIME_CLOCK_API_KEY';
  }
  if (auth.kind === 'apiKey' && !HEADER_NAME.test(auth.header)) return `"${auth.header}" is not a header name`;
  if (auth.kind === 'token') {
    const wrong = checkRequest(auth.request, 'token');
    if (wrong) return wrong;
  }
  return null;
}
