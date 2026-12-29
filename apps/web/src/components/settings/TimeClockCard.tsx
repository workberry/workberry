/**
 * Settings → Time clock: how Check in and Check out reach the company clock. By default they open
 * the clock page; a lead can teach Workberry the clock's own requests, and the buttons then send
 * the punch themselves. Secrets are never typed here: a template says `{{env:KEY}}` and the value
 * lives in the env file. Nothing is ever sent on its own — only the buttons send.
 */
import type { ClockAttempt, ClockAuth, ClockPreview, ClockRequestShape, TimeClockConfig } from '@workberry/api-client';
import clsx from 'clsx';
import { useState } from 'react';
import { useClockPreview, useClockTest, useSaveTimeClock, useTimeClock } from '../../api';
import { LoadError } from '../LoadError';
import { errorMessage, useToast } from '../Toast';
import { Field, LeadsOnly } from './Field';

const emptyRequest = (): ClockRequestShape => ({ method: 'POST', url: '', headers: [], body: null });

const AUTH_NAMES: Record<ClockAuth['kind'], string> = {
  none: 'Nothing, or it is written into the request',
  apiKey: 'An API key in a header',
  bearer: 'A bearer token that does not expire',
  cookie: 'A browser cookie',
  token: 'A token fetched first (sign-in or OAuth)',
};

const defaultAuth = (kind: ClockAuth['kind']): ClockAuth => {
  switch (kind) {
    case 'none':
      return { kind };
    case 'apiKey':
      return { kind, header: 'X-API-KEY', envKey: 'TIME_CLOCK_API_KEY' };
    case 'bearer':
      return { kind, envKey: 'TIME_CLOCK_TOKEN' };
    case 'cookie':
      return { kind, envKey: 'TIME_CLOCK_COOKIE' };
    case 'token':
      return { kind, request: emptyRequest(), tokenPath: 'access_token', lifetimeMinutes: 30 };
  }
};

export function TimeClockCard({ lead }: { lead: boolean }) {
  return (
    <section className="card p-5">
      <h2 className="text-lg font-semibold">Time clock</h2>
      <p className="mt-1 text-sm text-slate-500">
        Check in and Check out open the clock page, and you punch there. If your clock also takes requests, Workberry can send the punch itself when you press the
        button — never on its own.
      </p>
      <TimeClockSetup lead={lead} />
    </section>
  );
}

/** The setup itself, also embedded in the guide's Extras step. */
export function TimeClockSetup({ lead }: { lead: boolean }) {
  const timeclock = useTimeClock();
  const save = useSaveTimeClock();
  const toast = useToast();
  const [form, setForm] = useState<TimeClockConfig | null>(null);

  const saveConfig = (config: TimeClockConfig | null, done: string) =>
    save.mutate(config, {
      onSuccess: () => {
        toast.push('success', done);
        setForm(null);
      },
      onError: (error) => toast.push('error', 'Could not save the time clock', errorMessage(error)),
    });

  return (
    <>
      {timeclock.isError ? (
        <LoadError query={timeclock} what="the time clock setup" className="mt-4" />
      ) : !timeclock.data ? (
        <div className="mt-4 h-16 animate-pulse rounded bg-slate-100" />
      ) : form ? (
        <ConfigEditor form={form} onChange={setForm} saving={save.isPending} onSave={() => saveConfig(form, 'Time clock saved')} onCancel={() => setForm(null)} />
      ) : (
        <ConfigSummary
          config={timeclock.data.config}
          envKeys={timeclock.data.envKeys}
          lead={lead}
          onEdit={(config) => setForm(config)}
          onRemove={() => saveConfig(null, 'Back to opening the clock page')}
        />
      )}
    </>
  );
}

// ---- The saved setup: what it does, previews, and real test punches ------------------------------

function ConfigSummary({
  config,
  envKeys,
  lead,
  onEdit,
  onRemove,
}: {
  config: TimeClockConfig | null;
  envKeys: Array<{ key: string; set: boolean }>;
  lead: boolean;
  onEdit: (config: TimeClockConfig) => void;
  onRemove: () => void;
}) {
  if (!config) {
    return (
      <div className="mt-4 space-y-3">
        {lead ? (
          <button type="button" className="btn" onClick={() => onEdit({ mode: 'direct', auth: { kind: 'none' }, checkIn: emptyRequest(), checkOut: emptyRequest() })}>
            Teach Workberry the clock’s requests
          </button>
        ) : (
          <LeadsOnly>A team lead can teach Workberry the clock’s own requests here.</LeadsOnly>
        )}
      </div>
    );
  }
  const missing = envKeys.filter((k) => !k.set);
  return (
    <div className="mt-4 space-y-4 text-sm">
      <p>
        {config.mode === 'direct' ? (
          <>
            <span className="font-medium">Workberry sends the punch</span> when a button is pressed
            {config.checkIn && config.checkOut ? ', for check-in and check-out.' : config.checkIn ? ', for check-in only.' : ', for check-out only.'}
          </>
        ) : (
          <>
            The buttons <span className="font-medium">open the clock page</span>; the requests below are saved but not used until the mode changes.
          </>
        )}{' '}
        Signed in as: {AUTH_NAMES[config.auth.kind].toLowerCase()}.
      </p>
      {envKeys.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-slate-500">Secrets, from the env file:</span>
          {envKeys.map(({ key, set }) => (
            <span key={key} className={clsx('rounded px-1.5 py-0.5 font-mono text-[11px]', set ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700')}>
              {key}
              {set ? '' : ' — not set'}
            </span>
          ))}
        </div>
      )}
      {missing.length > 0 && <p className="text-xs text-amber-700">Add the missing names to the env file (the one with the Jira token), then restart Workberry.</p>}
      <TryItOut config={config} lead={lead} />
      {lead && (
        <div className="flex items-center gap-2 border-t border-slate-100 pt-3">
          <button type="button" className="btn" onClick={() => onEdit(structuredClone(config))}>
            Change
          </button>
          <button type="button" className="btn btn-ghost" onClick={onRemove}>
            Back to just opening the page
          </button>
        </div>
      )}
    </div>
  );
}

/** A dry run shows the request with secrets masked and sends nothing; a test punch is real. */
function TryItOut({ config, lead }: { config: TimeClockConfig; lead: boolean }) {
  const preview = useClockPreview();
  const test = useClockTest();
  const toast = useToast();
  const [shown, setShown] = useState<ClockPreview | null>(null);
  const [attempt, setAttempt] = useState<{ kind: 'in' | 'out'; result: ClockAttempt } | null>(null);
  const kinds = (['in', 'out'] as const).filter((kind) => (kind === 'in' ? config.checkIn : config.checkOut));

  if (!kinds.length) return null;
  const dryRun = (kind: 'in' | 'out') =>
    preview.mutate(kind, {
      onSuccess: setShown,
      onError: (error) => toast.push('error', 'Could not work the request out', errorMessage(error)),
    });
  const sendTest = (kind: 'in' | 'out') =>
    test.mutate(kind, {
      onSuccess: (result) => {
        setAttempt({ kind, result });
        toast.push(result.ok ? 'success' : 'error', result.ok ? `The clock took the test check-${kind} (HTTP ${result.status})` : (result.reason ?? 'The test failed'));
      },
      onError: (error) => toast.push('error', 'The test could not be sent', errorMessage(error)),
    });

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-slate-500">Dry run (nothing is sent):</span>
        {kinds.map((kind) => (
          <button key={kind} type="button" className="btn btn-ghost" disabled={preview.isPending} onClick={() => dryRun(kind)}>
            Preview check-{kind}
          </button>
        ))}
        {lead && (
          <>
            <span className="ml-2 text-xs text-slate-500">Real test punch:</span>
            {kinds.map((kind) => (
              <button key={kind} type="button" className="btn" disabled={test.isPending} onClick={() => sendTest(kind)} title="Sends this request to the clock for real">
                Send a test check-{kind}
              </button>
            ))}
          </>
        )}
      </div>
      {shown && (
        <div className="space-y-2">
          {shown.tokenStep && <RequestPreview title="First, the token request" request={shown.tokenStep} />}
          <RequestPreview title={`Then the check-${shown.kind}`} request={shown} />
          {shown.missing.length > 0 && <p className="text-xs text-amber-700">Not set in the env file yet: {shown.missing.join(', ')}. Sending would refuse.</p>}
        </div>
      )}
      {attempt && (
        <p className={clsx('rounded-md px-3 py-2 text-xs', attempt.result.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-800')}>
          Test check-{attempt.kind}: {attempt.result.ok ? 'the clock took it' : (attempt.result.reason ?? 'failed')} ({attempt.result.status || 'no answer'},{' '}
          {attempt.result.ms} ms){attempt.result.body ? ` — ${attempt.result.body.slice(0, 160)}` : ''}
        </p>
      )}
    </div>
  );
}

function RequestPreview({ title, request }: { title: string; request: { method: string; url: string; headers: Array<{ name: string; value: string }>; body: string | null } }) {
  return (
    <div className="rounded-md bg-slate-50 p-3 font-mono text-[11px] leading-5 text-slate-700">
      <div className="mb-1 font-sans text-[11px] font-medium text-slate-500">{title} — secrets shown as ••••••</div>
      <div className="break-all">
        <span className="font-semibold">{request.method}</span> {request.url}
      </div>
      {request.headers.map((h, i) => (
        <div key={i} className="break-all text-slate-500">
          {h.name}: {h.value}
        </div>
      ))}
      {request.body && <pre className="mt-1 break-all whitespace-pre-wrap text-slate-600">{request.body}</pre>}
    </div>
  );
}

// ---- The editor ----------------------------------------------------------------------------------

function ConfigEditor({
  form,
  onChange,
  saving,
  onSave,
  onCancel,
}: {
  form: TimeClockConfig;
  onChange: (form: TimeClockConfig) => void;
  saving: boolean;
  onSave: () => void;
  onCancel: () => void;
}) {
  return (
    <form
      className="mt-4 space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        onSave();
      }}
    >
      <fieldset className="space-y-1">
        <legend className="label">What the buttons do</legend>
        {(
          [
            ['open', 'Open the clock page — the punch is made there'],
            ['direct', 'Send the punch from Workberry when I press the button'],
          ] as const
        ).map(([mode, words]) => (
          <label key={mode} className="flex items-center gap-2 text-sm">
            <input type="radio" name="clock-mode" checked={form.mode === mode} onChange={() => onChange({ ...form, mode })} />
            {words}
          </label>
        ))}
      </fieldset>

      <Field label="How the clock knows it is you">
        <select className="input w-full" value={form.auth.kind} onChange={(e) => onChange({ ...form, auth: defaultAuth(e.target.value as ClockAuth['kind']) })}>
          {(Object.keys(AUTH_NAMES) as Array<ClockAuth['kind']>).map((kind) => (
            <option key={kind} value={kind}>
              {AUTH_NAMES[kind]}
            </option>
          ))}
        </select>
      </Field>
      <AuthFields auth={form.auth} onChange={(auth) => onChange({ ...form, auth })} />

      <RequestEditor label="Check-in request" value={form.checkIn} onChange={(checkIn) => onChange({ ...form, checkIn })} />
      <RequestEditor label="Check-out request" value={form.checkOut} onChange={(checkOut) => onChange({ ...form, checkOut })} />

      <p className="rounded-md bg-slate-50 px-3 py-2 text-[11px] leading-5 text-slate-600">
        Placeholders: <code>{'{{date}}'}</code> today, as 2026-01-31 · <code>{'{{time}}'}</code> now, as 09:30 · <code>{'{{kind}}'}</code> in or out ·{' '}
        <code>{'{{env:KEY}}'}</code> a secret from the env file · <code>{'{{token}}'}</code> the fetched token. Secrets are never saved here.
      </p>

      <div className="flex items-center gap-2">
        <button type="submit" className="btn btn-primary" disabled={saving}>
          {saving ? 'Saving…' : 'Save time clock'}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={saving}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function AuthFields({ auth, onChange }: { auth: ClockAuth; onChange: (auth: ClockAuth) => void }) {
  const envHint = 'Only this name is saved. Put the value in the env file, next to the Jira token, and restart Workberry.';
  if (auth.kind === 'none') return null;
  if (auth.kind === 'apiKey') {
    return (
      <div className="grid grid-cols-2 gap-4">
        <Field label="Header name">
          <input className="input w-full" value={auth.header} onChange={(e) => onChange({ ...auth, header: e.target.value })} required maxLength={80} />
        </Field>
        <Field label="Env name of the key" hint={envHint}>
          <EnvKeyInput value={auth.envKey} onChange={(envKey) => onChange({ ...auth, envKey })} />
        </Field>
      </div>
    );
  }
  if (auth.kind === 'bearer' || auth.kind === 'cookie') {
    return (
      <Field label={auth.kind === 'bearer' ? 'Env name of the token' : 'Env name of the cookie'} hint={envHint}>
        <EnvKeyInput value={auth.envKey} onChange={(envKey) => onChange({ ...auth, envKey })} />
      </Field>
    );
  }
  return (
    <div className="space-y-4 rounded-md border border-slate-200 p-3">
      <RequestEditor label="Token request" value={auth.request} onChange={(request) => onChange({ ...auth, request: request ?? emptyRequest() })} always />
      <div className="grid grid-cols-2 gap-4">
        <Field label="Where the token is in the answer" hint='A path into the JSON answer, like access_token or data.jwt; empty = the whole answer'>
          <input className="input w-full" value={auth.tokenPath} onChange={(e) => onChange({ ...auth, tokenPath: e.target.value })} maxLength={200} />
        </Field>
        <Field label="Good for (minutes)" hint="The token is fetched again after this long">
          <input
            type="number"
            min={1}
            max={1440}
            className="input w-full"
            value={auth.lifetimeMinutes}
            onChange={(e) => onChange({ ...auth, lifetimeMinutes: Math.max(1, Math.min(1440, Number(e.target.value) || 1)) })}
            required
          />
        </Field>
      </div>
    </div>
  );
}

const EnvKeyInput = ({ value, onChange }: { value: string; onChange: (value: string) => void }) => (
  <input
    className="input w-full font-mono"
    value={value}
    onChange={(e) => onChange(e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, ''))}
    required
    maxLength={64}
    pattern="[A-Z][A-Z0-9_]*"
  />
);

/** One request template. Without `always` it can be turned off (null): the clock may only take one kind. */
function RequestEditor({
  label,
  value,
  onChange,
  always,
}: {
  label: string;
  value: ClockRequestShape | null;
  onChange: (value: ClockRequestShape | null) => void;
  always?: boolean;
}) {
  if (!value) {
    return (
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={false} onChange={() => onChange(emptyRequest())} />
        <span className="label m-0">{label}</span>
        <span className="text-xs text-slate-400">— the clock does not take this one</span>
      </label>
    );
  }
  return (
    <fieldset className="space-y-2 rounded-md border border-slate-200 p-3">
      <legend className="label flex items-center gap-2 px-1">
        {always ? (
          label
        ) : (
          <label className="flex items-center gap-2">
            <input type="checkbox" checked onChange={() => onChange(null)} />
            {label}
          </label>
        )}
      </legend>
      <div className="flex gap-2">
        <select className="input w-24" aria-label={`${label} method`} value={value.method} onChange={(e) => onChange({ ...value, method: e.target.value as ClockRequestShape['method'] })}>
          {(['POST', 'PUT', 'GET'] as const).map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
        <input
          className="input w-full font-mono text-xs"
          aria-label={`${label} address`}
          placeholder="https://clock.example.com/api/punch"
          value={value.url}
          onChange={(e) => onChange({ ...value, url: e.target.value })}
          required
          maxLength={500}
        />
      </div>
      {value.headers.map((header, index) => (
        <div key={index} className="flex gap-2">
          <input
            className="input w-48 font-mono text-xs"
            aria-label="Header name"
            placeholder="Content-Type"
            value={header.name}
            onChange={(e) => onChange({ ...value, headers: value.headers.map((h, i) => (i === index ? { ...h, name: e.target.value } : h)) })}
            required
            maxLength={80}
          />
          <input
            className="input w-full font-mono text-xs"
            aria-label="Header value"
            placeholder="application/json"
            value={header.value}
            onChange={(e) => onChange({ ...value, headers: value.headers.map((h, i) => (i === index ? { ...h, value: e.target.value } : h)) })}
            maxLength={1000}
          />
          <button type="button" className="btn btn-ghost" aria-label="Remove this header" onClick={() => onChange({ ...value, headers: value.headers.filter((_, i) => i !== index) })}>
            ×
          </button>
        </div>
      ))}
      <div className="flex items-center gap-3">
        {value.headers.length < 10 && (
          <button type="button" className="text-xs text-indigo-600 hover:underline" onClick={() => onChange({ ...value, headers: [...value.headers, { name: '', value: '' }] })}>
            + header
          </button>
        )}
        {value.body === null ? (
          <button type="button" className="text-xs text-indigo-600 hover:underline" onClick={() => onChange({ ...value, body: '{\n  "type": "{{kind}}"\n}' })}>
            + body
          </button>
        ) : (
          <button type="button" className="text-xs text-indigo-600 hover:underline" onClick={() => onChange({ ...value, body: null })}>
            no body
          </button>
        )}
      </div>
      {value.body !== null && (
        <textarea
          className="input w-full font-mono text-xs"
          aria-label={`${label} body`}
          rows={4}
          value={value.body}
          onChange={(e) => onChange({ ...value, body: e.target.value })}
          maxLength={4000}
        />
      )}
    </fieldset>
  );
}
