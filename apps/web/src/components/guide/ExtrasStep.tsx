/** Nothing here is needed to use Workberry, so it comes last, and most people stop reading after the first two. */
import type { ConfluenceSettings, Extra } from '@workberry/api-client';
import clsx from 'clsx';
import { useState, type ReactNode } from 'react';
import { useConfluenceSettings, useExtras, useTimeClock } from '../../api';
import { desktop, useChooseProject, useLocalProject } from '../../lib/desktop';
import { LoadError } from '../LoadError';
import { SpacePicker } from '../settings/SpacePicker';
import { TimeClockSetup } from '../settings/TimeClockCard';
import { StepHeading } from './GuideFrame';
import { Code, Snippet } from './Snippet';

const API_ENV = 'apps/api/.env';

export function ExtrasStep({ finish }: { finish: ReactNode }) {
  return desktop ? <ComputerExtras finish={finish} /> : <ServerExtras finish={finish} />;
}

/** In the desktop app: git and the terminal are at hand, and nobody else uses this server. */
function ComputerExtras({ finish }: { finish: ReactNode }) {
  const project = useLocalProject();
  const choose = useChooseProject();
  const confluence = useConfluenceSettings();
  return (
    <>
      <StepHeading title="Extras">Workberry is ready to use. Add these now or on another day, in Settings.</StepHeading>
      <ul className="divide-y divide-slate-200 border-y border-slate-200">
        <Row title="Your project folder" where="on this computer" on={Boolean(project.data)}>
          <p>“Start work” makes the ticket’s branch there, and the terminal opens in it.</p>
          {project.data && <p className="font-mono text-xs break-all text-slate-800">{project.data.folder}</p>}
          <button type="button" className="btn btn-sm" onClick={() => void choose()}>
            {project.data ? 'Change folder' : 'Choose folder'}
          </button>
        </Row>
        <ConfluenceRow settings={confluence.data} />
        <TimeClockRow />
      </ul>
      <div className="mt-6 flex justify-end">{finish}</div>
    </>
  );
}

/** Only ever shown to the lead who runs the guide; everyone else finishes at Your day. */
function TimeClockRow() {
  const timeclock = useTimeClock();
  return (
    <Row title="Punches sent to your time clock" where="on this screen" on={timeclock.data?.config?.mode === 'direct'}>
      <p>
        Check in and Check out open your clock page, and you punch there. If the clock also takes requests, Workberry can send the punch itself when you press the
        button — never on its own. Settings → Time clock is where it changes later.
      </p>
      <TimeClockSetup lead />
    </Row>
  );
}

/** Settings opens only after the guide, so the space is picked right here. */
function ConfluenceRow({ settings }: { settings: ConfluenceSettings | undefined }) {
  const [picking, setPicking] = useState(false);
  return (
    <Row title="Capacity reports in Confluence" where="on this screen" on={settings?.configured}>
      <p>Pick the space where Workberry publishes your team’s capacity.</p>
      {settings?.configured ? (
        <p className="text-slate-800">
          Connected to <span className="font-medium">{settings.spaceName}</span>. Settings is where it changes later.
        </p>
      ) : picking ? (
        <SpacePicker currentId={null} onDone={() => setPicking(false)} />
      ) : (
        <button type="button" className="btn btn-sm" onClick={() => setPicking(true)} disabled={!settings}>
          Choose the space
        </button>
      )}
    </Row>
  );
}

function ServerExtras({ finish }: { finish: ReactNode }) {
  const extras = useExtras();
  const confluence = useConfluenceSettings();
  const of = (id: Extra['id']) => extras.data?.find((e) => e.id === id);
  return (
    <>
      <StepHeading title="Extras">
        Workberry is ready to use. Add any of these now or on another day: after a change to <Code>{API_ENV}</Code>, save the file and it turns on by itself.
      </StepHeading>
      {!extras.data && <LoadError query={extras} what="what is turned on" className="mb-4" />}
      <ul className="divide-y divide-slate-200 border-y border-slate-200">
        <Row title="Branches on GitHub" where="env file" extra={of('github')}>
          <p>“Start work” also creates the ticket’s branch. The token needs “Contents: read and write” on that repository.</p>
          <Snippet where={API_ENV} text={'GITHUB_REPO=owner/name\nGITHUB_API_TOKEN=paste-your-token-here'} />
        </Row>
        <ConfluenceRow settings={confluence.data} />
        <TimeClockRow />
        <Row title="The phone app" where="its own env file">
          <p>
            The phone app has a separate file, <Code>apps/mobile/.env</Code>. These two commands make it and start the app in the iOS simulator.
          </p>
          <Snippet where="In a terminal, in the project folder" text={'cp apps/mobile/.env.example apps/mobile/.env\npnpm --filter @workberry/mobile ios'} />
        </Row>
      </ul>
      <h3 className="mt-6 text-sm font-semibold">Only for a server that other people use too</h3>
      <ul className="mt-2 divide-y divide-slate-200 border-y border-slate-200">
        <Row title="Sign in with Atlassian" where="env file" extra={of('oauth')}>
          <p>
            A sign-in button instead of API tokens. <Code>.env.example</Code> says how to register the app.
          </p>
          <Snippet where={API_ENV} text={'ATLASSIAN_CLIENT_ID=\nATLASSIAN_CLIENT_SECRET='} />
        </Row>
        <Row title="Changes in Jira at once" where="env file" extra={of('webhooks')}>
          <p>Without this, Workberry looks for changes every five minutes. Jira must be able to reach the address.</p>
          <Snippet where={API_ENV} text={'PUBLIC_URL=https://workberry.example.com\nJIRA_WEBHOOK_SECRET=at-least-16-random-characters'} />
        </Row>
      </ul>
      <div className="mt-6 flex justify-end">{finish}</div>
    </>
  );
}

function Row({ title, where, extra, on = extra?.on, children }: { title: string; where: string; extra?: Extra | undefined; on?: boolean | undefined; children: ReactNode }) {
  // Half of it is there: say what is not.
  const half = extra && !extra.on && extra.missing.length < 2 ? extra.missing[0] : null;
  return (
    <li>
      <details className="group py-3 text-sm">
        <summary className="flex cursor-pointer flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-medium">{title}</span>
          <span className="text-slate-500">{where}</span>
          <span className={clsx('badge sm:ml-auto', on ? 'bg-emerald-100 text-emerald-800' : half ? 'bg-amber-100 text-amber-900' : 'hidden')}>{on ? 'On' : `Still needs ${half}`}</span>
        </summary>
        <div className="mt-2 max-w-prose space-y-2 pl-4 text-slate-600">{children}</div>
      </details>
    </li>
  );
}
