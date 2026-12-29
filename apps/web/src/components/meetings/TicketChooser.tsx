import type { Issue } from '@workberry/api-client';
import clsx from 'clsx';
import { useState } from 'react';
import { useIssues, useMeetingSettings } from '../../api';
import { useDebounced } from '../../lib/hooks';
import { LoadError } from '../LoadError';

const SHOWN = 6;
const FULL_KEY = /^[a-z][a-z0-9_]*-\d+$/i;

interface Offer {
  key: string;
  summary: string;
  why: string;
}

/** Picks the ticket a meeting goes on: the ones other meetings use first, then their own open ones. */
export function TicketChooser({
  title,
  current,
  repeats,
  busy,
  onUse,
  onNever,
  onCancel,
}: {
  title: string;
  current: string | null;
  /** Offers to remember the ticket for every occurrence. */
  repeats: boolean;
  busy: boolean;
  onUse: (key: string, remember: boolean) => void;
  onNever?: (() => void) | undefined;
  onCancel: () => void;
}) {
  const [q, setQ] = useState('');
  const search = useDebounced(q.trim(), 250);
  const [picked, setPicked] = useState(current);
  const [remember, setRemember] = useState(true);
  const rules = useMeetingSettings().data?.rules ?? [];
  const found = useIssues(search ? { view: 'search', q: search } : { view: 'my-open' });

  const used = new Map<string, Offer>();
  if (!search) for (const r of rules) if (r.issueKey && !used.has(r.issueKey)) used.set(r.issueKey, { key: r.issueKey, summary: r.issueSummary ?? '', why: r.title === title ? 'used now' : `used for ${r.title}` });
  const why = (issue: Issue) => [search ? issue.assigneeDisplayName : 'yours', issue.status].filter(Boolean).join(', ');
  const listed: Offer[] = (found.data?.issues ?? []).filter((i) => !used.has(i.key)).map((i) => ({ key: i.key, summary: i.summary, why: why(i) }));
  const typed = search.toUpperCase();
  // A ticket Workberry has not read yet can still be named.
  const named: Offer[] = FULL_KEY.test(search) && found.data && !found.isPlaceholderData && !listed.some((o) => o.key === typed) ? [{ key: typed, summary: '', why: 'read from Jira when you use it' }] : [];
  const offers = [...used.values(), ...named, ...listed].slice(0, SHOWN);
  const chosen = offers.some((o) => o.key === picked) ? picked : null;

  return (
    <div className="space-y-3">
      <h4 className="text-sm font-semibold">Which ticket does {title} go on?</h4>
      <label className="block max-w-md">
        <span className="label">Find a ticket</span>
        <input className="input mt-1 w-full" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Key or words, such as APP-30 or planning" autoComplete="off" spellCheck={false} autoFocus />
      </label>
      <LoadError query={found} what="the tickets" />
      {offers.length > 0 ? (
        <fieldset className={clsx('max-w-2xl divide-y divide-slate-100 rounded-md border border-slate-200 bg-white', found.isPlaceholderData && 'opacity-60')}>
          <legend className="sr-only">Tickets</legend>
          {offers.map((o) => (
            <label key={o.key} className="flex cursor-pointer items-center gap-2.5 px-3 py-2 text-sm hover:bg-slate-50">
              <input type="radio" name="meeting-ticket" className="h-4 w-4 shrink-0 accent-indigo-600" checked={picked === o.key} onChange={() => setPicked(o.key)} />
              <span className="min-w-0 flex-1 truncate">
                <span className="font-medium text-indigo-700">{o.key}</span> {o.summary}
              </span>
              <span className="shrink-0 text-xs text-slate-500">{o.why}</span>
            </label>
          ))}
        </fieldset>
      ) : (
        found.data && <p className="text-sm text-slate-500">{search ? 'No ticket here matches. For one outside your sprint, type its whole key, such as APP-30.' : 'Type to find a ticket.'}</p>
      )}
      {repeats && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-4 w-4 accent-indigo-600" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          Remember it for every {title}
        </label>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-primary" disabled={!chosen || busy} onClick={() => chosen && onUse(chosen, repeats && remember)}>
          {chosen ? `Use ${chosen}` : 'Pick a ticket'}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Cancel
        </button>
        {onNever && (
          <button type="button" className="btn btn-ghost ml-auto" disabled={busy} onClick={onNever}>
            Never log this meeting
          </button>
        )}
      </div>
    </div>
  );
}
