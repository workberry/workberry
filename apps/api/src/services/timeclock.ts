/**
 * The time clock's own API, for teams that want the punch sent rather than a page opened. The
 * request shapes live on the team and hold no secrets: secrets stay in the env file and are only
 * read when a request goes out, and a fetched token lives in this module's memory alone.
 *
 * Nothing here runs on its own: a request to the clock is only ever sent by `testClock` and
 * `clockPunch`, each behind a button someone pressed.
 */
import {
  checkClockConfig,
  clockEnvKeys,
  localTime,
  renderClockRequest,
  todayIn,
  tokenFromResponse,
  type ClockFacts,
  type PunchKind,
  type RenderedClockRequest,
  type TimeClockConfig,
} from '@workberry/core';
import { teams } from '@workberry/db';
import { eq } from 'drizzle-orm';
import type { AppContext } from '../context';
import { readSettings } from '../config/env';
import { getTeam } from './capacity';
import { badRequest, conflict, notFound } from './errors';
import { requireLead } from './team';
import { getWorkday, markPunch, type Workday } from './workday';

const REQUEST_TIMEOUT_MS = 15_000;
const BODY_SNIPPET = 600;

/** Fetched tokens, by team. Never written anywhere; a config change empties the team's slot. */
const tokens = new Map<string, { token: string; until: number }>();

export function resetClockTokens(): void {
  tokens.clear();
}

export interface TimeClockSettings {
  config: TimeClockConfig | null;
  envKeys: Array<{ key: string; set: boolean }>;
}

export async function getTimeClockConfig(ctx: AppContext): Promise<TimeClockConfig | null> {
  return ((await getTeam(ctx)).timeClockConfig as TimeClockConfig | null) ?? null;
}

/** The config plus which of the env names it mentions are set, so the screen can say what is missing. */
export async function timeClockSettings(ctx: AppContext): Promise<TimeClockSettings> {
  const config = await getTimeClockConfig(ctx);
  const written = readSettings();
  return {
    config,
    envKeys: config ? clockEnvKeys(config).map((key) => ({ key, set: Boolean(written[key]?.trim()) })) : [],
  };
}

export async function saveTimeClock(ctx: AppContext, config: TimeClockConfig | null): Promise<TimeClockSettings> {
  await requireLead(ctx, 'change the time clock');
  if (config) {
    const wrong = checkClockConfig(config);
    if (wrong) throw badRequest(wrong);
  }
  await ctx.db.update(teams).set({ timeClockConfig: config }).where(eq(teams.id, ctx.teamId));
  tokens.delete(ctx.teamId);
  return timeClockSettings(ctx);
}

async function clockFacts(ctx: AppContext, kind: PunchKind, token?: string): Promise<ClockFacts> {
  const { timeZone } = await getTeam(ctx);
  const now = ctx.now();
  const written = readSettings();
  return { date: todayIn(timeZone, now), time: localTime(now, timeZone), kind, token, env: (key) => written[key] };
}

function requestFor(config: TimeClockConfig | null, kind: PunchKind): { config: TimeClockConfig; request: NonNullable<TimeClockConfig['checkIn']> } {
  const request = kind === 'in' ? config?.checkIn : config?.checkOut;
  if (!config || !request) throw notFound(`A check-${kind} request`);
  return { config, request };
}

export interface ClockPreview extends Omit<RenderedClockRequest, 'missing'> {
  kind: PunchKind;
  missing: string[];
  /** The token request that would run first, also masked; null unless auth fetches a token. */
  tokenStep: Omit<RenderedClockRequest, 'missing'> | null;
}

/** The request as it would be sent, with every secret shown as `••••••`. Nothing leaves the machine. */
export async function previewClock(ctx: AppContext, kind: PunchKind): Promise<ClockPreview> {
  const { config, request } = requestFor(await getTimeClockConfig(ctx), kind);
  const facts = await clockFacts(ctx, kind);
  const rendered = renderClockRequest(request, config.auth, facts, true);
  const tokenStep = config.auth.kind === 'token' ? renderClockRequest(config.auth.request, { kind: 'none' }, facts, true) : null;
  return {
    kind,
    ...rendered,
    missing: [...new Set([...rendered.missing, ...(tokenStep?.missing ?? [])])].sort(),
    ...(tokenStep ? { tokenStep: { method: tokenStep.method, url: tokenStep.url, headers: tokenStep.headers, body: tokenStep.body } } : { tokenStep: null }),
  };
}

export interface ClockAttempt {
  ok: boolean;
  /** HTTP status; 0 when the clock could not be reached at all. */
  status: number;
  /** What went wrong, in words; null when `ok`. */
  reason: string | null;
  /** The first part of the answer, for reading errors; secrets never appear in requests we log back. */
  body: string | null;
  ms: number;
}

async function send(ctx: AppContext, rendered: RenderedClockRequest): Promise<{ status: number; body: string }> {
  if (rendered.missing.length) throw badRequest(`Set ${rendered.missing.join(', ')} in the env file first (Settings → Time clock lists what is missing)`);
  const response = await ctx.fetchImpl(rendered.url, {
    method: rendered.method,
    headers: Object.fromEntries(rendered.headers.map((h) => [h.name, h.value])),
    ...(rendered.body !== null && rendered.method !== 'GET' ? { body: rendered.body } : {}),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  return { status: response.status, body: (await response.text()).slice(0, BODY_SNIPPET) };
}

/** A fresh or cached `{{token}}`; never stored outside memory. */
async function clockToken(ctx: AppContext, config: TimeClockConfig, kind: PunchKind): Promise<string | undefined> {
  if (config.auth.kind !== 'token') return undefined;
  const cached = tokens.get(ctx.teamId);
  if (cached && cached.until > Date.now()) return cached.token;
  const rendered = renderClockRequest(config.auth.request, { kind: 'none' }, await clockFacts(ctx, kind));
  let answer: { status: number; body: string };
  try {
    answer = await send(ctx, rendered);
  } catch (error) {
    if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) throw badRequest('The token request took too long to answer');
    if (error instanceof TypeError) throw badRequest(`The token request could not be sent: ${error.message}`);
    throw error;
  }
  if (answer.status < 200 || answer.status >= 300) throw badRequest(`The token request was refused (HTTP ${answer.status})`);
  const token = tokenFromResponse(answer.body, config.auth.tokenPath);
  if (!token) throw badRequest(config.auth.tokenPath ? `The token answer has nothing at "${config.auth.tokenPath}"` : 'The token answer was empty');
  tokens.set(ctx.teamId, { token, until: Date.now() + config.auth.lifetimeMinutes * 60_000 });
  return token;
}

/** Sends the real request for `kind`. Only called from a button someone pressed. */
async function executeClock(ctx: AppContext, kind: PunchKind): Promise<ClockAttempt> {
  const { config, request } = requestFor(await getTimeClockConfig(ctx), kind);
  const started = Date.now();
  const wrap = (attempt: Omit<ClockAttempt, 'ms'>): ClockAttempt => ({ ...attempt, ms: Date.now() - started });
  const token = await clockToken(ctx, config, kind);
  const rendered = renderClockRequest(request, config.auth, await clockFacts(ctx, kind, token));
  try {
    const { status, body } = await send(ctx, rendered);
    const ok = status >= 200 && status < 300;
    return wrap({ ok, status, reason: ok ? null : `The clock answered HTTP ${status}`, body: body || null });
  } catch (error) {
    if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
      return wrap({ ok: false, status: 0, reason: 'The clock took too long to answer', body: null });
    }
    if (error instanceof TypeError) return wrap({ ok: false, status: 0, reason: `The clock could not be reached: ${error.message}`, body: null });
    throw error;
  }
}

/** Lead only: a real punch sent to try the setup out. Nothing is marked in Workberry. */
export async function testClock(ctx: AppContext, kind: PunchKind): Promise<ClockAttempt> {
  await requireLead(ctx, 'send a test punch');
  return executeClock(ctx, kind);
}

export interface ClockPunchResult {
  workday: Workday;
  attempt: ClockAttempt;
}

/**
 * The Check in / Check out button in direct mode: sends the punch to the clock and, once the clock
 * took it, marks it here too. A punch the clock refused is not marked.
 */
export async function clockPunch(ctx: AppContext, kind: PunchKind): Promise<ClockPunchResult> {
  const config = await getTimeClockConfig(ctx);
  if (config?.mode !== 'direct') throw conflict('The time clock is not set up for direct punches');
  // Say no before the clock hears anything it cannot take back.
  const before = await getWorkday(ctx);
  if (!before.windows.length) throw conflict('There are no work times for today');
  const attempt = await executeClock(ctx, kind);
  if (!attempt.ok) return { workday: before, attempt };
  return { workday: await markPunch(ctx, kind), attempt };
}
