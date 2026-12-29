/**
 * What is still missing before Workberry can start, in the order to fix it. A report names settings
 * and says what is wrong with them; no token, password or email is ever in it.
 */
import { AtlassianHttpError, createAtlassianHttp, getMyself, type AtlassianHttp, type AtlassianHttpOptions } from '@workberry/core';
import { tryConnection } from '@workberry/db';
import { existsSync } from 'node:fs';
import { ENV_FILE, loadEnv, readSettings, type Env } from '../config/env';

export type SetupStepId = 'file' | 'jira' | 'database' | 'other';

export interface SetupStep {
  id: SetupStepId;
  state: 'done' | 'missing' | 'wrong';
  /** Names of the settings to fill in. */
  missing: string[];
  problem: string | null;
}

export interface SetupReport {
  ready: boolean;
  steps: SetupStep[];
}

export interface SetupResult {
  report: SetupReport;
  /** The settings to start with, once nothing is missing. */
  env: Env | null;
  /** Something out there did not answer, so the same settings may work a little later. */
  tryAgain: boolean;
}

export interface SetupCheckOptions {
  file?: string;
  createJira?: (options: AtlassianHttpOptions) => AtlassianHttp;
  connect?: (databaseUrl: string) => Promise<void>;
}

type Settings = Record<string, string>;
type Outcome = { problem: string | null; tryAgain?: boolean };

const JIRA_TIMEOUT_MS = 10_000;
const FINE: Outcome = { problem: null };

/** Just the site: people tend to paste the address of the page they are on. */
function siteProblem(address: string): string | null {
  const url = URL.canParse(address) ? new URL(address) : null;
  if (!url || url.protocol !== 'https:') return 'JIRA_SITE_URL should start with https://, like https://your-company.atlassian.net';
  if (url.pathname !== '/' || url.search || url.hash) return `JIRA_SITE_URL should end after the name of the site: ${url.origin}`;
  return null;
}

function jiraProblem(error: unknown, site: string): Outcome {
  const host = new URL(site).host;
  if (!(error instanceof AtlassianHttpError)) {
    // `fetch` failed, or something answered that was not Jira's JSON.
    if (error instanceof SyntaxError) return { problem: `${host} answered, but not like Jira does. Check JIRA_SITE_URL` };
    return { problem: `${host} could not be reached. Check JIRA_SITE_URL and your internet connection or VPN`, tryAgain: true };
  }
  if (error.status === 401) return { problem: 'Jira did not accept this email and token together. Check both, or create a new token' };
  if (error.status === 403) return { problem: 'Jira knows this account but will not let it in. Sign in to Jira in the browser once, then save the file again' };
  if (error.status === 404) return { problem: `There is no Jira at ${host}. Check JIRA_SITE_URL` };
  return { problem: `Jira answered with an error (${error.status}). Workberry keeps trying`, tryAgain: true };
}

function databaseProblem(error: unknown, address: string): Outcome {
  const url = new URL(address);
  // Postgres on this machine is tried on two addresses, which come back as one error with both inside.
  const { code } = (error instanceof AggregateError ? error.errors[0] : error) as { code?: string };
  if (code === 'ECONNREFUSED') return { problem: `Nothing answers at ${url.host}. Is Postgres running?`, tryAgain: true };
  if (code === 'ENOTFOUND') return { problem: `There is no server called ${url.hostname}. Check DATABASE_URL` };
  if (code === '28P01' || code === '28000') return { problem: 'Postgres did not accept the user name and password in DATABASE_URL' };
  if (code === '3D000') return { problem: `Postgres has no database called ${decodeURIComponent(url.pathname.slice(1))}. Create it, or change DATABASE_URL`, tryAgain: true };
  return { problem: `The database at ${url.host} could not be opened${code ? ` (${code})` : ''}`, tryAgain: true };
}

/** Which setting an error of `loadEnv` is about, and what is wrong with it. */
function otherProblem(error: unknown): string {
  const [first] = (error as { errors?: Array<{ instancePath: string; keyword: string; message?: string }> }).errors ?? [];
  if (!first?.instancePath) return (error as Error).message;
  const name = first.instancePath.slice(1);
  if (first.keyword === 'pattern') return `${name} is not written the way Workberry expects. See the note above it in .env.example`;
  return `${name} ${first.message}`;
}

/** Remembers answers that cannot change until the settings do, so Jira is not asked again and again. */
function remember(ask: (settings: Settings) => Promise<Outcome>, about: string[]) {
  let last: { key: string; outcome: Outcome } | null = null;
  return async (settings: Settings): Promise<Outcome> => {
    const key = JSON.stringify(about.map((name) => settings[name] ?? null));
    if (last?.key === key) return last.outcome;
    const outcome = await ask(settings);
    last = outcome.tryAgain ? null : { key, outcome };
    return outcome;
  };
}

export function createSetupCheck(options: SetupCheckOptions = {}): () => Promise<SetupResult> {
  const file = options.file ?? ENV_FILE;
  const createJira = options.createJira ?? createAtlassianHttp;
  const connect = options.connect ?? tryConnection;

  const askJira = remember(
    async (s) => {
      const siteUrl = s.JIRA_SITE_URL!;
      const wrong = siteProblem(siteUrl);
      if (wrong) return { problem: wrong };
      if (!s.JIRA_API_TOKEN) return FINE;
      try {
        const fetchImpl: typeof fetch = (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(JIRA_TIMEOUT_MS) });
        await getMyself(createJira({ siteUrl, auth: { kind: 'basic', email: s.JIRA_EMAIL!, apiToken: s.JIRA_API_TOKEN }, maxRetries: 0, fetchImpl }));
        return FINE;
      } catch (error) {
        return jiraProblem(error, siteUrl);
      }
    },
    ['JIRA_SITE_URL', 'JIRA_EMAIL', 'JIRA_API_TOKEN'],
  );
  const askDatabase = remember(
    async (s) => {
      const address = s.DATABASE_URL!;
      if (address.startsWith('pglite:')) return FINE;
      if (!/^postgres(ql)?:\/\//.test(address) || !URL.canParse(address)) return { problem: 'DATABASE_URL should be pglite:.data, or start with postgres://' };
      try {
        await connect(address);
        return FINE;
      } catch (error) {
        return databaseProblem(error, address);
      }
    },
    ['DATABASE_URL'],
  );

  return async () => {
    const settings = readSettings(file);
    const absent = (names: string[]) => names.filter((name) => !settings[name]);
    // Without a token of its own the server needs everyone to sign in, which has to be said out loud:
    // a file that is only half filled in looks the same.
    const everyoneSignsIn = (settings.ALLOW_ENV_USER === 'false' || settings.NODE_ENV === 'production') && absent(['JIRA_EMAIL', 'JIRA_API_TOKEN']).length === 2;
    const needed = {
      jira: absent(everyoneSignsIn ? ['JIRA_SITE_URL', 'APP_SECRET'] : ['JIRA_SITE_URL', 'JIRA_EMAIL', 'JIRA_API_TOKEN']),
      database: absent(['DATABASE_URL']),
    };
    const [jira, database] = await Promise.all([needed.jira.length ? FINE : askJira(settings), needed.database.length ? FINE : askDatabase(settings)]);

    const step = (id: SetupStepId, missing: string[], problem: string | null): SetupStep => ({ id, state: missing.length ? 'missing' : problem ? 'wrong' : 'done', missing, problem });
    const complete = !needed.jira.length && !needed.database.length;
    const steps = [
      // A server that gets its settings from elsewhere has no need of the file.
      step('file', [], existsSync(file) || complete ? null : 'There is no env file yet'),
      step('jira', needed.jira, jira.problem),
      step('database', needed.database, database.problem),
    ];
    let env: Env | null = null;
    if (steps.every((s) => s.state === 'done')) {
      try {
        env = loadEnv({}, file);
      } catch (error) {
        steps.push(step('other', [], otherProblem(error)));
      }
    }
    return { report: { ready: env !== null, steps }, env, tryAgain: Boolean(jira.tryAgain || database.tryAgain) };
  };
}
