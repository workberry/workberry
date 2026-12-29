/** Whose Atlassian credential this browser uses, and how to change it. */
import { Link, useNavigate } from '@tanstack/react-router';
import { useMe, useSignOut } from '../../api';
import { desktop } from '../../lib/desktop';
import { relativeTime } from '../../lib/format';

const LABELS: Record<string, string> = {
  token: 'API token',
  oauth: 'Atlassian OAuth',
  env: 'Server token (single-user mode)',
  none: 'No credential',
};

export function ConnectionCard() {
  const me = useMe();
  const signOut = useSignOut();
  const navigate = useNavigate();
  const connection = me.data?.connection;
  return (
    <section className="card p-5">
      <h2 className="text-lg font-semibold">Atlassian connection</h2>
      <p className="mt-1 text-sm text-slate-500">Every Jira read and write from {desktop ? 'this app' : 'this browser'} uses this credential, so Jira attributes worklogs and comments to you.</p>
      {me.data && connection ? (
        <div className="mt-4 space-y-3 text-sm">
          <dl className="grid grid-cols-[8rem_1fr] gap-y-1">
            <dt className="text-slate-500">Signed in as</dt>
            <dd className="font-medium">{me.data.displayName}</dd>
            <dt className="text-slate-500">Credential</dt>
            <dd>
              <span className="badge bg-slate-100 text-slate-700">{LABELS[connection.type] ?? connection.type}</span>
              {connection.createdAt && <span className="ml-2 text-slate-500">added {relativeTime(connection.createdAt)}</span>}
            </dd>
            <dt className="text-slate-500">Site</dt>
            <dd className="text-slate-700">{connection.siteUrl}</dd>
            {connection.expiresAt && (
              <>
                <dt className="text-slate-500">Access token</dt>
                <dd className="text-slate-700">renews automatically (current one expires {relativeTime(connection.expiresAt)})</dd>
              </>
            )}
            <dt className="text-slate-500">Session</dt>
            <dd className="text-slate-700">{me.data.auth === 'env' ? 'none: this server acts as its configured token owner' : me.data.auth === 'cookie' ? 'browser cookie' : 'bearer token'}</dd>
          </dl>
          <div className="flex flex-wrap gap-2 pt-1">
            <Link to="/sign-in" search={{ returnTo: '/settings', error: undefined }} className="btn">
              {me.data.auth === 'env' ? 'Sign in with my own account' : 'Sign in as someone else'}
            </Link>
            {me.data.auth !== 'env' && (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={signOut.isPending}
                onClick={() => signOut.mutate(undefined, { onSettled: () => void navigate({ to: '/sign-in', search: { returnTo: undefined, error: undefined } }) })}
              >
                Sign out
              </button>
            )}
          </div>
          {me.data.auth === 'env' && (
            <p className="text-xs text-slate-400">
              Single-user mode uses <code className="rounded bg-slate-100 px-1">JIRA_API_TOKEN</code> from the server environment for anyone who opens this page. Remove it
              (and keep <code className="rounded bg-slate-100 px-1">APP_SECRET</code>) to require everyone to sign in.
            </p>
          )}
        </div>
      ) : (
        <div className="mt-4 h-24 animate-pulse rounded bg-slate-100" />
      )}
    </section>
  );
}
