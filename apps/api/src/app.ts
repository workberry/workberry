import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import swagger from '@fastify/swagger';
import { AtlassianHttpError, createAtlassianHttp, type AtlassianHttp } from '@workberry/core';
import type { Db } from '@workberry/db';
import { isIP } from 'node:net';
import Fastify, { type FastifyReply, type FastifyRequest, type FastifyServerOptions } from 'fastify';
import { fetchCalendar } from './calendar/fetch';
import { envUserAllowed, webOrigins, type Env } from './config/env';
import { contextFor, type AppContext, type AppCore } from './context';
import { serveOwnWindow, type OwnWindow } from './ownWindow';
import { registerRoutes } from './routes/index';
import { envAuth, jiraForAuth, resolveSession, SESSION_COOKIE, type AuthInfo } from './services/auth';
import { createEncryptor } from './services/crypto';
import { HttpError } from './services/errors';
import { jiraErrorMessage } from './services/worklogs';

declare module 'fastify' {
  interface FastifyContextConfig {
    /** No session needed (health, sign-in, webhooks, the OpenAPI document). */
    public?: boolean;
    /** A session is needed but the person may not have a team yet (onboarding, /me). */
    teamOptional?: boolean;
  }
  interface FastifyRequest {
    auth: AuthInfo;
    ctx: AppContext;
  }
}

export interface BuildAppOptions {
  env: Env;
  db: Db;
  /** The env credential's client (token mode); built from env when omitted and configured. */
  jira?: AtlassianHttp | undefined;
  /** Atlassian accountId of the env token owner (from `ensureCurrentUser`). */
  currentUserId?: string | undefined;
  /** Builds clients for stored credentials; tests inject fakes. */
  createJira?: AppCore['createJira'];
  fetchImpl?: typeof fetch;
  fetchCalendar?: AppCore['fetchCalendar'];
  logger?: FastifyServerOptions['logger'];
  now?: () => Date;
  /** Set when Workberry is a program with its own window; else a web server hands out the web app. */
  own?: OwnWindow | undefined;
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Session or bearer token on the request, else the env token owner where allowed. */
export async function authenticate(core: AppCore, request: FastifyRequest): Promise<AuthInfo | null> {
  const header = request.headers.authorization;
  if (header?.startsWith('Bearer ')) {
    const auth = await resolveSession(core, header.slice(7).trim());
    if (auth) return auth;
  }
  const cookieToken = request.cookies[SESSION_COOKIE];
  if (cookieToken) {
    const auth = await resolveSession(core, cookieToken);
    if (auth) return auth;
  }
  return envAuth(core);
}

/** An address or a name only this machine or its own network answers to. */
function isLocalHost(host: string): boolean {
  if (!URL.canParse(`http://${host}`)) return false;
  const { hostname } = new URL(`http://${host}`);
  return hostname === 'localhost' || /\.(localhost|local)$/.test(hostname) || isIP(hostname.replace(/^\[|\]$/g, '')) !== 0;
}

/**
 * State-changing requests from a browser must come from our own origin (CSRF). Without a session
 * the request's own Host counts only when it is local: any site can point its DNS name at this
 * machine, and there is no cookie that would tell the two apart.
 */
export function assertSameOrigin(core: AppCore, request: FastifyRequest, options: { session: boolean }): void {
  const origin = request.headers.origin ?? (request.headers.referer ? new URL(request.headers.referer).origin : undefined);
  if (!origin) throw new HttpError(403, 'Cross-site request blocked: no Origin header');
  const allowed = webOrigins(core.env);
  const host = request.headers.host;
  if (host && (options.session || isLocalHost(host))) {
    allowed.add(`http://${host}`);
    allowed.add(`https://${host}`);
  }
  if (!allowed.has(origin.toLowerCase())) {
    throw new HttpError(403, `Cross-site request blocked from ${origin}. If that is where Workberry's web app runs, set WEB_URL to it on the server`);
  }
}

export function setSessionCookie(core: AppCore, reply: FastifyReply, token: string, expiresAt: Date): void {
  reply.setCookie(SESSION_COOKIE, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: core.env.NODE_ENV === 'production' || Boolean(core.env.PUBLIC_URL?.startsWith('https://')),
    expires: expiresAt,
  });
}

export function clearSessionCookie(reply: FastifyReply): void {
  reply.clearCookie(SESSION_COOKIE, { path: '/' });
}

export async function buildApp(options: BuildAppOptions) {
  const app = Fastify({ logger: options.logger ?? { level: options.env.LOG_LEVEL } });
  const env = options.env;

  const envJira =
    options.jira ??
    (env.JIRA_EMAIL && env.JIRA_API_TOKEN
      ? createAtlassianHttp({ siteUrl: env.JIRA_SITE_URL, auth: { kind: 'basic', email: env.JIRA_EMAIL, apiToken: env.JIRA_API_TOKEN } })
      : null);

  const core: AppCore = {
    env,
    db: options.db,
    log: app.log,
    now: options.now ?? (() => new Date()),
    secrets: env.APP_SECRET ? createEncryptor(env.APP_SECRET) : null,
    envJira,
    envUserId: options.currentUserId ?? null,
    createJira: options.createJira ?? createAtlassianHttp,
    clients: new Map(),
    fetchImpl: options.fetchImpl ?? fetch,
    fetchCalendar: options.fetchCalendar ?? fetchCalendar,
  };

  if (options.own) {
    await serveOwnWindow(app, options.own, (request, reply) => reply.code(404).send({ statusCode: 404, error: 'NotFound', message: `Nothing at ${request.url}` }));
  }
  await app.register(helmet, { contentSecurityPolicy: false });
  // The web app is normally served from the same origin; no other site may read answers.
  await app.register(cors, { origin: [...webOrigins(env)], credentials: true });
  await app.register(cookie);
  // Swagger only sees routes declared after it has loaded, hence the await.
  await app.register(swagger, {
    openapi: {
      info: { title: 'Workberry API', version: '0.3.0' },
      servers: [{ url: '/api/v1' }],
      components: {
        securitySchemes: {
          cookie: { type: 'apiKey', in: 'cookie', name: SESSION_COOKIE },
          bearer: { type: 'http', scheme: 'bearer' },
        },
      },
      security: [{ cookie: [] }, { bearer: [] }],
      tags: [
        { name: 'auth' },
        { name: 'me' },
        { name: 'issues' },
        { name: 'worklogs' },
        { name: 'sprints' },
        { name: 'team' },
        { name: 'sync' },
        { name: 'system' },
      ],
    },
  });

  app.decorateRequest('auth', null as unknown as AuthInfo);
  app.decorateRequest('ctx', null as unknown as AppContext);

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof HttpError) {
      return reply.code(error.statusCode).send({
        statusCode: error.statusCode,
        error: error.name,
        message: error.message,
        details: error.details,
      });
    }
    if (error instanceof AtlassianHttpError) {
      request.log.warn({ status: error.status, url: error.url }, 'jira call failed');
      return reply.code(502).send({ statusCode: 502, error: 'JiraError', message: `Jira: ${jiraErrorMessage(error)}` });
    }
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) request.log.error({ err: error }, 'unhandled error');
    return reply.code(status).send({
      statusCode: status,
      error: (error as Error).name || 'Error',
      message: status >= 500 ? 'Internal error' : (error as Error).message,
    });
  });

  await app.register(
    async (scope) => {
      scope.addHook('onRequest', async (request) => {
        const config = request.routeOptions.config;
        const writes = !SAFE_METHODS.has(request.method);
        // Browsers name the origin of every write; the phone app, scripts and Jira's webhooks send none.
        const fromBrowser = request.headers.origin !== undefined;
        if (config.public) {
          if (writes && fromBrowser) assertSameOrigin(core, request, { session: !envUserAllowed(env) });
          return;
        }
        const auth = await authenticate(core, request);
        if (!auth) throw new HttpError(401, 'Sign in to continue', { code: 'unauthenticated' });
        if (writes && auth.kind === 'cookie') assertSameOrigin(core, request, { session: true });
        if (writes && auth.kind === 'env' && fromBrowser) assertSameOrigin(core, request, { session: false });
        request.auth = auth;
        const jira = await jiraForAuth(core, auth);
        if (!auth.teamId) {
          if (!config.teamOptional) throw new HttpError(409, 'Join or create a team first', { code: 'no_team' });
          request.ctx = contextFor(core, { jira, teamId: '', userId: auth.userId });
          return;
        }
        request.ctx = contextFor(core, { jira, teamId: auth.teamId, userId: auth.userId });
      });

      registerRoutes(scope, core);
    },
    { prefix: '/api/v1' },
  );

  return { app, core };
}

export type BuiltApp = Awaited<ReturnType<typeof buildApp>>;
