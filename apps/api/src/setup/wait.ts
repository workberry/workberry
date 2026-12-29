/**
 * Holds the start until the env file is complete. Meanwhile a small server on the usual port tells
 * the web app what is missing, and every other request that Workberry is not set up yet.
 */
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { ENV_FILE, readSettings, type Env } from '../config/env';
import { OWN_HOST, serveOwnWindow, type OwnWindow } from '../ownWindow';
import { createSetupCheck, type SetupCheckOptions, type SetupReport } from './check';

const LOOK_EVERY_MS = 1000;
/** Between tries at something that did not answer, while the file stays the same. */
const TRY_AGAIN_MS = 15_000;

function inWords(report: SetupReport): string {
  return report.steps
    .filter((step) => step.state !== 'done')
    .map((step) => `  - ${step.missing.length ? `Fill in ${step.missing.join(', ')}` : step.problem}`)
    .join('\n');
}

function contentOf(file: string): string | null {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

const notYet = (_request: FastifyRequest, reply: FastifyReply) =>
  reply.code(503).send({
    statusCode: 503,
    error: 'SetupNeeded',
    message: 'Workberry is not set up yet. Open it in the browser on the computer it runs on to finish.',
    details: { code: 'setup_needed' },
  });

/** This server knows no one yet, so only this machine may ask it anything. */
async function serveReport(at: { port: number; own?: OwnWindow | undefined }, current: () => SetupReport) {
  const app = Fastify({ logger: false });
  if (at.own) await serveOwnWindow(app, at.own, notYet);
  else app.setNotFoundHandler(notYet);
  app.get('/api/v1/setup', async () => current());
  await app.listen(at.own ? { port: at.own.port, host: OWN_HOST } : { port: at.port, host: 'localhost' });
  return app;
}

export interface WaitOptions extends SetupCheckOptions {
  own?: OwnWindow | undefined;
  /** The setup guide can be opened now. */
  onListening?: (() => void) | undefined;
  say?: (line: string) => void;
}

export async function envWhenReady(options: WaitOptions = {}): Promise<Env> {
  const file = options.file ?? ENV_FILE;
  const say = options.say ?? ((line: string) => console.log(line));
  const check = createSetupCheck(options);
  let seen = contentOf(file);
  let result = await check();
  if (result.env) return result.env;

  const settings = readSettings(file);
  // A deployed server has nobody in front of it: stopping with the reason is what its host expects.
  if (settings.NODE_ENV === 'production') throw new Error(`Workberry cannot start:\n${inWords(result.report)}`);

  const port = Number(settings.PORT);
  const server = await serveReport({ port: Number.isInteger(port) && port > 0 && port < 65536 ? port : 3000, own: options.own }, () => result.report);
  options.onListening?.();
  const guide = options.own ? '' : `Open ${settings.WEB_URL ?? 'http://localhost:5180'} and follow the steps. `;
  say(`\nWorkberry is not set up yet:\n${inWords(result.report)}\n${guide}It goes on by itself once the file is complete.\n`);

  let checkedAt = Date.now();
  while (!result.env) {
    await sleep(LOOK_EVERY_MS);
    const now = contentOf(file);
    if (now === seen && !(result.tryAgain && Date.now() - checkedAt >= TRY_AGAIN_MS)) continue;
    seen = now;
    result = await check();
    checkedAt = Date.now();
  }
  say('The env file is complete. Starting Workberry…');
  await server.close();
  return result.env;
}
