/** Finds a Confluence space by name or key and connects the team to it. */
import { Check, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { Space } from '@workberry/api-client';
import { useSpaces, useUpdateConfluenceSettings } from '../../api';
import { LoadError } from '../LoadError';
import { errorMessage, useToast } from '../Toast';

/** Spaces matching every word typed, in the name or the key; an exact key comes first. */
function matching(spaces: Space[], text: string): Space[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = spaces.filter((s) => words.every((w) => `${s.name} ${s.key}`.toLowerCase().includes(w)));
  const exact = (s: Space) => Number(s.key.toLowerCase() === words.join(' '));
  return hits.sort((a, b) => exact(b) - exact(a));
}

export function SpacePicker({ currentId, onDone }: { currentId: string | null; onDone: () => void }) {
  const spaces = useSpaces();
  const update = useUpdateConfluenceSettings();
  const toast = useToast();
  const [text, setText] = useState('');
  const shown = useMemo(() => matching(spaces.data ?? [], text), [spaces.data, text]);

  const connect = async (space: Space | null) => {
    try {
      // Awaited rather than given callbacks: this list is gone by the time the answer is in.
      await update.mutateAsync({ spaceId: space?.id ?? null });
      toast.push('success', space ? `Connected to ${space.name}` : 'Confluence space disconnected');
      onDone();
    } catch (error) {
      toast.push('error', space ? `Could not connect to ${space.name}` : 'Could not disconnect the space', errorMessage(error));
    }
  };

  return (
    <div className="mt-4 space-y-3">
      <label className="block">
        <span className="label">Find your team’s space</span>
        <span className="relative mt-1 block">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input type="search" className="input w-full pl-8" placeholder="Name or key" value={text} onChange={(e) => setText(e.target.value)} disabled={!spaces.data} />
        </span>
      </label>
      <LoadError query={spaces} what="the spaces" />
      {spaces.data ? (
        <>
          <ul className="max-h-64 divide-y divide-slate-100 overflow-y-auto rounded-md border border-slate-200" aria-label="Spaces">
            {shown.map((space) => (
              <li key={space.id}>
                <button
                  type="button"
                  className="flex w-full items-center gap-3 px-3 py-2 text-left text-sm hover:bg-slate-50 focus:outline-none focus-visible:bg-indigo-50 disabled:cursor-default"
                  onClick={() => (space.id === currentId ? onDone() : void connect(space))}
                  disabled={update.isPending}
                >
                  <span className="min-w-0 flex-1 truncate font-medium text-slate-800">{space.name}</span>
                  <span className="max-w-32 shrink-0 truncate font-mono text-xs text-slate-500">{space.key}</span>
                  {space.id === currentId ? (
                    <span className="inline-flex w-18 shrink-0 items-center gap-1 text-xs text-emerald-700">
                      <Check className="h-3.5 w-3.5" />
                      Current
                    </span>
                  ) : (
                    <span className="w-18 shrink-0 text-xs font-medium text-indigo-700">{update.isPending && update.variables.spaceId === space.id ? 'Connecting…' : 'Connect'}</span>
                  )}
                </button>
              </li>
            ))}
            {shown.length === 0 && <li className="px-3 py-3 text-sm text-slate-500">No space matches “{text}”.</li>}
          </ul>
          <p className="text-xs text-slate-500">
            {text.trim() ? `${shown.length} of ${spaces.data.length} spaces.` : `${spaces.data.length} spaces.`} Personal spaces are left out.
          </p>
        </>
      ) : (
        !spaces.isError && <div className="h-32 animate-pulse rounded bg-slate-100" />
      )}
      {currentId && (
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-sm" onClick={onDone} disabled={update.isPending}>
            Cancel
          </button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => void connect(null)} disabled={update.isPending} title="Workberry forgets the space; nothing changes in Confluence">
            Disconnect
          </button>
        </div>
      )}
    </div>
  );
}
