import { useQueryClient } from '@tanstack/react-query';
import { Link, useLocation, useNavigate } from '@tanstack/react-router';
import clsx from 'clsx';
import { LogOut, RefreshCw, WifiOff } from 'lucide-react';
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { useLiveUpdates, useMe, useRefreshSync, useSignOut, useSwitchTeam, useSyncStatus } from '../api';
import { useTick } from '../lib/hooks';
import { relativeTime } from '../lib/format';
import { ReminderBanner } from './ReminderBanner';
import { errorMessage, useToast } from './Toast';
import { PunchBanner } from './workday/PunchBanner';

type NavTo = '/' | '/dashboard' | '/plan' | '/team' | '/confluence' | '/reports' | '/settings';

function NavLink({ to, label }: { to: NavTo; label: string }) {
  return (
    <Link
      to={to}
      activeOptions={{ exact: to === '/' }}
      className="shrink-0 rounded-md px-1.5 py-1 text-slate-600 sm:px-2.5 hover:bg-slate-100 hover:text-slate-900"
      activeProps={{ className: 'shrink-0 rounded-md px-1.5 py-1 sm:px-2.5 bg-slate-900 text-white hover:bg-slate-900 hover:text-white' }}
    >
      {label}
    </Link>
  );
}

function SyncPill() {
  const status = useSyncStatus();
  const refresh = useRefreshSync();
  const toast = useToast();
  useTick();
  const running = status.data?.running || refresh.isPending;
  const lastRun = status.data?.runs[0];
  const failed = lastRun?.status === 'failed';

  return (
    <button
      type="button"
      onClick={() =>
        refresh.mutate(false, {
          onSuccess: (r) => toast.push('success', 'Synced with Jira', `${r.worklogs} worklog${r.worklogs === 1 ? '' : 's'} updated`),
          onError: (e) => toast.push('error', 'Sync failed', errorMessage(e)),
        })
      }
      disabled={running}
      title={failed ? `Last sync failed: ${lastRun?.error ?? 'unknown error'}` : 'Pull the latest worklogs from Jira'}
      className={clsx(
        'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs',
        failed ? 'border-rose-200 bg-rose-50 text-rose-700' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50',
      )}
    >
      <RefreshCw className={clsx('h-3.5 w-3.5', running && 'animate-spin')} />
      {running ? (
        'Syncing…'
      ) : failed ? (
        'Sync failed'
      ) : (
        <span>
          <span className="hidden sm:inline">Synced </span>
          {relativeTime(status.data?.lastOkAt)}
        </span>
      )}
    </button>
  );
}

/** Switch between the teams a person belongs to, or go and create one. */
function TeamSwitcher() {
  const me = useMe();
  const switchTeam = useSwitchTeam();
  const navigate = useNavigate();
  const toast = useToast();
  if (!me.data) return null;
  const teams = me.data.teams;
  if (me.data.auth === 'env' || teams.length <= 1) {
    return me.data.teamName ? <span className="hidden text-slate-500 md:inline">{me.data.teamName}</span> : null;
  }
  return (
    <select
      aria-label="Team"
      className="input h-7 min-w-0 shrink truncate py-0 text-xs"
      value={me.data.teamId ?? ''}
      disabled={switchTeam.isPending}
      onChange={(e) => {
        if (e.target.value === '__new') {
          void navigate({ to: '/welcome' });
          return;
        }
        switchTeam.mutate(e.target.value, { onError: (error) => toast.push('error', 'Could not switch team', errorMessage(error)) });
      }}
    >
      {teams.map((team) => (
        <option key={team.id} value={team.id}>
          {team.name}
        </option>
      ))}
      <option value="__new">Create a team…</option>
    </select>
  );
}

function SignOutButton() {
  const me = useMe();
  const signOut = useSignOut();
  const navigate = useNavigate();
  if (!me.data || me.data.auth === 'env') return null;
  return (
    <button
      type="button"
      title="Sign out"
      aria-label="Sign out"
      className="shrink-0 rounded-md p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
      disabled={signOut.isPending}
      onClick={() => signOut.mutate(undefined, { onSettled: () => void navigate({ to: '/sign-in', search: { returnTo: undefined, error: undefined } }) })}
    >
      <LogOut className="h-4 w-4" />
    </button>
  );
}

/** The page keeps what it has while the server is away, so say that it may be old. */
function ConnectionNotice() {
  const qc = useQueryClient();
  return (
    <div role="status" className="border-t border-rose-200 bg-rose-50">
      <div className="mx-auto flex max-w-7xl items-center gap-3 px-4 py-2 text-sm text-rose-900">
        <WifiOff className="h-4 w-4 shrink-0" />
        <span className="flex-1">Workberry cannot be reached. What you see may be out of date, and nothing can be saved until it is back.</span>
        <button type="button" className="btn btn-sm" onClick={() => void qc.refetchQueries({ type: 'active' })}>
          Try again
        </button>
      </div>
    </div>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const me = useMe();
  const lost = useLiveUpdates();
  const { pathname } = useLocation();
  const nav = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const open = nav.current?.querySelector<HTMLElement>('[aria-current="page"]');
    if (nav.current && open) nav.current.scrollLeft = open.offsetLeft - (nav.current.clientWidth - open.offsetWidth) / 2;
  }, [pathname]);
  return (
    <div className="min-h-screen">
      <header className="z-20 border-b border-slate-200 bg-white/90 backdrop-blur lg:sticky lg:top-0">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2 lg:h-12 lg:flex-nowrap lg:gap-6 lg:py-0">
          <Link to="/" className="text-base font-semibold tracking-tight">
            Workberry
          </Link>
          {/* On a phone the pages do not all fit: the row scrolls, and keeps the open one in sight. */}
          <nav ref={nav} className="relative order-last -mx-4 flex w-[calc(100%+2rem)] items-center overflow-x-auto px-2.5 text-[13px] [scrollbar-width:none] sm:gap-1 sm:text-sm lg:order-none lg:mx-0 lg:w-auto lg:shrink-0 lg:overflow-visible lg:px-0">
            <NavLink to="/" label="Today" />
            <NavLink to="/dashboard" label="Dashboard" />
            <NavLink to="/plan" label="Plan" />
            <NavLink to="/team" label="Team" />
            <NavLink to="/confluence" label="Confluence" />
            <NavLink to="/reports" label="Reports" />
            <NavLink to="/settings" label="Settings" />
          </nav>
          <div className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-2 text-sm text-slate-600 md:gap-3">
            <TeamSwitcher />
            <SyncPill />
            {me.data && (
              <span className="flex shrink-0 items-center gap-2" title={me.data.displayName}>
                {me.data.avatarUrl ? (
                  <img src={me.data.avatarUrl} alt="" className="h-6 w-6 rounded-full" />
                ) : (
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-indigo-100 text-xs font-semibold text-indigo-700">
                    {me.data.displayName.slice(0, 1)}
                  </span>
                )}
                <span className="hidden lg:inline">{me.data.displayName}</span>
              </span>
            )}
            <SignOutButton />
          </div>
        </div>
        {lost && <ConnectionNotice />}
      </header>
      <PunchBanner />
      <ReminderBanner />
      <main className="mx-auto max-w-7xl px-4 py-6">{children}</main>
    </div>
  );
}
