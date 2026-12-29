/** The team's Confluence space: search, what changed, the pages about one's own tickets, and every page. */
import type { SpacePages } from '@workberry/api-client';
import { Link } from '@tanstack/react-router';
import { ExternalLink, FileText, Search } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useBetweenSprints, useConfluenceSettings, useIssues, useMe, usePageSearch, usePagesOf, useReportStatus, useSpacePages, useSummary } from '../api';
import { LoadError } from '../components/LoadError';
import { PageTree } from '../components/settings/SpaceContents';
import { focusOn } from '../lib/focus';
import { fmtDay, relativeTime, todayLocal } from '../lib/format';
import { useDebounced } from '../lib/hooks';
import { plural } from '../lib/planView';
import { usePeriod } from '../lib/period';

const RECENT = 6;

export function ConfluencePage() {
  const settings = useConfluenceSettings();
  const me = useMe();
  if (!settings.data) return settings.isError ? <LoadError query={settings} what="the Confluence settings" /> : <div className="card h-64 animate-pulse" />;
  if (!settings.data.spaceId) {
    return (
      <div className="card p-8 text-center">
        <h1 className="text-lg font-semibold">No Confluence space is connected</h1>
        <p className="mx-auto mt-1 max-w-md text-sm text-slate-600">Once your team’s space is chosen, this page shows what changed in it, the pages about your tickets, and a search.</p>
        {me.data?.role === 'lead' ? (
          <Link to="/settings" className="btn btn-primary mt-4">
            Choose a space in Settings
          </Link>
        ) : (
          <p className="mt-4 text-sm text-slate-500">Ask a Workberry lead to choose it in Settings.</p>
        )}
      </div>
    );
  }
  return <Space id={settings.data.spaceId} name={settings.data.spaceName ?? settings.data.spaceKey ?? 'Confluence'} />;
}

function Space({ id, name }: { id: string; name: string }) {
  const [q, setQ] = useState('');
  const query = useDebounced(q.trim(), 300);
  const contents = useSpacePages(id);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-semibold">{name}</h1>
          <p className="text-sm text-slate-500">Your team’s Confluence space. Workberry only reads it here; pages open in Confluence.</p>
        </div>
        <label className="relative block w-full sm:w-80">
          <span className="sr-only">Search the space</span>
          <Search className="pointer-events-none absolute top-2 left-2.5 h-4 w-4 text-slate-400" />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} maxLength={100} placeholder="Search titles and text" className="input w-full pl-8" />
        </label>
        {contents.data && (
          <a href={contents.data.space.url} target="_blank" rel="noreferrer" className="btn">
            Open in Confluence
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        )}
      </div>

      {q.trim() ? (
        <Results q={query} waiting={query !== q.trim()} />
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="min-w-0 space-y-4">
            <MyPages />
            <ReportCard />
          </div>
          <div className="min-w-0 space-y-4">
            <LoadError query={contents} what="the pages of the space" />
            {contents.data ? (
              <>
                <Recent contents={contents.data} />
                <Card title="All pages" note={contents.data.truncated ? 'This space has more pages than Workberry lists.' : undefined}>
                  <PageTree entries={contents.data.entries} homePageId={contents.data.homePageId} />
                </Card>
              </>
            ) : (
              !contents.isError && <div className="card h-64 animate-pulse" />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function Results({ q, waiting }: { q: string; waiting: boolean }) {
  const results = usePageSearch(q);
  const loading = waiting || results.isFetching;
  return (
    <Card title="Search results">
      <LoadError query={results} what="the search results" />
      {results.data ? (
        <div className={loading ? 'opacity-60' : undefined} aria-busy={loading}>
          {results.data.length ? (
            <ul className="divide-y divide-slate-100">
              {results.data.map((page) => (
                <PageRow key={page.id} title={page.title} url={page.url} note={page.lastUpdated && `changed ${relativeTime(page.lastUpdated)}`} />
              ))}
            </ul>
          ) : (
            !loading && <Empty>No page has these words in its title or text.</Empty>
          )}
        </div>
      ) : (
        !results.isError && <Empty>Searching…</Empty>
      )}
    </Card>
  );
}

/** Pages that link to or mention the tickets on one's focus list. */
function MyPages() {
  const issues = useIssues({ view: 'my-open' });
  const summary = useSummary();
  const between = useBetweenSprints();
  // The list depends on which sprint is on, and every ticket is a question to Confluence: ask once.
  const ready = issues.data && !issues.isPlaceholderData && !summary.isPending && !between.isPending;
  const tickets = ready
    ? focusOn(issues.data.issues, summary.data?.date ?? todayLocal(), between.data ? (between.data.next?.id ?? null) : (summary.data?.sprint?.id ?? null)).flatMap((group) => group.issues)
    : [];
  const pages = usePagesOf(tickets.map((t) => t.key));
  const loading = !ready || pages.some((p) => p.isPending);
  const failed = pages.find((p) => p.isError);
  const found = new Map<string, { title: string; url: string; lastUpdated: string | null; keys: string[] }>();
  pages.forEach((result, i) => {
    for (const page of result.data ?? []) {
      // A link to a page and a search hit for it have different addresses; the page's number is the same.
      const id = /\/pages\/(\d+)/.exec(page.url)?.[1] ?? page.url;
      const known = found.get(id);
      found.set(id, { title: page.title, url: page.url, lastUpdated: known?.lastUpdated ?? page.lastUpdated, keys: [...(known?.keys ?? []), tickets[i]!.key] });
    }
  });
  const without = tickets.filter((_, i) => pages[i]?.data?.length === 0);

  return (
    <Card title="About your focus tickets" note="Pages in any space that link to or mention what is on your Focus list">
      <LoadError query={issues} what="your tickets" />
      {failed && <LoadError query={failed} what="some of the pages" />}
      {found.size > 0 && (
        <ul className="divide-y divide-slate-100">
          {[...found.values()].map((page) => (
            <PageRow key={page.url} title={page.title} url={page.url} note={[page.keys.join(', '), page.lastUpdated && relativeTime(page.lastUpdated)].filter(Boolean).join(' · ')} />
          ))}
        </ul>
      )}
      {loading && !issues.isError && <Empty>Looking for pages…</Empty>}
      {!loading && tickets.length === 0 && !issues.isError && <Empty>Nothing is on your Focus list.</Empty>}
      {!loading && without.length > 0 && (
        <div className="border-t border-slate-100 pt-2 text-sm text-slate-600">
          <p>No page mentions {without.length === tickets.length ? 'any of them' : 'these'} yet:</p>
          <ul className="mt-1 space-y-0.5">
            {without.map((t) => (
              <li key={t.key} className="truncate" title={t.summary}>
                <a href={t.jiraUrl} target="_blank" rel="noreferrer" className="font-medium text-slate-800 hover:text-indigo-700 hover:underline">
                  {t.key}
                </a>{' '}
                {t.summary}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

/** Whether the sprint that is on, or ended last, has its capacity report in Confluence. */
function ReportCard() {
  const sprint = useSummary().data?.sprint;
  const report = useReportStatus(sprint?.id);
  const period = usePeriod();
  if (!sprint) return null;
  return (
    <Card title="Capacity report" note={`${sprint.name}, ${sprint.state === 'closed' ? 'the last' : 'the current'} ${period}`}>
      <LoadError query={report} what="the report" />
      {report.data ? (
        <ul>
          <PageRow title={report.data.title} url={report.data.url} note={`published ${relativeTime(report.data.publishedAt)}, version ${report.data.version}`} />
        </ul>
      ) : (
        !report.isPending && !report.isError && <Empty>Its capacity report is not in Confluence yet.</Empty>
      )}
      <Link to="/team" search={{ sprint: sprint.id }} className="btn btn-sm mt-2">
        {report.data ? 'Update it from the Team page' : 'Publish it from the Team page'}
      </Link>
    </Card>
  );
}

function Recent({ contents }: { contents: SpacePages }) {
  const latest = contents.entries
    .filter((e) => e.kind === 'page' && e.updatedAt)
    .sort((a, b) => b.updatedAt!.localeCompare(a.updatedAt!))
    .slice(0, RECENT);
  if (latest.length === 0) return null;
  return (
    <Card title="Changed last" note={`${plural(contents.entries.filter((e) => e.kind === 'page').length, 'page')} in the space`}>
      <ul className="divide-y divide-slate-100">
        {latest.map((page) => (
          <PageRow key={page.id} title={page.title} url={page.url} note={[page.updatedBy, fmtDay(page.updatedAt!)].filter(Boolean).join(' · ')} />
        ))}
      </ul>
    </Card>
  );
}

function PageRow({ title, url, note }: { title: string; url: string; note: string | null }) {
  return (
    <li className="flex items-start gap-2.5 py-2 text-sm">
      <FileText className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden />
      <span className="min-w-0">
        <a href={url} target="_blank" rel="noreferrer" className="font-medium wrap-anywhere text-slate-800 hover:text-indigo-700 hover:underline">
          {title}
        </a>
        {note && <span className="block text-xs text-slate-500">{note}</span>}
      </span>
    </li>
  );
}

function Card({ title, note, children }: { title: string; note?: string | undefined; children: ReactNode }) {
  return (
    <section className="card p-4">
      <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
      {note && <p className="mt-0.5 text-xs text-slate-500">{note}</p>}
      <div className="mt-2">{children}</div>
    </section>
  );
}

const Empty = ({ children }: { children: ReactNode }) => <p className="py-2 text-sm text-slate-600">{children}</p>;
