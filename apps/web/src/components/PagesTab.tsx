/** Confluence pages attached to a ticket or mentioning its key. */
import { ExternalLink, FileText, Link2 } from 'lucide-react';
import { useIssuePages } from '../api';
import { relativeTime } from '../lib/format';
import { LoadError } from './LoadError';

export function PagesTab({ issueKey }: { issueKey: string }) {
  const pages = useIssuePages(issueKey);
  if (pages.isPending) return <p className="py-3 text-sm text-slate-400">Searching Confluence…</p>;
  if (!pages.data) return <LoadError query={pages} what="the Confluence pages" />;
  if (pages.data.length === 0) return <p className="text-sm text-slate-400 italic">No Confluence page links to or mentions {issueKey}.</p>;
  return (
    <ul className="divide-y divide-slate-100 rounded-md border border-slate-200 bg-white">
      {pages.data.map((p) => (
        <li key={p.url} className="flex items-center gap-3 px-3 py-2 text-sm">
          {p.source === 'link' ? <Link2 className="h-4 w-4 shrink-0 text-indigo-500" /> : <FileText className="h-4 w-4 shrink-0 text-slate-400" />}
          <a href={p.url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate font-medium text-slate-800 hover:text-indigo-700 hover:underline">
            {p.title}
          </a>
          <span className="text-xs text-slate-500">
            {p.space ? `${p.space} · ` : ''}
            {p.source === 'link' ? 'linked in Jira' : `mentions ${issueKey}`}
            {p.lastUpdated ? ` · ${relativeTime(p.lastUpdated)}` : ''}
          </span>
          <ExternalLink className="h-3.5 w-3.5 text-slate-400" />
        </li>
      ))}
    </ul>
  );
}
