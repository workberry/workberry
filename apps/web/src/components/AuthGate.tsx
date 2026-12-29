/** Sends people without a session to sign-in, and people who are not set up yet to the guide. */
import { Navigate, useRouter } from '@tanstack/react-router';
import { Fragment, useState, type ReactNode } from 'react';
import { authRedirect, useMe } from '../api';
import { errorMessage } from './Toast';

export function AuthGate({ children }: { children: ReactNode }) {
  const me = useMe();

  const to = authRedirect(me.error);
  if (to === '/sign-in') return <ToSignIn />;
  if (to === '/welcome') return <Navigate to="/welcome" />;
  // Once someone is in, a failed refresh must not take the page and its open forms away.
  if (me.error && !me.data) {
    return (
      <div className="mx-auto max-w-md px-4 py-20 text-center">
        <p className="text-sm text-rose-700">{errorMessage(me.error)}</p>
        <button type="button" className="btn mt-4" onClick={() => void me.refetch()}>
          Try again
        </button>
      </div>
    );
  }
  if (!me.data) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-6">
        <div className="h-8 w-48 animate-pulse rounded bg-slate-100" />
        <div className="mt-6 h-64 animate-pulse rounded bg-slate-100" />
      </div>
    );
  }
  if (!me.data.teamId || !me.data.onboarded) return <Navigate to="/welcome" />;
  // Selections, drafts and open panels belong to one team: a new team starts from a fresh screen.
  return <Fragment key={me.data.teamId}>{children}</Fragment>;
}

/** The address is taken once: it already changes on the way to sign-in, and following it would never end. */
function ToSignIn() {
  const router = useRouter();
  const [returnTo] = useState(() => router.state.location.href);
  return <Navigate to="/sign-in" search={{ returnTo, error: undefined }} />;
}
