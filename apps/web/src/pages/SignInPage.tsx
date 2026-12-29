/** Sign in with an Atlassian API token, or with Atlassian OAuth when the deployment has it. */
import { Navigate, useNavigate, useSearch } from '@tanstack/react-router';
import { useState, type FormEvent } from 'react';
import { authRedirect, useAuthConfig, useSignIn } from '../api';
import { Field } from '../components/settings/Field';
import { errorMessage } from '../components/Toast';
import { signInRoute } from '../router';

export function SignInPage() {
  const search = useSearch({ from: signInRoute.id });
  const navigate = useNavigate();
  const config = useAuthConfig();
  const signIn = useSignIn();
  const [email, setEmail] = useState('');
  const [apiToken, setApiToken] = useState('');
  const returnTo = search.returnTo && search.returnTo.startsWith('/') ? search.returnTo : '/';
  const error = signIn.error ? errorMessage(signIn.error) : search.error;

  if (authRedirect(config.error) === '/welcome') return <Navigate to="/welcome" />;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    signIn.mutate(
      { email: email.trim(), apiToken: apiToken.trim(), client: 'web' },
      {
        onSuccess: (result) => {
          setApiToken('');
          void navigate({ to: result.teamId ? returnTo : '/welcome' });
        },
      },
    );
  };

  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-4 py-10">
      <div className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight">Workberry</h1>
        <p className="mt-1 text-sm text-slate-500">
          {config.data ? (
            <>
              Sign in with your Atlassian account on <span className="font-medium text-slate-700">{config.data.siteUrl.replace(/^https?:\/\//, '')}</span>.
            </>
          ) : (
            'Loading…'
          )}
        </p>
      </div>

      {error && (
        <div role="alert" className="mb-4 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
          {error}
        </div>
      )}

      {config.data?.oauth && (
        <a
          href={`/api/v1/auth/atlassian/start?client=web&returnTo=${encodeURIComponent(returnTo)}`}
          className="btn btn-primary mb-4 justify-center"
          data-testid="oauth-button"
        >
          Sign in with Atlassian
        </a>
      )}

      {config.data?.tokenSignIn ? (
        <form onSubmit={submit} className="card space-y-4 p-5">
          {config.data.oauth && <p className="text-center text-xs text-slate-400">or use an API token</p>}
          <Field label="Atlassian email">
            <input className="input w-full" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </Field>
          <Field
            label="API token"
            hint="Created at id.atlassian.com → Security → API tokens. It is stored encrypted on this server and only used for your own Jira requests."
          >
            <input className="input w-full" type="password" autoComplete="current-password" value={apiToken} onChange={(e) => setApiToken(e.target.value)} required minLength={10} />
          </Field>
          <button type="submit" className="btn btn-primary w-full justify-center" disabled={signIn.isPending}>
            {signIn.isPending ? 'Checking with Jira…' : 'Sign in'}
          </button>
          <p className="text-xs text-slate-400">
            <a className="underline" href="https://id.atlassian.com/manage-profile/security/api-tokens" target="_blank" rel="noreferrer">
              Create an API token
            </a>{' '}
            in your Atlassian profile if you do not have one.
          </p>
        </form>
      ) : config.data && !config.data.oauth ? (
        <div className="card p-5 text-sm text-slate-600">
          Sign-in is not enabled on this server. Set <code className="rounded bg-slate-100 px-1 text-xs">APP_SECRET</code> in the API environment to let people sign in
          with their own Atlassian account.
        </div>
      ) : null}

      {config.data?.envUser && (
        <p className="mt-4 text-center text-xs text-slate-400">
          This server also runs in single-user mode: without signing in you act as the configured token owner.{' '}
          <a className="underline" href="/">
            Continue as that user
          </a>
          .
        </p>
      )}
    </div>
  );
}
