/** The part that comes first: Workberry cannot start, or ask anything on screen, before the env file is complete. */
import type { SetupReport, SetupStep } from '@workberry/api-client';
import { Loader2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { desktop } from '../../lib/desktop';
import { GuideFrame, StepHeading, type StepId, type StepState } from './GuideFrame';
import { Code, Snippet } from './Snippet';

/** `silent` is for how long the server has not answered: it restarts after every save, which takes a moment. */
export function EnvSteps({ report, silent }: { report: SetupReport; silent: number }) {
  const now = report.steps.find((step) => step.state !== 'done');
  const states = Object.fromEntries(report.steps.map((step) => [step.id, step.state === 'missing' ? 'open' : step.state])) as Partial<Record<StepId, StepState>>;
  if (!now) {
    return (
      <GuideFrame current="database" states={states}>
        <Working title="Starting Workberry…">The next step opens by itself in a few seconds.</Working>
      </GuideFrame>
    );
  }
  return (
    <GuideFrame current={now.id === 'other' ? 'database' : now.id} states={{ ...states, ...(now.id === 'other' ? { database: 'wrong' } : {}), ...(now.id === 'file' ? { file: 'open' } : {}) }}>
      {BODY[now.id]}
      <Status step={now} silent={silent} />
    </GuideFrame>
  );
}

/** Where the lines go: a browser cannot open the file, the desktop app can. */
const ENV_FILE = desktop ? 'the env file' : 'apps/api/.env';

const OpenEnvFile = () =>
  desktop && (
    <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
      <button type="button" className="btn btn-primary" onClick={() => void desktop?.openEnvFile()}>
        Open the env file
      </button>
      <span className="font-mono text-xs break-all text-slate-600">{desktop.envFile}</span>
    </div>
  );

const FileName = () => (desktop ? <>the env file</> : <Code>{ENV_FILE}</Code>);

const BODY: Record<SetupStep['id'], ReactNode> = {
  file: desktop ? (
    <StepHeading title="The env file is gone">
      Workberry had made <span className="font-mono text-xs break-all">{desktop.envFile}</span>. Close Workberry and open it again: it makes a new one.
    </StepHeading>
  ) : (
    <>
      <StepHeading title="Make the env file">
        This one file holds what Workberry needs before it can start: your Jira token and where to keep its data. Run this in the project folder.
      </StepHeading>
      <Snippet where="In a terminal, in the project folder" text="pnpm env:create" />
      <p className="mt-3 max-w-prose text-sm text-slate-600">
        It makes <Code>apps/api/.env</Code>, already filled in except for three lines. The file stays on this computer and Git ignores it.
      </p>
    </>
  ),
  jira: (
    <>
      <StepHeading title="Connect Jira">
        Open <FileName />, fill in these three lines and save it.
      </StepHeading>
      <OpenEnvFile />
      <Snippet where={desktop ? 'Env file' : ENV_FILE} text={'JIRA_SITE_URL=https://your-company.atlassian.net\nJIRA_EMAIL=you@your-company.com\nJIRA_API_TOKEN=paste-your-token-here'} />
      <ul className="mt-3 max-w-prose list-disc space-y-1 pl-5 text-sm text-slate-600">
        <li>
          Make the token in your{' '}
          <a className="text-indigo-700 underline" href="https://id.atlassian.com/manage-profile/security/api-tokens" target="_blank" rel="noreferrer">
            Atlassian profile
          </a>
          . It works like your password, so it belongs only in this file.
        </li>
        <li>Workberry works with Jira Cloud, whose address ends in atlassian.net. It cannot read Jira Data Center, the kind a company runs on its own servers.</li>
        {!desktop && (
          <li>
            Will everyone use their own account instead? Leave the email and token empty and add <Code>ALLOW_ENV_USER=false</Code>.
          </li>
        )}
      </ul>
    </>
  ),
  database: (
    <>
      <StepHeading title="Database">Workberry keeps its own data here: your team, days off, work times and a copy of your tickets. The built-in database needs nothing installed.</StepHeading>
      <OpenEnvFile />
      <Snippet where={desktop ? 'Env file' : ENV_FILE} text="DATABASE_URL=pglite:.data" />
      <p className="mt-3 max-w-prose text-sm text-slate-600">
        Do you have Postgres 16? Then use <Code>postgres://user:password@localhost:5432/workberry</Code>.
      </p>
    </>
  ),
  other: (
    <>
      <StepHeading title="One more setting to correct">
        Everything Workberry needs is there, but one of the other lines in <FileName /> stops it from starting.
      </StepHeading>
      <OpenEnvFile />
    </>
  ),
};

/** What Workberry sees in the file right now. */
function Status({ step, silent }: { step: SetupStep; silent: number }) {
  if (silent) {
    return (
      <Waiting>
        {silent < 15_000 || desktop ? (
          'Checking the file…'
        ) : (
          <>
            Workberry’s server does not answer. Is <Code>pnpm dev</Code> still running?
          </>
        )}
      </Waiting>
    );
  }
  if (step.state === 'wrong' && step.id !== 'file') {
    return (
      <div role="alert" className="mt-5 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
        <p className="font-medium">{step.problem}.</p>
        <p className="mt-0.5">Save the file when it is corrected. This page looks again by itself.</p>
      </div>
    );
  }
  return (
    <Waiting>
      {step.missing.length ? (
        <>
          Still empty: <span className="font-medium">{step.missing.join(', ')}</span>. This page goes on by itself when you save the file.
        </>
      ) : (
        'Waiting for the file. This page goes on by itself.'
      )}
    </Waiting>
  );
}

function Waiting({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="mt-5 flex items-start gap-2 rounded-md bg-slate-50 px-3 py-2 text-sm text-slate-700">
      <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-slate-500" />
      <span>{children}</span>
    </p>
  );
}

export function Working({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div role="status" className="flex items-start gap-3 py-2">
      <Loader2 className="mt-1 h-5 w-5 shrink-0 animate-spin text-indigo-600" />
      <div>
        <p className="font-medium">{title}</p>
        {children && <p className="mt-0.5 max-w-prose text-sm text-slate-600">{children}</p>}
      </div>
    </div>
  );
}
