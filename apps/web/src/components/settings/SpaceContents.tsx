/** The pages of the connected space as a tree, and the one new capacity reports go under. */
import clsx from 'clsx';
import { ChevronRight, FileText, Folder, House, RotateCw } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { SpaceEntry } from '@workberry/api-client';
import { useSpacePages, useUpdateConfluenceSettings } from '../../api';
import { fmtDay } from '../../lib/format';
import { LoadError } from '../LoadError';
import { errorMessage, useToast } from '../Toast';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function SpaceContents({ spaceId, parentPageId, lead }: { spaceId: string; parentPageId: string | null; lead: boolean }) {
  const contents = useSpacePages(spaceId);
  const update = useUpdateConfluenceSettings();
  const toast = useToast();
  const [picking, setPicking] = useState(false);
  if (!contents.data) {
    return contents.isError ? <LoadError query={contents} what="the pages of the space" /> : <div className="h-48 animate-pulse rounded bg-slate-100" />;
  }
  const { entries, homePageId, truncated } = contents.data;
  const pages = entries.filter((e) => e.kind === 'page').length;
  const folders = entries.length - pages;
  // Without a chosen parent, Confluence puts a new page under the space's home page.
  const targetId = parentPageId ?? homePageId;
  const target = entries.find((e) => e.id === targetId);

  const pick = (page: SpaceEntry) =>
    update.mutate(
      { parentPageId: page.id === homePageId ? null : page.id },
      {
        onSuccess: () => {
          toast.push('success', `New capacity reports go under “${page.title}”`);
          setPicking(false);
        },
        onError: (error) => toast.push('error', 'Could not save the page for capacity reports', errorMessage(error)),
      },
    );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm">
        <p className="min-w-0 text-slate-600">
          {picking ? (
            'Choose the page new capacity reports go under.'
          ) : target ? (
            <>
              New capacity reports go under <span className="font-medium text-slate-900">{target.title}</span>
              {target.id === homePageId && ', the space’s home page'}.
            </>
          ) : (
            <span className="text-amber-700">{truncated ? 'The page for capacity reports is not among the pages listed here.' : 'The page for capacity reports is no longer in this space. Choose another.'}</span>
          )}
        </p>
        {lead && (
          <button type="button" className="btn btn-sm shrink-0" onClick={() => setPicking(!picking)} disabled={update.isPending}>
            {picking ? 'Cancel' : 'Choose another page'}
          </button>
        )}
      </div>
      <LoadError query={contents} what="the latest pages" />
      <PageTree entries={entries} homePageId={homePageId} targetId={targetId} onPick={picking ? pick : undefined} busy={update.isPending} />
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
        <span>
          {plural(pages, 'page')}
          {folders > 0 && `, ${plural(folders, 'folder')}`}
          {truncated && '. This space has more pages than Workberry lists.'}
        </span>
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => void contents.refetch()} disabled={contents.isFetching}>
          <RotateCw className={clsx('h-3.5 w-3.5', contents.isFetching && 'animate-spin')} />
          {contents.isFetching ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>
    </div>
  );
}

/** Large spaces open with only their first level showing. */
const OPEN_UP_TO = 60;

interface TreeProps {
  entries: SpaceEntry[];
  homePageId: string | null;
  /** The page new capacity reports go under, marked while choosing another. */
  targetId?: string | null;
  /** Set while choosing: every page gets a button. */
  onPick?: ((page: SpaceEntry) => void) | undefined;
  busy?: boolean;
}

export function PageTree({ entries, homePageId, targetId = null, onPick, busy = false }: TreeProps) {
  const parents = useMemo(() => new Set(entries.map((e) => e.parentId).filter((id): id is string => id !== null)), [entries]);
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set(entries.length > OPEN_UP_TO ? entries.filter((e) => e.depth > 0 && parents.has(e.id)).map((e) => e.id) : []));
  const toggle = (id: string) =>
    setClosed((before) => {
      const after = new Set(before);
      if (!after.delete(id)) after.add(id);
      return after;
    });

  const shown: SpaceEntry[] = [];
  let hiddenBelow = Infinity;
  for (const entry of entries) {
    if (entry.depth > hiddenBelow) continue;
    hiddenBelow = closed.has(entry.id) ? entry.depth : Infinity;
    shown.push(entry);
  }

  if (entries.length === 0) return <p className="text-sm text-slate-500">This space has no pages yet.</p>;
  return (
    <ul className="max-h-112 overflow-y-auto rounded-md border border-slate-200 py-1" aria-label="Pages in the space">
      {shown.map((entry) => {
        const Icon = entry.kind === 'folder' ? Folder : entry.id === homePageId ? House : FileText;
        const isTarget = entry.id === targetId;
        const open = !closed.has(entry.id);
        const edited = [entry.updatedBy, entry.updatedAt && fmtDay(entry.updatedAt)].filter(Boolean).join(' · ');
        return (
          <li key={entry.id} className={clsx('flex items-center gap-1.5 py-1 pr-3 text-sm hover:bg-slate-50', onPick && isTarget && 'bg-indigo-50')} style={{ paddingLeft: `${0.5 + Math.min(entry.depth, 8) * 1.25}rem` }}>
            {parents.has(entry.id) ? (
              <button type="button" className="shrink-0 rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700" aria-expanded={open} aria-label={`${open ? 'Hide' : 'Show'} what is under ${entry.title}`} onClick={() => toggle(entry.id)}>
                <ChevronRight className={clsx('h-4 w-4 transition-transform', open && 'rotate-90')} />
              </button>
            ) : (
              <span className="w-5 shrink-0" />
            )}
            <Icon className={clsx('h-4 w-4 shrink-0', entry.kind === 'folder' ? 'text-amber-500' : 'text-slate-400')} aria-hidden />
            <span className="flex min-w-0 flex-1 flex-col sm:flex-row sm:items-center sm:gap-3">
              <a href={entry.url} target="_blank" rel="noreferrer" title={entry.title} className="min-w-0 wrap-anywhere text-slate-800 hover:text-indigo-700 hover:underline sm:flex-1 sm:truncate">
                {entry.title}
              </a>
              {edited && !onPick && (
                <span className="shrink-0 truncate text-xs text-slate-500" title="Last edited">
                  {edited}
                </span>
              )}
            </span>
            {onPick && entry.kind === 'page' && (
              <button type="button" className={clsx('btn btn-sm shrink-0', isTarget && 'btn-ghost')} onClick={() => onPick(entry)} disabled={busy || isTarget} aria-label={isTarget ? `${entry.title} is the current page` : `Put capacity reports under ${entry.title}`}>
                {isTarget ? 'Current' : 'Choose'}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
