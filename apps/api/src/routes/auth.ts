/** Sign-in, sessions, teams, onboarding, mobile devices. */
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import type { FastifyInstance } from 'fastify';
import { clearSessionCookie, setSessionCookie } from '../app';
import { webUrl } from '../config/env';
import type { AppCore } from '../context';
import {
  authConfig,
  finishOAuth,
  OAUTH_COOKIE,
  revokeSession,
  signInAsEnvUser,
  signInWithToken,
  startOAuth,
  switchSessionTeam,
  teamsOf,
} from '../services/auth';
import { badRequest, HttpError } from '../services/errors';
import { createTeam, finishOnboarding, listBoards, listExtras, listProjects, listStartStatuses } from '../services/onboarding';
import { registerDevice, removeDevice } from '../services/push';
import {
  AuthConfigSchema,
  BoardOptionSchema,
  StartStatusesSchema,
  CreatedTeamSchema,
  CreateTeamBody,
  DeviceBody,
  ExtraSchema,
  ProjectOptionSchema,
  SetupReportSchema,
  SignInResultSchema,
  TeamSummarySchema,
  TokenSignInBody,
} from './schemas';

interface OAuthCookie {
  state: string;
  client: 'web' | 'mobile';
  returnTo: string;
}

export function registerAuthRoutes(fastify: FastifyInstance, core: AppCore): void {
  const app = fastify.withTypeProvider<TypeBoxTypeProvider>();

  // While the env file is incomplete, `setup/wait.ts` answers this instead, with what is missing.
  app.get('/setup', { config: { public: true }, schema: { tags: ['system'], response: { 200: SetupReportSchema } } }, async () => ({ ready: true, steps: [] }));

  // ---- sign-in ---------------------------------------------------------------------------------

  app.get('/auth/config', { config: { public: true }, schema: { tags: ['auth'], response: { 200: AuthConfigSchema } } }, async () =>
    authConfig(core),
  );

  app.post(
    '/auth/token',
    { config: { public: true }, schema: { tags: ['auth'], body: TokenSignInBody, response: { 200: SignInResultSchema } } },
    async (request, reply) => {
      const client = request.body.client ?? 'web';
      const result = await signInWithToken(core, {
        siteUrl: request.body.siteUrl,
        email: request.body.email,
        apiToken: request.body.apiToken,
        kind: client === 'mobile' ? 'bearer' : 'cookie',
        userAgent: request.headers['user-agent'],
      });
      if (client === 'web') setSessionCookie(core, reply, result.token, result.expiresAt);
      const teams = await teamsOf(core, result.userId);
      return {
        accountId: result.userId,
        displayName: result.me.displayName,
        teamId: result.teamId,
        teams: teams.map((t) => ({ id: t.id, name: t.name, projectKey: t.projectKey, role: t.role })),
        token: client === 'mobile' ? result.token : null,
        expiresAt: result.expiresAt.toISOString(),
      };
    },
  );

  app.post(
    '/auth/env-user',
    {
      config: { public: true },
      schema: {
        tags: ['auth'],
        body: Type.Object({ client: Type.Optional(Type.Union([Type.Literal('web'), Type.Literal('mobile')])) }),
        response: { 200: SignInResultSchema },
      },
    },
    async (request, reply) => {
      const client = request.body.client ?? 'web';
      const result = await signInAsEnvUser(core, { kind: client === 'mobile' ? 'bearer' : 'cookie', userAgent: request.headers['user-agent'] });
      if (client === 'web') setSessionCookie(core, reply, result.token, result.expiresAt);
      const teams = await teamsOf(core, result.userId);
      return {
        accountId: result.userId,
        displayName: result.displayName,
        teamId: result.teamId,
        teams: teams.map((t) => ({ id: t.id, name: t.name, projectKey: t.projectKey, role: t.role })),
        token: client === 'mobile' ? result.token : null,
        expiresAt: result.expiresAt.toISOString(),
      };
    },
  );

  app.post(
    '/auth/sign-out',
    { config: { teamOptional: true }, schema: { tags: ['auth'], response: { 204: Type.Null() } } },
    async (request, reply) => {
      if (request.auth.sessionId) await revokeSession(core, request.auth.sessionId);
      else if (request.auth.kind === 'env') throw badRequest('Single-user token mode has no session to end; remove JIRA_API_TOKEN to require sign-in');
      clearSessionCookie(reply);
      return reply.code(204).send(null);
    },
  );

  app.get(
    '/auth/atlassian/start',
    {
      config: { public: true },
      schema: {
        tags: ['auth'],
        querystring: Type.Object({
          client: Type.Optional(Type.Union([Type.Literal('web'), Type.Literal('mobile')])),
          returnTo: Type.Optional(Type.String({ maxLength: 200 })),
        }),
        response: { 302: Type.Null() },
      },
    },
    async (request, reply) => {
      const started = startOAuth(core, { client: request.query.client ?? 'web', returnTo: request.query.returnTo });
      const payload: OAuthCookie = { state: started.state, client: started.client, returnTo: started.returnTo };
      reply.setCookie(OAUTH_COOKIE, Buffer.from(JSON.stringify(payload)).toString('base64url'), {
        path: '/api/v1/auth/atlassian',
        httpOnly: true,
        sameSite: 'lax',
        maxAge: 600,
        secure: core.env.NODE_ENV === 'production' || Boolean(core.env.PUBLIC_URL?.startsWith('https://')),
      });
      return reply.redirect(started.url, 302);
    },
  );

  app.get(
    '/auth/atlassian/callback',
    {
      config: { public: true },
      schema: {
        tags: ['auth'],
        querystring: Type.Object({
          code: Type.Optional(Type.String()),
          state: Type.Optional(Type.String()),
          error: Type.Optional(Type.String()),
          error_description: Type.Optional(Type.String()),
        }),
        response: { 302: Type.Null() },
      },
    },
    async (request, reply) => {
      const web = webUrl(core.env);
      const fail = (reason: string) => reply.redirect(`${web}/sign-in?error=${encodeURIComponent(reason)}`, 302);
      const raw = request.cookies[OAUTH_COOKIE];
      reply.clearCookie(OAUTH_COOKIE, { path: '/api/v1/auth/atlassian' });
      if (request.query.error) return fail(request.query.error_description ?? request.query.error);
      if (!raw || !request.query.code || !request.query.state) return fail('The sign-in did not complete; try again');
      let expected: OAuthCookie;
      try {
        expected = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as OAuthCookie;
      } catch {
        return fail('The sign-in cookie was unreadable; try again');
      }
      if (expected.state !== request.query.state) return fail('State mismatch; start the sign-in again');
      try {
        const result = await finishOAuth(core, {
          code: request.query.code,
          kind: expected.client === 'mobile' ? 'bearer' : 'cookie',
          userAgent: request.headers['user-agent'],
        });
        if (expected.client === 'mobile') {
          return reply.redirect(`${core.env.MOBILE_SCHEME}://auth?token=${encodeURIComponent(result.token)}`, 302);
        }
        setSessionCookie(core, reply, result.token, result.expiresAt);
        return reply.redirect(`${web}${expected.returnTo}`, 302);
      } catch (error) {
        const message = error instanceof HttpError ? error.message : 'Atlassian sign-in failed';
        core.log.warn({ err: error }, 'oauth callback failed');
        return fail(message);
      }
    },
  );

  // ---- teams ------------------------------------------------------------------------------------

  app.get(
    '/me/teams',
    { config: { teamOptional: true }, schema: { tags: ['me'], response: { 200: Type.Object({ current: Type.Union([Type.String(), Type.Null()]), teams: Type.Array(TeamSummarySchema) }) } } },
    async (request) => {
      const teams = await teamsOf(core, request.auth.userId);
      return { current: request.auth.teamId, teams: teams.map((t) => ({ id: t.id, name: t.name, projectKey: t.projectKey, role: t.role })) };
    },
  );

  app.put(
    '/me/team',
    {
      config: { teamOptional: true },
      schema: { tags: ['me'], body: Type.Object({ teamId: Type.String({ minLength: 1 }) }), response: { 200: Type.Object({ teamId: Type.String() }) } },
    },
    async (request) => {
      if (!request.auth.sessionId) throw badRequest('Single-user token mode always acts in the bootstrap team');
      await switchSessionTeam(core, request.auth.sessionId, request.auth.userId, request.body.teamId);
      return { teamId: request.body.teamId };
    },
  );

  // ---- onboarding -------------------------------------------------------------------------------

  app.get(
    '/onboarding/projects',
    {
      config: { teamOptional: true },
      schema: { tags: ['team'], querystring: Type.Object({ q: Type.Optional(Type.String({ maxLength: 100 })) }), response: { 200: Type.Array(ProjectOptionSchema) } },
    },
    async (request) => listProjects(request.ctx, request.query.q),
  );

  app.get(
    '/onboarding/boards',
    {
      config: { teamOptional: true },
      schema: { tags: ['team'], querystring: Type.Object({ projectKey: Type.String({ minLength: 1 }) }), response: { 200: Type.Array(BoardOptionSchema) } },
    },
    async (request) => listBoards(request.ctx, request.query.projectKey.toUpperCase()),
  );

  app.get(
    '/onboarding/start-statuses',
    {
      config: { teamOptional: true },
      schema: { tags: ['team'], querystring: Type.Object({ projectKey: Type.String({ minLength: 1 }) }), response: { 200: StartStatusesSchema } },
    },
    async (request) => listStartStatuses(request.ctx, request.query.projectKey.toUpperCase()),
  );

  app.get('/onboarding/extras', { schema: { tags: ['team'], response: { 200: Type.Array(ExtraSchema) } } }, async () => listExtras(core.env));

  app.post('/onboarding/finish', { schema: { tags: ['me'], response: { 204: Type.Null() } } }, async (request, reply) => {
    await finishOnboarding(request.ctx);
    return reply.code(204).send(null);
  });

  app.post(
    '/teams',
    { config: { teamOptional: true }, schema: { tags: ['team'], body: CreateTeamBody, response: { 201: CreatedTeamSchema } } },
    async (request, reply) => {
      const created = await createTeam(core, request.ctx, request.body);
      // Open the new team here even when this session was already working in another one.
      if (request.auth.sessionId) await switchSessionTeam(core, request.auth.sessionId, request.auth.userId, created.id);
      return reply.code(201).send(created);
    },
  );

  // ---- mobile devices ---------------------------------------------------------------------------

  app.post(
    '/me/devices',
    { config: { teamOptional: true }, schema: { tags: ['me'], body: DeviceBody, response: { 204: Type.Null() } } },
    async (request, reply) => {
      await registerDevice(core, request.auth.userId, request.body);
      return reply.code(204).send(null);
    },
  );

  app.delete(
    '/me/devices/:pushToken',
    { config: { teamOptional: true }, schema: { tags: ['me'], params: Type.Object({ pushToken: Type.String() }), response: { 204: Type.Null() } } },
    async (request, reply) => {
      await removeDevice(core, request.auth.userId, request.params.pushToken);
      return reply.code(204).send(null);
    },
  );
}
