/** Starts Workberry, once its settings are complete, and stops it when asked to. */
import { createAtlassianHttp, type AtlassianHttp, type AtlassianHttpOptions } from '@workberry/core';
import { createDb } from '@workberry/db';
import { buildApp } from './app';
import { envUserAllowed } from './config/env';
import { OWN_HOST, type OwnWindow } from './ownWindow';
import { ensureCurrentUser, ensureTeam } from './services/bootstrap';
import { startScheduler } from './services/scheduler';
import { envWhenReady } from './setup/wait';
import { restartWhenEnvChanges } from './setup/watch';

export interface RunOptions {
  /** Builds every Jira client; a practice run hands in a fake. */
  createJira?: (options: AtlassianHttpOptions) => AtlassianHttp;
  /** Runs as a program with its own window, which `restart` starts again when the env file changes. */
  own?: OwnWindow & { restart: () => void };
  /** Something answers now: Workberry, or its setup guide while the env file is incomplete. */
  onListening?: () => void;
}

/** Resolves once Workberry answers, with what stops it. */
export async function run(options: RunOptions = {}): Promise<{ stop: () => Promise<void> }> {
  const createJira = options.createJira ?? createAtlassianHttp;
  const { own, onListening } = options;
  const env = await envWhenReady({ createJira, own, onListening });
  if (own) restartWhenEnvChanges(env, { restart: own.restart });
  else if (env.NODE_ENV === 'development') restartWhenEnvChanges(env);
  const handle = createDb(env.DATABASE_URL);
  await handle.migrate();
  await ensureTeam(handle.db, env);

  // Token mode: requests that carry no session act as the env token's owner, where allowed.
  // Sign-in-only mode has no such person.
  const jira =
    env.JIRA_EMAIL && env.JIRA_API_TOKEN
      ? createJira({ siteUrl: env.JIRA_SITE_URL, auth: { kind: 'basic', email: env.JIRA_EMAIL, apiToken: env.JIRA_API_TOKEN } })
      : null;
  const currentUserId = jira ? await ensureCurrentUser(handle.db, jira) : undefined;

  const { app, core } = await buildApp({
    env,
    db: handle.db,
    jira: jira ?? undefined,
    currentUserId,
    createJira,
    own,
    logger:
      env.NODE_ENV === 'development' && !own
        ? { level: env.LOG_LEVEL, transport: { target: 'pino-pretty' } }
        : { level: env.LOG_LEVEL },
  });

  const scheduler = env.DISABLE_SCHEDULER ? null : startScheduler(core);

  const stop = async () => {
    scheduler?.stop();
    await app.close();
    await handle.close();
  };
  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'shutting down');
    await stop();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  try {
    await app.listen(own ? { port: own.port, host: OWN_HOST } : { port: env.PORT, host: env.HOST });
    onListening?.();
    app.log.info(
      {
        mode: jira ? 'token' : 'sign-in',
        envUser: currentUserId ?? null,
        envUserServesRequests: envUserAllowed(env),
        signIn: core.secrets ? (env.ATLASSIAN_CLIENT_ID ? 'token + oauth' : 'token') : 'disabled (no APP_SECRET)',
        db: env.DATABASE_URL.split('@').pop(),
      },
      'workberry api ready',
    );
    if (!own && envUserAllowed(env) && !['localhost', '127.0.0.1', '::1'].includes(env.HOST)) {
      app.log.warn({ host: env.HOST }, 'anyone who can reach this address acts as the JIRA_API_TOKEN owner without signing in');
    }
  } catch (error) {
    app.log.error(error);
    process.exit(1);
  }
  return { stop };
}
