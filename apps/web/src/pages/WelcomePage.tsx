/**
 * The setup guide. First what only the env file can hold, because Workberry does not start without
 * it; then what is asked here and kept in the database; last what is optional. Someone who joins a
 * team that is set up only gets the step about their own day.
 */
import { Link, Navigate, useNavigate, useSearch } from '@tanstack/react-router';
import type { Me } from '@workberry/api-client';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { authRedirect, useFinishOnboarding, useMe, useMembers, useSetup, useSignOut, useSwitchTeam, useWorkday } from '../api';
import { DayStep } from '../components/guide/DayStep';
import { EnvSteps, Working } from '../components/guide/EnvSteps';
import { ExtrasStep } from '../components/guide/ExtrasStep';
import { GuideFrame, StepHeading, type StepId, type StepState } from '../components/guide/GuideFrame';
import { PeopleStep } from '../components/guide/PeopleStep';
import { ProjectForm } from '../components/guide/ProjectForm';
import { Code } from '../components/guide/Snippet';
import { errorMessage, useToast } from '../components/Toast';
import { desktop } from '../lib/desktop';
import { GUIDE_STEPS, welcomeRoute, type GuideStep } from '../router';

export function WelcomePage() {
  const setup = useSetup();
  const ready = setup.data?.ready;
  /** The env file was not complete when this page opened, or stopped being so. */
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    if (ready === false) setWaited(true);
  }, [ready]);
  if (setup.data?.ready) return <OnScreen waited={waited} />;
  if (setup.data) return <EnvSteps report={setup.data} silent={setup.isError ? Math.max(1, setup.errorUpdatedAt - setup.dataUpdatedAt) : 0} />;
  return (
    <Page>
      {setup.isError ? (
        desktop ? (
          <Working title="Starting Workberry…" />
        ) : (
          <Working title="Waiting for Workberry’s server">
            Start it with <Code>pnpm dev</Code> in the project folder. This page goes on by itself.
          </Working>
        )
      ) : (
        <div className="h-64 animate-pulse rounded bg-slate-100" />
      )}
    </Page>
  );
}

function OnScreen({ waited }: { waited: boolean }) {
  const me = useMe();
  const { step } = useSearch({ from: welcomeRoute.id });
  if (authRedirect(me.error) === '/sign-in') return <Navigate to="/sign-in" search={{ returnTo: '/welcome', error: undefined }} />;
  if (!me.data) {
    return <Page>{me.error ? <p role="alert" className="text-sm text-rose-700">{errorMessage(me.error)}</p> : <div className="h-64 animate-pulse rounded bg-slate-100" />}</Page>;
  }
  if (!me.data.teamId) {
    return (
      <GuideFrame current="project" states={ENV_DONE} actions={<SignOut me={me.data} />}>
        <NewTeam me={me.data} />
      </GuideFrame>
    );
  }
  if (!step && me.data.onboarded) {
    // Only the env file was in the way, or there is nothing here for the token's owner: they work in one team.
    if (waited || me.data.auth === 'env') return <Navigate to="/" />;
    return <AnotherTeam me={me.data} />;
  }
  return me.data.role === 'lead' ? <LeadGuide me={me.data} step={step} /> : <TeammateGuide me={me.data} />;
}

const ENV_DONE: Partial<Record<StepId, StepState>> = { file: 'done', jira: 'done', database: 'done' };

function LeadGuide({ me, step }: { me: Me; step: GuideStep | undefined }) {
  const navigate = useNavigate();
  const members = useMembers();
  const workday = useWorkday();
  const leave = useLeave();
  const go = (next: GuideStep) => void navigate({ to: '/welcome', search: { step: next } });
  // The team is there, so its step is over: Settings is where it changes.
  const current = !step || step === 'project' ? 'people' : step;
  const people = Boolean(members.data?.some((m) => m.inCore));
  const day = Boolean(workday.data?.usual.length);

  return (
    <GuideFrame
      current={current}
      states={{ ...ENV_DONE, project: 'done', people: people ? 'done' : 'open', day: day ? 'done' : 'open' }}
      open={Object.fromEntries(GUIDE_STEPS.filter((s) => s !== 'project').map((s) => [s, () => go(s)]))}
      actions={
        <>
          <SignOut me={me} />
          {current !== 'extras' && (
            <button type="button" className="btn btn-ghost" disabled={leave.isPending} onClick={leave.now}>
              {me.onboarded ? 'Close' : 'Skip the rest'}
            </button>
          )}
        </>
      }
    >
      {current === 'people' && <PeopleStep onNext={() => go('day')} />}
      {current === 'day' && <DayStep lead onNext={() => go('extras')} />}
      {current === 'extras' && (
        <ExtrasStep
          finish={
            <button type="button" className="btn btn-primary" disabled={leave.isPending} onClick={leave.now}>
              Open Workberry
            </button>
          }
        />
      )}
    </GuideFrame>
  );
}

function TeammateGuide({ me }: { me: Me }) {
  const leave = useLeave();
  return (
    <Page title={me.onboarded ? 'Your day' : `Welcome to ${me.teamName ?? 'Workberry'}`} actions={<SignOut me={me} />}>
      <DayStep lead={false} onNext={leave.now} />
    </Page>
  );
}

/** Notes that the guide is over, once, and opens Workberry. */
function useLeave() {
  const finish = useFinishOnboarding();
  const navigate = useNavigate();
  const toast = useToast();
  const going = useRef(false);
  const now = () => {
    if (going.current) return;
    going.current = true;
    finish.mutate(undefined, {
      onSuccess: () => void navigate({ to: '/' }),
      onError: (error) => toast.push('error', 'The guide could not be closed', errorMessage(error)),
      onSettled: () => (going.current = false),
    });
  };
  return { now, isPending: finish.isPending };
}

function NewTeam({ me }: { me: Me }) {
  const navigate = useNavigate();
  return (
    <>
      <StepHeading title="Project and team">
        You are connected as <span className="font-medium text-slate-900">{me.displayName}</span>. Pick the Jira project your team works in; Workberry then reads its tickets.
      </StepHeading>
      <ProjectForm onCreated={() => void navigate({ to: '/welcome', search: { step: 'people' } })} />
    </>
  );
}

function AnotherTeam({ me }: { me: Me }) {
  const navigate = useNavigate();
  const switchTeam = useSwitchTeam();
  return (
    <Page title="Create another team" actions={<SignOut me={me} />}>
      <section className="mb-6">
        <h2 className="text-sm font-semibold text-slate-700">Your teams</h2>
        <ul className="mt-2 divide-y divide-slate-100 text-sm">
          {me.teams.map((team) => (
            <li key={team.id} className="flex items-center justify-between gap-3 py-2">
              <span>
                {team.name} <span className="text-slate-500">· {team.projectKey ?? 'no project'} · {team.role}</span>
              </span>
              {team.id === me.teamId ? (
                <Link to="/" className="btn btn-sm">
                  Open
                </Link>
              ) : (
                <button type="button" className="btn btn-sm" onClick={() => switchTeam.mutate(team.id, { onSuccess: () => void navigate({ to: '/' }) })}>
                  Switch
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>
      <ProjectForm onCreated={() => void navigate({ to: '/welcome', search: { step: 'people' } })} />
    </Page>
  );
}

/** A single step without the list beside it. */
function Page({ title = 'Set up Workberry', actions, children }: { title?: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="mx-auto max-w-2xl px-4 py-8 sm:py-12">
      <header className="mb-6 flex items-start justify-between gap-4">
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {actions}
      </header>
      <main className="card p-5 sm:p-6">{children}</main>
    </div>
  );
}

function SignOut({ me }: { me: Me }) {
  const signOut = useSignOut();
  const navigate = useNavigate();
  if (me.auth === 'env') return null;
  return (
    <button type="button" className="btn btn-ghost shrink-0" onClick={() => signOut.mutate(undefined, { onSettled: () => void navigate({ to: '/sign-in', search: { returnTo: undefined, error: undefined } }) })}>
      Sign out
    </button>
  );
}
